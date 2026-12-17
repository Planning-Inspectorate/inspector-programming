import { addDays, addHours, isWeekend, setHours, subDays } from 'date-fns';
import { tz } from '@date-fns/tz';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { EXTENSION_ID } from '../graph/entra.js';
import { shortCaseType, shortProcedure } from './case-labels.js';
import { ENFORCEMENT_CASE_TYPES } from '../data/enforcement-cases.js';
import { ORAL_EVENT_CASE_TYPES, ORAL_EVENT_PROCEDURES } from '../data/oral-event-cases.js';

const timeZoneName = 'Europe/London';
const timeZone = tz(timeZoneName);

const HOURS_PER_DAY = 8;

// location shown on oral-event sitting entries when the event venue has not been confirmed
export const VENUE_TBC = 'Venue TBC';

// costs time per costs application for hearings and inquiries, always used regardless of timing rules
const PLANNING_ORAL_EVENT_COSTS_HOURS = 0.75 * HOURS_PER_DAY;
const ENFORCEMENT_ORAL_EVENT_COSTS_HOURS = HOURS_PER_DAY;

// used for oral events with any other case type
const DEFAULT_ORAL_EVENT_COSTS_HOURS = 0.5 * HOURS_PER_DAY;

//values are the strings used for eventType on submitted calendar events
export const CALENDAR_EVENT_STAGES = {
	PREP: 'prep',
	SITE_VISIT: 'siteVisit',
	REPORT: 'report',
	COSTS: 'costs'
};

/**
 * generates the calendar events after assigning a set of cases to an inspector
 * @param {{ calendarClient: import('../data/database/calendar-client.js').CalendarClient }} service
 * @param {string} assignmentDate
 * @param {import('./types').CalendarCase[]} assignedCases
 * @param {import('./types').BookedEventTimeslot[]} [outOfOfficeEvents] - days the inspector is unavailable
 * @returns {Promise<import('../graph/types.js').CalendarEventInput[]>}
 */
export async function generateCaseCalendarEvents(service, assignmentDate, assignedCases, outOfOfficeEvents = []) {
	/** @type {import('../graph/types.js').CalendarEventInput[]} */
	const allEvents = [];
	/** @type {import('./types').BookedEventTimeslot[]} */
	const inspectorEvents = [];
	const assignment = new Date(assignmentDate);

	//fetch info from calendar client
	const timingRules = await service.calendarClient.getAllCalendarEventTimingRules();
	const bankHolidays = (await service.calendarClient.getEnglandWalesBankHolidays())
		// filter the bank holidays within a -10 +60 day window
		.filter((holiday) => {
			const holidayDate = new Date(holiday);
			const pastLimit = subDays(new Date(assignmentDate), 10, { in: timeZone });
			const futureLimit = addDays(new Date(assignmentDate), 60, { in: timeZone });
			return holidayDate > pastLimit && holidayDate < futureLimit;
		});

	const unavailableDayEvents = [...compileBankHolidays(bankHolidays), ...outOfOfficeEvents];

	//we want to iterate stages FIRST - go through a stage for all cases before moving onto the next
	//then they can be grouped by stage in the calendar
	for (let stage of Object.values(CALENDAR_EVENT_STAGES)) {
		//get the date to start from based on current stage
		const stageStartDate = getStageStartDate(stage, assignment, inspectorEvents);

		for (let assignedCase of assignedCases) {
			let multiplier = 1;
			if (stage === CALENDAR_EVENT_STAGES.COSTS) {
				if (!assignedCase.appellantCostsAppliedFor && !assignedCase.lpaCostsAppliedFor) {
					// Only generate cost events if there is at least one cost application
					continue;
				}
				if (assignedCase.appellantCostsAppliedFor && assignedCase.lpaCostsAppliedFor) {
					// double the event time if there are two cost applications
					multiplier = 2;
				}
			}

			const rule = matchTimingRuleToCase(timingRules, assignedCase);
			if (!rule) throw new Error('No timing rules matching case: ' + assignedCase.caseId);

			//if timing rule doesn't include current stage then skip
			const stageTime = stageLookup(stage, rule.CalendarEventTiming);
			if (stageTime === null)
				throw new Error('Invalid appeals stage while generating calendar events. Ensure app is correctly configured.');
			if (!(+stageTime > 0)) continue;
			const eventDuration = stageTime * multiplier;

			const events = generateEvents(
				stage,
				eventDuration,
				assignedCase,
				stageStartDate,
				inspectorEvents,
				unavailableDayEvents
			);
			allEvents.push(...events);
		}
	}
	return allEvents;
}

/**
 * generates the calendar events for a hearing or inquiry that is ready for scheduling:
 * - the sitting, from the event's actual date and start time, on consecutive working days for the sitting estimate,
 *   located at the confirmed event venue, or Venue TBC if not confirmed (see {@link getSittingLocation})
 * - preparation, on the working days before the event
 * - reporting, on the working days after the final sitting day
 * - costs, after the event, if costs have been applied for. Per costs application, hearings and inquiries use
 *   0.75 day for planning appeal (planning and advertisement) case types, 1 day for enforcement case types and 0.5 day otherwise;
 *   other procedures use the timing rules
 * weekends, bank holidays and out-of-office days are skipped for preparation, reporting and costs
 *
 * Used by the appeal event scheduling function; the web app uses {@link generateCaseCalendarEvents} when assigning cases.
 *
 * @param {{ calendarClient: import('../data/database/calendar-client.js').CalendarClient }} service
 * @param {import('./types').CalendarCase} appealCase
 * @param {import('./types').CalendarAppealEvent} appealEvent
 * @param {import('./types').CalendarEventEstimate} estimate - times are in days
 * @param {import('./types').BookedEventTimeslot[]} [outOfOfficeEvents] - days the inspector is unavailable
 * @returns {Promise<import('../graph/types.js').CalendarEventInput[]>}
 */
export async function generateAppealEventCalendarEvents(
	service,
	appealCase,
	appealEvent,
	estimate,
	outOfOfficeEvents = []
) {
	const sittingStart = new Date(appealEvent.eventStartDateTime);
	const eventDay = toLondonDay(sittingStart);

	const bankHolidays = await service.calendarClient.getEnglandWalesBankHolidays();
	const unavailableDayEvents = [...compileBankHolidays(bankHolidays), ...outOfOfficeEvents];

	const sittingSlots = getSittingSlots(sittingStart, daysToHours(estimate.sittingTime), bankHolidays);
	const lastSittingDay = toLondonDay(sittingSlots.at(-1)?.startTime ?? sittingStart);
	const dayAfterSitting = addDays(lastSittingDay, 1, { in: timeZone });

	// the sitting is booked first, so the other events are not allocated over it
	const inspectorEvents = [...sittingSlots];
	const allEvents = sittingSlots.map(({ startTime, endTime }) =>
		buildSittingEvent(appealCase, appealEvent, estimate, startTime, endTime)
	);

	const prepHours = daysToHours(estimate.preparationTime);
	if (prepHours > 0) {
		const prepStart = subDays(eventDay, 1, { in: timeZone });
		const prep = CALENDAR_EVENT_STAGES.PREP;
		allEvents.push(...generateEvents(prep, prepHours, appealCase, prepStart, inspectorEvents, unavailableDayEvents));
	}

	const reportHours = daysToHours(estimate.reportingTime);
	if (reportHours > 0) {
		const report = CALENDAR_EVENT_STAGES.REPORT;
		allEvents.push(
			...generateEvents(report, reportHours, appealCase, dayAfterSitting, inspectorEvents, unavailableDayEvents)
		);
	}

	const costsMultiplier = getCostsMultiplier(appealCase);
	if (costsMultiplier > 0) {
		const costsTime = await getAppealEventCostsTime(service, appealCase);
		const costsHours = costsTime * costsMultiplier;
		if (costsHours > 0) {
			const costs = CALENDAR_EVENT_STAGES.COSTS;
			allEvents.push(
				...generateEvents(costs, costsHours, appealCase, dayAfterSitting, inspectorEvents, unavailableDayEvents)
			);
		}
	}
	return allEvents;
}

/**
 * Costs time (hours, per cost application) for an appeal event.
 * Hearings and inquiries use a fixed time based on the case type; other procedures use the matching timing rule.
 *
 * @param {{ calendarClient: import('../data/database/calendar-client.js').CalendarClient }} service
 * @param {import('./types').CalendarCase} appealCase
 * @returns {Promise<number>}
 */
async function getAppealEventCostsTime(service, appealCase) {
	const procedure = appealCase.caseProcedure?.toLowerCase();
	if (ORAL_EVENT_PROCEDURES.includes(procedure)) {
		return getOralEventCostsHours(appealCase.caseType);
	}
	const timingRules = await service.calendarClient.getAllCalendarEventTimingRules();
	const rule = matchTimingRuleToCase(timingRules, appealCase);
	return rule.CalendarEventTiming.costsTime;
}

/**
 * Costs time (hours, per cost application) for a hearing or inquiry
 *
 * @param {string|null|undefined} caseType
 * @returns {number}
 */
function getOralEventCostsHours(caseType) {
	if (ORAL_EVENT_CASE_TYPES.includes(caseType)) return PLANNING_ORAL_EVENT_COSTS_HOURS;
	if (ENFORCEMENT_CASE_TYPES.includes(caseType)) return ENFORCEMENT_ORAL_EVENT_COSTS_HOURS;
	return DEFAULT_ORAL_EVENT_COSTS_HOURS;
}

/**
 * 0 if there are no cost applications, 1 for one application, and 2 if both appellant and LPA have applied
 *
 * @param {import('./types').CalendarCase} calendarCase
 * @returns {number}
 */
function getCostsMultiplier(calendarCase) {
	return Number(Boolean(calendarCase.appellantCostsAppliedFor)) + Number(Boolean(calendarCase.lpaCostsAppliedFor));
}

/**
 * Split the sitting into daily slots of up to 8 hours, each starting at the event's start time,
 * on consecutive working days (weekends and bank holidays are skipped)
 *
 * @param {Date} sittingStart
 * @param {number} sittingHours
 * @param {string[]} bankHolidays - yyyy-MM-dd
 * @returns {import('./types').BookedEventTimeslot[]}
 */
function getSittingSlots(sittingStart, sittingHours, bankHolidays) {
	/** @type {import('./types').BookedEventTimeslot[]} */
	const slots = [];
	let remainingHours = sittingHours;
	for (let day = sittingStart; remainingHours > 0; day = addDays(day, 1, { in: timeZone })) {
		if (slots.length > 0 && !isWorkingDay(day, bankHolidays)) continue;
		const hours = Math.min(HOURS_PER_DAY, remainingHours);
		slots.push({ startTime: day, endTime: addHours(day, hours) });
		remainingHours -= hours;
	}
	return slots;
}

/**
 * @param {Date} date
 * @param {string[]} bankHolidays - yyyy-MM-dd
 * @returns {boolean}
 */
function isWorkingDay(date, bankHolidays) {
	const isBankHoliday = bankHolidays.includes(formatInTimeZone(date, timeZoneName, 'yyyy-MM-dd'));
	return !isWeekend(date, { in: timeZone }) && !isBankHoliday;
}

/**
 * @param {unknown} days - e.g. a Prisma Decimal
 * @returns {number}
 */
function daysToHours(days) {
	return Number(days ?? 0) * HOURS_PER_DAY;
}

/**
 * The Europe/London calendar day of the given date, as midnight UTC (the same format as an assignment date)
 *
 * @param {Date} date
 * @returns {Date}
 */
function toLondonDay(date) {
	return new Date(formatInTimeZone(date, timeZoneName, 'yyyy-MM-dd'));
}

/**
 * @param {import('./types').CalendarCase} appealCase
 * @param {import('./types').CalendarAppealEvent} appealEvent
 * @param {import('./types').CalendarEventEstimate} estimate
 * @param {Date} startTime
 * @param {Date} endTime
 * @returns {import('../graph/types.js').CalendarEventInput}
 */
function buildSittingEvent(appealCase, appealEvent, estimate, startTime, endTime) {
	const formatDate = (/** @type {Date} */ date) => formatInTimeZone(date, timeZoneName, "yyyy-MM-dd'T'HH:mm:ss.SSS");
	return buildEventJson(
		{
			subject: [
				appealCase.caseReference,
				shortCaseType(appealCase.caseType),
				shortProcedure(appealCase.caseProcedure),
				appealCase.lpaName,
				appealEvent.eventType,
				String(Number(estimate.sittingTime ?? 0))
			].join(', '),
			startTime: formatDate(startTime),
			endTime: formatDate(endTime),
			...getSittingLocation(appealEvent)
		},
		{
			caseReference: appealCase.caseReference,
			eventType: appealEvent.eventType
		}
	);
}

/**
 * The location of a sitting entry is the confirmed oral-event venue. The appeal-site address is never used,
 * so an unconfirmed venue is shown as Venue TBC (the programmer or inspector replaces it once confirmed).
 * A venue is confirmed when the appeal event has an address line 1 or postcode.
 *
 * @param {import('./types').CalendarAppealEvent} appealEvent
 * @returns {{streetAddress: string|null, postcode: string|null, locationDisplayName?: string}}
 */
export function getSittingLocation(appealEvent) {
	const postcode = appealEvent.addressPostcode?.trim() || null;
	if (!appealEvent.addressLine1?.trim() && !postcode) {
		return { streetAddress: null, postcode: null, locationDisplayName: VENUE_TBC };
	}
	const streetAddress =
		[appealEvent.addressLine1, appealEvent.addressLine2, appealEvent.addressTown, appealEvent.addressCounty]
			.map((line) => line?.trim())
			.filter(Boolean)
			.join(', ') || null;
	return { streetAddress, postcode };
}

/**
 * Map bank holiday dates into a BookedEventTimeslot
 *
 * @param {string[]} bankHolidays
 * @returns {import('./types').BookedEventTimeslot[]}
 */
function compileBankHolidays(bankHolidays) {
	return bankHolidays.map((holidayString) => {
		return {
			startTime: setHours(new Date(holidayString), 0, { in: timeZone }),
			endTime: setHours(new Date(holidayString), 23, { in: timeZone })
		};
	});
}

/**
 * Fetches the inspector's Out of Office entries around the assignment date and maps each day
 * they cover into a full-day BookedEventTimeslot, so no activity is scheduled on those days.
 *
 * @param {import('../graph/types.js').InitEntraClient} initEntraClient
 * @param {Parameters<import('../graph/types.js').InitEntraClient>[0]} authSession
 * @param {string} inspectorId
 * @param {string} assignmentDate
 * @param {import('pino').Logger} logger
 * @returns {Promise<import('./types').BookedEventTimeslot[]>}
 */
export async function getInspectorOutOfOfficeEvents(initEntraClient, authSession, inspectorId, assignmentDate, logger) {
	try {
		const client = initEntraClient(authSession);
		if (!client) {
			logger.warn('No Entra Client, skipping Out of Office check');
			return [];
		}

		const assignment = new Date(assignmentDate);

		/**
		 * Retrieve calendar events within a planning window around the assignment date for the inspector:
		 * - 10 days before: captures recent or overlapping leave periods.
		 * - 60 days after: supports availability checks for upcoming casework and hearings.
		 *
		 * Keep this range reasonably small to avoid fetching excessive calendar data.
		 */
		const startDate = new Date(subDays(assignment, 10, { in: timeZone }).getTime());
		const endDate = new Date(addDays(assignment, 60, { in: timeZone }).getTime());

		const response = await client.getUserCalendarEvents(inspectorId, false, startDate, endDate);
		const events = Array.isArray(response?.value) ? response.value : [];
		const outOfOfficeDays = getOutOfOfficeDays(events.filter((e) => (e.showAs || '').toLowerCase() === 'oof'));
		return compileBankHolidays(outOfOfficeDays);
	} catch (error) {
		logger.error({ error, inspectorId }, 'Failed to fetch inspector Out of Office events');
		return [];
	}
}

/**
 * Expands Out of Office events into the list of dates (yyyy-MM-dd, Europe/London) they cover.
 * Event times are expected in Europe/London (as requested from Graph), and end times are exclusive.
 *
 * @param {{ start: { dateTime: string }, end: { dateTime: string } }[]} events
 * @returns {string[]}
 */
export function getOutOfOfficeDays(events) {
	/** @type {Set<string>} */
	const days = new Set();
	for (const event of events) {
		const startDay = event?.start?.dateTime?.slice(0, 10);
		const endDay = event?.end?.dateTime?.slice(0, 10);
		if (!startDay || !endDay) continue;
		const endsAtMidnight = isMidnight(event.end.dateTime);
		const current = new Date(`${startDay}T00:00:00Z`);
		const last = new Date(`${endDay}T00:00:00Z`);
		if (endsAtMidnight && last > current) last.setUTCDate(last.getUTCDate() - 1);

		while (current <= last) {
			days.add(current.toISOString().slice(0, 10));
			current.setUTCDate(current.getUTCDate() + 1);
		}
	}
	return [...days];
}

/**
 * checks if the time portion of the given dateTime string (e.g. 2026-01-01T00:00:00) is midnight (00:00).
 * @param {string} dateTimeString
 * @returns {boolean}
 */
function isMidnight(dateTimeString) {
	const timePart = dateTimeString.slice(11);
	return /^00:00(:00(\.0+)?)?$/.test(timePart);
}

/**
 *
 * @param {string} stage
 * @param {Date} assignment
 * @param {import('./types').BookedEventTimeslot[]} inspectorEvents
 */
function getStageStartDate(stage, assignment, inspectorEvents) {
	let startDate = new Date(assignment);
	if (stage === CALENDAR_EVENT_STAGES.PREP) {
		return subDays(startDate, 1, { in: timeZone });
	}

	if (!inspectorEvents || inspectorEvents.length === 0) {
		return startDate;
	}

	inspectorEvents.sort((a, b) => +fromZonedTime(b.startTime, timeZoneName) - +fromZonedTime(a.startTime, timeZoneName));
	startDate = fromZonedTime(inspectorEvents[0].startTime, timeZoneName);

	return addDays(startDate, 1, { in: timeZone });
}

/**
 * matches a timing rule to a given case
 * @param {import('@pins/inspector-programming-database/src/client/client.ts').Prisma.CalendarEventTimingRuleGetPayload<{ include: { CalendarEventTiming: true} }>[]} timingRules
 * @param {import('./types').CalendarCase} assignedCase
 * @returns {import('@pins/inspector-programming-database/src/client/client.ts').Prisma.CalendarEventTimingRuleGetPayload<{include: {CalendarEventTiming: true}}>|undefined}
 */
export function matchTimingRuleToCase(timingRules, assignedCase) {
	return assignedCase
		? timingRules.find(
				(r) =>
					r.caseProcedure.toLowerCase() === assignedCase.caseProcedure?.toLowerCase() &&
					r.allocationLevel === assignedCase.caseLevel &&
					r.caseType === assignedCase.caseType
			)
		: undefined;
}

/**
 * generates calendar event json objects for all stages of the case programming process
 * @param {string} stage
 * @param {number} stageTime
 * @param {import('./types').CalendarCase} assignedCase
 * @param {Date} assignment
 * @param {import('./types').BookedEventTimeslot[]} inspectorEvents
 * @param {import('./types').BookedEventTimeslot[]} unavailableDayEvents bank holidays and out-of-office days
 * @returns {import('../graph/types.js').CalendarEventInput[]}
 */
function generateEvents(stage, stageTime, assignedCase, assignment, inspectorEvents, unavailableDayEvents) {
	/** @type {import('../graph/types.js').CalendarEventInput[]} */
	const events = [];

	//check if stage needs to be split into multiple events due to length
	const stageTimes = splitLongEvents(stageTime);

	for (const time of stageTimes) {
		while (
			!eventFitsIntoDay([...inspectorEvents, ...unavailableDayEvents], assignment, time) ||
			[0, 6].includes(assignment.getDay())
		) {
			assignment = offsetEventByOne(stage, assignment);
		}

		/**
		 * Converts a number of hours into a fractional working day.
		 * Examples:
		 * - 2 hours → 0.25 day
		 * - 4 hours → 0.5 day
		 * - 6 hours → 0.75 day
		 * - 8 hours → 1 day
		 */
		const dayEquivalent = time / 8;

		// remove the +01:00 from the end, the timezone is added separately in the API request
		const formatDate = (date) => date.toISOString().slice(0, '2026-01-01T00:00:00.000'.length);

		const eventTimings = allocateCalendarEventTime(assignment, inspectorEvents, time);
		const event = buildEventJson(
			{
				subject: [
					assignedCase.caseReference,
					shortCaseType(assignedCase.caseType),
					shortProcedure(assignedCase.caseProcedure),
					assignedCase.lpaName,
					stage,
					String(dayEquivalent)
				].join(', '),
				startTime: formatDate(eventTimings.startTime),
				endTime: formatDate(eventTimings.endTime),
				streetAddress: assignedCase.siteAddressLine1,
				postcode: assignedCase.siteAddressPostcode
			},
			{
				caseReference: assignedCase.caseReference ?? undefined,
				eventType: stage
			}
		);
		events.push(event);
		inspectorEvents.push(eventTimings);
	}
	return events;
}

/**
 * check if there is enough time in the desired date to allocate a calendar event of the desired length
 * @param {import('./types').BookedEventTimeslot[]} inspectorEvents
 * @param {Date} assignmentDate
 * @param {number} eventLength
 * @returns {boolean}
 */
function eventFitsIntoDay(inspectorEvents, assignmentDate, eventLength) {
	const clone = new Date(assignmentDate);
	const eventsThatDay = inspectorEvents.filter((e) => isSameDay(clone, e.startTime));
	let hoursThatDay = eventLength;
	eventsThatDay.forEach((e) => {
		const diffHours = (+e.endTime - +e.startTime) / (1000 * 60 * 60);
		hoursThatDay += diffHours;
	});
	return hoursThatDay <= 8;
}

/**
 *
 * @param {Date} date1
 * @param {Date} date2
 * @returns {boolean}
 */
function isSameDay(date1, date2) {
	return (
		date1.getFullYear() === date2.getFullYear() &&
		date1.getMonth() === date2.getMonth() &&
		date1.getDate() === date2.getDate()
	);
}

/**
 * events longer than 8h must be split into chunks of maximum 8 hours
 * processes a raw eventLength and splits into chunks of 8 hours to be iterated over
 * @param {number} eventLength
 */
function splitLongEvents(eventLength) {
	const events = [];
	if (eventLength > 8) {
		let fullDayEventsCount = Math.floor(eventLength / 8);
		while (fullDayEventsCount > 0) {
			events.push(8);
			fullDayEventsCount--;
		}
		const remainingEventTime = eventLength % 8;
		if (remainingEventTime) events.push(remainingEventTime);
	} else {
		events.push(eventLength);
	}
	return events;
}

/**
 * offsets a date by one day in the appropriate direction based on the stage we are scheduling for
 * prep events move backwards, all others move forwards
 * @param {string} stage
 * @param {Date} assignment
 * @returns {Date}
 */
function offsetEventByOne(stage, assignment) {
	return stage === CALENDAR_EVENT_STAGES.PREP
		? subDays(assignment, 1, { in: timeZone })
		: addDays(assignment, 1, { in: timeZone });
}

/**
 * fetches the correct date to schedule the given stage of the casework process for
 * creates a clone of assignment so we dont change the one from generateEvents - we keep it scoped to this stage we are currently on
 * @param {Date} assignment
 * @param {import('./types').BookedEventTimeslot[]} inspectorEvents
 * @param {number} eventLength
 * @returns {import('./types').BookedEventTimeslot}
 */
function allocateCalendarEventTime(assignment, inspectorEvents, eventLength) {
	let assignmentDate = fromZonedTime(assignment, timeZoneName);
	assignmentDate = setHours(assignmentDate, 9, { in: timeZone });
	let assignmentEnd = setHours(assignmentDate, 9 + eventLength, { in: timeZone });

	//check provisionally allocated slot against other events in inspector calendar and re-allocate as required
	while (eventOverlaps(assignmentDate, assignmentEnd, inspectorEvents)) {
		assignmentDate = addHours(assignmentDate, 1, { in: timeZone });
		assignmentEnd = addHours(assignmentEnd, 1, { in: timeZone });
	}

	return { startTime: assignmentDate, endTime: assignmentEnd };
}

/**
 * checks through the list of booked slots to see if the prospective slot has already been taken
 * this algorithm relies on checking the other date's orientation around the fixed points in time we have: start and end dates
 * As a general rule we can say: if the OTHER event wraps around our point in time (start date and end date of each) then it overlaps with our event
 * @param {Date} prospectiveStartTime
 * @param {Date} prospectiveEndTime
 * @param {import('./types').BookedEventTimeslot[]} bookedTimeslots
 */
function eventOverlaps(prospectiveStartTime, prospectiveEndTime, bookedTimeslots) {
	for (const slot of bookedTimeslots) {
		if (prospectiveStartTime <= slot.startTime && prospectiveEndTime > slot.startTime) return true; //start date of existing event
		if (slot.startTime <= prospectiveStartTime && slot.endTime > prospectiveStartTime) return true; //start date of prospective event
		if (prospectiveEndTime >= slot.endTime && prospectiveStartTime < slot.endTime) return true; //end date of existing event
		if (slot.endTime >= prospectiveEndTime && slot.startTime < prospectiveEndTime) return true; //end date of prospective event
	}
	return false;
}

/**
 * stops jsdoc complaining about using a string to index the timingRule object
 * @param {string} stageString
 * @param {import('@pins/inspector-programming-database/src/client/client.ts').CalendarEventTiming} timingRule
 * @returns {number | null}
 */
function stageLookup(stageString, timingRule) {
	switch (stageString) {
		case CALENDAR_EVENT_STAGES.PREP:
			return timingRule.prepTime;
		case CALENDAR_EVENT_STAGES.SITE_VISIT:
			return timingRule.siteVisitTime;
		case CALENDAR_EVENT_STAGES.REPORT:
			return timingRule.reportTime;
		case CALENDAR_EVENT_STAGES.COSTS:
			return timingRule.costsTime;
		default:
			return null;
	}
}

/**
 * helper function that returns a calendar event json object from an object containing event info
 * @param {{subject: string, startTime: string, endTime: string, streetAddress: string|null, postcode: string|null, locationDisplayName?: string}} event - locationDisplayName overrides the name derived from the address
 * @param {{caseReference?: string, eventType?: string}} extensionProps - extensions have no fixed schema - extension properties are optional and are omitted if not provided
 * @returns {import('../graph/types.js').CalendarEventInput}
 */
function buildEventJson(event, extensionProps) {
	let locationDisplayName = 'Unknown';
	if (event.locationDisplayName) {
		locationDisplayName = event.locationDisplayName;
	} else if (event.streetAddress && event.postcode) {
		locationDisplayName = event.streetAddress + ', ' + event.postcode;
	} else if (event.streetAddress) {
		locationDisplayName = event.streetAddress;
	} else if (event.postcode) {
		locationDisplayName = event.postcode;
	}
	return {
		subject: event.subject,
		start: {
			dateTime: event.startTime,
			timeZone: 'Europe/London'
		},
		end: {
			dateTime: event.endTime,
			timeZone: 'Europe/London'
		},
		location: {
			displayName: locationDisplayName,
			address: {
				street: event.streetAddress,
				postalCode: event.postcode
			}
		},
		singleValueExtendedProperties: [
			{
				id: EXTENSION_ID,
				value: JSON.stringify(extensionProps)
			}
		]
	};
}

/**
 *
 * @param {import('../graph/types.js').InitEntraClient} initEntraClient
 * @param {import('../graph/types.js').CalendarEventInput[]} events
 * @param {Parameters<import('../graph/types.js').InitEntraClient>[0]} authSession
 * @param {string} inspectorId
 * @param {import('pino').Logger} logger
 */
export async function submitCalendarEvents(initEntraClient, events, authSession, inspectorId, logger) {
	const client = initEntraClient(authSession);

	try {
		if (!client) {
			throw new Error(`No entra client initialised`);
		}

		await client.createCalendarEvents(events, inspectorId);
	} catch (error) {
		logger.error(`Error creating adding calendar events to outlook: ${error}`);
		throw new Error(`Error creating adding calendar events to outlook: ${error}`, { cause: error });
	}
}
