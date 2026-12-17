import { addDays, addWeeks, format, subDays, subWeeks } from 'date-fns';
import { tz } from '@date-fns/tz';

// case calendar event generation is shared with the function app
export {
	CALENDAR_EVENT_STAGES,
	generateCaseCalendarEvents,
	getInspectorOutOfOfficeEvents,
	getOutOfOfficeDays,
	matchTimingRuleToCase,
	submitCalendarEvents
} from '@pins/inspector-programming-lib/calendar/calendar-events.js';

const timeZoneName = 'Europe/London';
const timeZone = tz(timeZoneName);

/**
 *
 * @param {import('@pins/inspector-programming-lib/graph/types.js').InitEntraClient} initEntraClient
 * @param {import('@pins/inspector-programming-lib/data/types.js').InspectorViewModel} selectedInspector
 * @param {import('src/app/auth/session.service.js').SessionWithAuth} authSession
 * @param {import('pino').Logger} logger
 * @param {Date} startDate
 * @param {Date} endDate
 * @returns {Promise<import("./types").Event[]>}
 */

export async function getSimplifiedEvents(initEntraClient, selectedInspector, authSession, logger, startDate, endDate) {
	const client = initEntraClient(authSession);
	if (!client) {
		logger.warn('Skipping calendar, no Entra Client');
		return [];
	}

	const eventsResponse = await client.getUserCalendarEvents(selectedInspector.id, false, startDate, endDate);
	const events = Array.isArray(eventsResponse.value) ? eventsResponse.value : [];

	return events.map((event) => {
		const startDateTime = new Date(event.start.dateTime);
		const endDateTime = new Date(event.end.dateTime);

		// Outlook all-day (and multi-day) events report an exclusive end at midnight of the day
		// AFTER the event finishes. Roll the end back to the previous day so it doesn't bleed into
		// an extra day in the calendar.
		if (event.isAllDay) {
			startDateTime.setHours(0, 0, 0, 0);
			endDateTime.setDate(endDateTime.getDate() - 1);
			endDateTime.setHours(23, 59, 59, 999);
		}

		if (startDateTime.getHours() < 8) {
			startDateTime.setHours(8, 0);
		} else {
			const roundedStartMinutes = Math.floor(startDateTime.getMinutes() / 30) * 30;
			startDateTime.setMinutes(roundedStartMinutes);
		}

		if (endDateTime.getHours() >= 18 || event.isAllDay) {
			endDateTime.setHours(18, 0);
		} else {
			const roundedEndMinutes = Math.ceil(endDateTime.getMinutes() / 30) * 30;
			endDateTime.setMinutes(roundedEndMinutes);
		}

		const minuteDifference = (endDateTime.getTime() - startDateTime.getTime()) / 1000 / 60;

		let address = '';
		if (event.location.address && minuteDifference > 30) {
			if (event.location.address.street) address = address.concat(`${event.location.address.street} `);
			if (event.location.address.city) address = address.concat(`${event.location.address.city} `);
			if (event.location.address.state) address = address.concat(`${event.location.address.state} `);
			if (event.location.address.countyOrRegion) address = address.concat(`${event.location.address.countyOrRegion} `);
			if (event.location.address.postalCode) address = address.concat(`${event.location.address.postalCode}`);
		}

		return {
			subject: event.subject,
			startDateTime: startDateTime.toISOString(),
			endDateTime: endDateTime.toISOString(),
			status: event.showAs ? event.showAs : '',
			location: address === '' ? event.location.displayName : '',
			address: address.trim(),
			isAllDay: event.isAllDay
		};
	});
}

/**
 * @param {Date} date
 * @returns {Date}
 */
export function getWeekStartDate(date) {
	let startDate = new Date(date);
	startDate.setHours(0, 0, 0, 0);
	while (startDate.getDay() !== 1) {
		startDate = subDays(startDate, 1, { in: timeZone });
	}

	return startDate;
}

/**
 *
 * @param {Date} startDate
 * @return {string}
 */
export function generateWeekTitle(startDate) {
	const weekEndDate = addDays(startDate, 6, { in: timeZone });
	weekEndDate.setHours(23, 59, 59, 999);
	if (startDate.getFullYear() !== weekEndDate.getFullYear()) {
		return `${('0' + startDate.getDate()).slice(-2)} ${startDate.toLocaleString('en-US', { month: 'long' })}, ${startDate.getFullYear()} - ${('0' + weekEndDate.getDate()).slice(-2)} ${weekEndDate.toLocaleString('en-US', { month: 'long' })}, ${weekEndDate.getFullYear()}`;
	} else if (startDate.getMonth() !== weekEndDate.getMonth()) {
		return `${('0' + startDate.getDate()).slice(-2)} ${startDate.toLocaleString('en-US', { month: 'long' })} - ${('0' + weekEndDate.getDate()).slice(-2)} ${weekEndDate.toLocaleString('en-US', { month: 'long' })}, ${weekEndDate.getFullYear()}`;
	}
	return `${('0' + startDate.getDate()).slice(-2)} - ${('0' + weekEndDate.getDate()).slice(-2)} ${weekEndDate.toLocaleString('en-US', { month: 'long' })}, ${weekEndDate.getFullYear()}`;
}

/**
 * @param {Date} startDate
 * @returns {string[]}
 */
export function generateDatesList(startDate) {
	let datesList = [];

	for (let i = 0; i < 7; i++) {
		const day = new Date(startDate);
		day.setDate(day.getDate() + i);
		datesList.push(`${('0' + day.getDate()).slice(-2)} ${day.toLocaleString('en-US', { weekday: 'short' })}`);
	}

	return datesList;
}

/**
 *
 * @param {number} minHour
 * @param {number} maxHour
 * @returns  {string[]}
 */
export function generateTimeList(minHour, maxHour) {
	let timeList = [];
	for (let hour = minHour; hour < maxHour; hour++) {
		timeList.push(`${hour}:00`);
	}

	return timeList;
}

/**
 *
 * @param {number} rows
 * @param {number} columns
 * @returns {import('./types').CalendarEntry[][]}
 */
export function generateCalendarGrid(rows, columns) {
	return Array.from({ length: columns }, () =>
		Array.from({ length: rows }, () => ({
			text: '',
			isEvent: false,
			isToday: false,
			status: '',
			location: '',
			address: ''
		}))
	);
}

/**
 *
 * @param {Date} startDate
 * @param {import("./types").Event[]} events
 * @returns {import('./types').CalendarEntry[][]}
 */
export function generateCalendar(startDate, events) {
	let calendarGrid = generateCalendarGrid(7, 20);
	const today = new Date();
	const weekEndDate = new Date(startDate);
	weekEndDate.setDate(weekEndDate.getDate() + 6);
	weekEndDate.setHours(23, 59, 59, 999);

	if (today.getTime() >= startDate.getTime() && today.getTime() <= weekEndDate.getTime()) {
		const dayIndex = parseInt(format(today, 'i', { in: timeZone })) - 1; // Monday = 0, Sunday = 6

		for (let i = 0; i < calendarGrid.length; i++) {
			calendarGrid[i][dayIndex].isToday = true;
		}
	}

	if (events) {
		// render longer (multi-day/multi-week) events first so that shorter, more specific
		// events are drawn on top of them where they overlap, regardless of input order
		const orderedEvents = [...events].sort((a, b) => {
			const aDuration = new Date(a.endDateTime).getTime() - new Date(a.startDateTime).getTime();
			const bDuration = new Date(b.endDateTime).getTime() - new Date(b.startDateTime).getTime();
			return bDuration - aDuration;
		});

		orderedEvents.forEach((event) => {
			const start = new Date(event.startDateTime);
			const end = new Date(event.endDateTime);

			// an event may span multiple days (or multiple weeks); render a segment in each day's
			// column of the displayed week that the event overlaps. Each day is clamped to the
			// working day window (08:00 - 18:00) so events starting before, or ending after, the
			// displayed week are handled correctly.
			for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
				const dayStart = weekDayAtUtc8(startDate, dayIndex); // 08:00 of this column's day
				const dayEnd = setUtcHours(dayStart, 18); // 18:00 of this column's day

				// clamp the event to this day's working window
				const segmentStart = start > dayStart ? start : dayStart;
				const segmentEnd = end < dayEnd ? end : dayEnd;

				// skip days the event does not overlap
				if (segmentStart >= segmentEnd) continue;

				if (event.isAllDay) {
					fillAllDayEvent(calendarGrid, dayIndex, event);
					continue;
				}

				fillEventDay(calendarGrid, dayIndex, segmentStart, segmentEnd, event);
			}
		});
	}

	return calendarGrid;
}

/**
 * Fills a single day's column of the calendar grid for the given event segment.
 * @param {import('./types').CalendarEntry[][]} calendarGrid
 * @param {number} dayIndex
 * @param {Date} segmentStart
 * @param {Date} segmentEnd
 * @param {import("./types").Event} event
 */
function fillEventDay(calendarGrid, dayIndex, segmentStart, segmentEnd, event) {
	if (event.isAllDay) return;
	const startHour = segmentStart.getHours();
	const startMinutes = segmentStart.getMinutes();
	const endHour = segmentEnd.getHours();
	const endMinutes = segmentEnd.getMinutes();

	const startRow = (startHour - 8) * 2 + (startMinutes === 30 ? 1 : 0);
	const endRow = (endHour - 8) * 2 + (endMinutes === 30 ? 0 : -1);

	const validStartRow = Math.max(0, startRow);
	for (let i = validStartRow; i <= endRow && i < calendarGrid.length; i++) {
		calendarGrid[i][dayIndex].text = i === startRow ? event.subject : '';
		calendarGrid[i][dayIndex].location = i === startRow ? event.location : '';
		calendarGrid[i][dayIndex].address = i === startRow + 1 ? event.address : '';
		calendarGrid[i][dayIndex].isEvent = true;
		calendarGrid[i][dayIndex].status = event.status;
	}
}

/**
 * * Fills an entire day's column for an all-day event.
 * @param {import('./types').CalendarEntry[][]} calendarGrid
 * @param {number} dayIndex
 * @param {import('./types').Event} event
 * */
function fillAllDayEvent(calendarGrid, dayIndex, event) {
	for (let i = 0; i < calendarGrid.length; i++) {
		calendarGrid[i][dayIndex].isEvent = true;
		calendarGrid[i][dayIndex].status = event.status;
	}
	calendarGrid[0][dayIndex].text = event.subject;
}

/**
 * Returns the 08:00 (UTC) boundary for the given day column of the displayed week.
 * The day is derived from the week start's calendar date so it stays consistent
 * regardless of the host time zone.
 * @param {Date} weekStartDate
 * @param {number} dayIndex - 0 = Monday ... 6 = Sunday
 * @returns {Date}
 */
function weekDayAtUtc8(weekStartDate, dayIndex) {
	return new Date(
		Date.UTC(weekStartDate.getFullYear(), weekStartDate.getMonth(), weekStartDate.getDate() + dayIndex, 8, 0, 0, 0)
	);
}

/**
 * Returns a copy of the date with the UTC hours set and minutes/seconds/ms zeroed.
 * @param {Date} date
 * @param {number} hours
 * @returns {Date}
 */
function setUtcHours(date, hours) {
	const d = new Date(date);
	d.setUTCHours(hours, 0, 0, 0);
	return d;
}

/**
 *
 * @param {Date} currentStartDate
 * @return {Date}
 */
export function getPreviousWeekStartDate(currentStartDate) {
	return subWeeks(currentStartDate, 1, { in: timeZone });
}

/**
 *
 * @param {Date} currentStartDate
 * @return {Date}
 */
export function getNextWeekStartDate(currentStartDate) {
	return addWeeks(currentStartDate, 1, { in: timeZone });
}
