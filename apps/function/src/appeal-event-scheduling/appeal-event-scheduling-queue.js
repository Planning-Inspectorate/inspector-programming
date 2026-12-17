/**
 * @typedef {(schedule: {eventId: string, caseReference: string}, log: (...args: unknown[]) => void) => Promise<void>} ScheduleFn
 */

/**
 * @typedef {'Ready'|'Pending'|'Scheduled'|'Failed'} AppealEventScheduleStatus
 */

/** @type {Readonly<{READY: 'Ready', PENDING: 'Pending', SCHEDULED: 'Scheduled', FAILED: 'Failed'}>} */
export const APPEAL_EVENT_SCHEDULE_STATUS = Object.freeze({
	READY: 'Ready',
	PENDING: 'Pending',
	SCHEDULED: 'Scheduled',
	FAILED: 'Failed'
});

/**
 * @typedef {Object} SchedulableEvent
 * @property {Date|string|null} [eventStartDateTime]
 */

/**
 * @typedef {Object} EventEstimate
 * @property {unknown} [preparationTime]
 * @property {unknown} [sittingTime]
 * @property {unknown} [reportingTime]
 */

/**
 * An event is ready for scheduling when it has a start date/time
 * and the case estimate has preparation, sitting and reporting times.
 *
 * @param {SchedulableEvent|null|undefined} oralEvent
 * @param {EventEstimate|null|undefined} estimate
 * @returns {boolean}
 */
export function isReadyForScheduling(oralEvent, estimate) {
	const requiredValues = [
		oralEvent?.eventStartDateTime,
		estimate?.preparationTime,
		estimate?.sittingTime,
		estimate?.reportingTime
	];
	return requiredValues.every((value) => value !== null && value !== undefined);
}

const SCHEDULING_LOCK_ID = 1;
// a 'Pending' event not updated within this time is assumed abandoned (e.g. the function host crashed)
const STALE_PENDING_MS = 30 * 60 * 1000;

// max events scheduled by one function invocation, keeping it well within the Service Bus message lock
// and function timeout; any remaining 'Ready' events are picked up by the next invocation that schedules
export const MAX_EVENTS_PER_INVOCATION = 10;

/**
 * Lock the single AppealEventSchedulingLock row; the lock is held until the transaction commits or rolls back.
 * Serialises scheduling decisions across concurrent function invocations.
 *
 * @param {import('@pins/inspector-programming-database/src/client/client.js').Prisma.TransactionClient} tx
 */
async function acquireSchedulingLock(tx) {
	const lockedAt = new Date();
	// the lock row is seeded by migration; upsert guards against it being missing
	await tx.appealEventSchedulingLock.upsert({
		where: { id: SCHEDULING_LOCK_ID },
		create: { id: SCHEDULING_LOCK_ID, lockedAt },
		update: { lockedAt }
	});
}

/**
 * Upsert an AppealEventSchedule for each of the case's events that is ready for scheduling.
 *
 * If nothing is currently being scheduled, the first ready event is saved as 'Pending' and returned
 * so the caller can schedule it once the transaction has committed. All other ready events are
 * saved as 'Ready' and picked up later by {@link runAppealEventScheduling}.
 * Events already scheduled, or being scheduled for the same start date, are skipped, see {@link isAlreadyScheduled}.
 * Events that failed scheduling are skipped until the event is updated, see {@link hasFailedSinceLastUpdate}.
 *
 * @param {import('@pins/inspector-programming-database/src/client/client.js').Prisma.TransactionClient} tx
 * @param {string} caseReference
 * @param {(...args: unknown[]) => void} log
 * @returns {Promise<string|null>} eventId to schedule immediately, if any
 */
export async function upsertReadyAppealOralEventsForScheduling(tx, caseReference, log) {
	const estimate = await tx.appealEventEstimate.findUnique({ where: { caseReference } });
	const oralEvents = await tx.appealEvent.findMany({ where: { caseReference } });
	const readyEvents = oralEvents.filter((event) => isReadyForScheduling(event, estimate));
	const readyEventTypes = readyEvents.map((event) => event.eventType).join(', ');
	log(
		`Case ${caseReference} has ${readyEvents.length} of ${oralEvents.length} oral event(s) ready for scheduling` +
			(readyEventTypes ? ` (event type(s): ${readyEventTypes})` : '')
	);
	if (readyEvents.length === 0) return null;

	await acquireSchedulingLock(tx);
	const inProgress = await tx.appealEventSchedule.count({
		where: {
			status: APPEAL_EVENT_SCHEDULE_STATUS.PENDING,
			updatedAt: { gte: new Date(Date.now() - STALE_PENDING_MS) }
		}
	});
	const existingSchedules = await tx.appealEventSchedule.findMany({
		where: { eventId: { in: readyEvents.map((event) => event.eventId) } },
		select: { eventId: true, status: true, startDate: true, updatedAt: true, lastAttemptAt: true }
	});
	const existingByEventId = new Map(existingSchedules.map((schedule) => [schedule.eventId, schedule]));

	/** @type {string|null} */
	let eventIdToSchedule = null;
	for (const event of readyEvents) {
		const existing = existingByEventId.get(event.eventId);
		if (isAlreadyScheduled(existing, event)) {
			log(`Oral event ${event.eventId} (${event.eventType}) already scheduled, skipping`);
			continue;
		}
		if (hasFailedSinceLastUpdate(existing, event)) {
			log(
				`Oral event ${event.eventId} (${event.eventType}) previously failed scheduling, skipping until the event is updated`
			);
			continue;
		}
		const isScheduling = inProgress > 0 || eventIdToSchedule !== null;
		const status = isScheduling ? APPEAL_EVENT_SCHEDULE_STATUS.READY : APPEAL_EVENT_SCHEDULE_STATUS.PENDING;
		await tx.appealEventSchedule.upsert({
			where: { eventId: event.eventId },
			create: { caseReference, eventId: event.eventId, status, startDate: event.eventStartDateTime },
			update: { status, startDate: event.eventStartDateTime, completedAt: null }
		});
		log(`Oral event ${event.eventId} (${event.eventType}) saved as ${status}`);

		if (!isScheduling) eventIdToSchedule = event.eventId;
	}
	return eventIdToSchedule;
}

/**
 * An event is already scheduled (or being scheduled) if its schedule is 'Scheduled', or a non-stale 'Pending'
 * for the same start date. Re-queueing it would create duplicate calendar events and emails.
 *
 * @param {{status: string, startDate: Date|null, updatedAt: Date}|undefined} schedule
 * @param {SchedulableEvent} event
 * @returns {boolean}
 */
function isAlreadyScheduled(schedule, event) {
	if (!schedule) return false;
	if (schedule.status === APPEAL_EVENT_SCHEDULE_STATUS.SCHEDULED) return true;
	if (!isSameDateTime(schedule.startDate, event.eventStartDateTime)) return false;
	return (
		schedule.status === APPEAL_EVENT_SCHEDULE_STATUS.PENDING &&
		new Date(schedule.updatedAt).getTime() >= Date.now() - STALE_PENDING_MS
	);
}

/**
 * A 'Failed' event is only retried once the event has been updated (by an appeal event message) since the
 * last attempt, so case/estimate messages don't repeat the failure or risk duplicate calendar events.
 *
 * @param {{status: string, lastAttemptAt?: Date|null}|undefined} schedule
 * @param {SchedulableEvent & {updatedAt?: Date|string|null}} event
 * @returns {boolean}
 */
function hasFailedSinceLastUpdate(schedule, event) {
	if (schedule?.status !== APPEAL_EVENT_SCHEDULE_STATUS.FAILED) return false;
	if (!schedule.lastAttemptAt || !event.updatedAt) return false;
	return new Date(event.updatedAt).getTime() <= new Date(schedule.lastAttemptAt).getTime();
}

/**
 * @param {Date|string|null|undefined} a
 * @param {Date|string|null|undefined} b
 * @returns {boolean}
 */
function isSameDateTime(a, b) {
	if (!a || !b) return false;
	return new Date(a).getTime() === new Date(b).getTime();
}

/**
 * Schedule the given 'Pending' event, then keep picking up 'Ready' events until none remain,
 * or until maxEvents have been scheduled by this invocation.
 * Errors are logged rather than thrown, as the triggering data has already been committed.
 *
 * @param {import('@pins/inspector-programming-database/src/client/client.js').PrismaClient} dbClient
 * @param {string|null|undefined} eventId - event already saved as 'Pending'
 * @param {(...args: unknown[]) => void} log
 * @param {ScheduleFn} scheduleFn - see buildScheduleAppealEvent
 * @param {number} [maxEvents]
 * @returns {Promise<void>}
 */
export async function runAppealEventScheduling(
	dbClient,
	eventId,
	log,
	scheduleFn,
	maxEvents = MAX_EVENTS_PER_INVOCATION
) {
	try {
		let scheduledCount = 0;
		while (eventId) {
			const status = await scheduleEvent(dbClient, eventId, log, scheduleFn);
			scheduledCount++;
			const claimNext = scheduledCount < maxEvents;
			eventId = await completeAndClaimNext(dbClient, eventId, status, claimNext);
			if (eventId) log(`Picked up Ready event ${eventId} for scheduling`);
			if (!claimNext) {
				log(
					`Reached limit of ${maxEvents} event(s) per invocation, remaining Ready events left for a later invocation`
				);
			}
		}
	} catch (error) {
		log('Failed to run appeal event scheduling:', error);
	}
}

/**
 * Run the scheduling function for an event.
 *
 * @param {import('@pins/inspector-programming-database/src/client/client.js').PrismaClient} dbClient
 * @param {string} eventId
 * @param {(...args: unknown[]) => void} log
 * @param {ScheduleFn} scheduleFn
 * @returns {Promise<AppealEventScheduleStatus>} the resulting status
 */
async function scheduleEvent(dbClient, eventId, log, scheduleFn) {
	const schedule =
		/** @type {import('@pins/inspector-programming-database/src/client/client.js').AppealEventSchedule|null} */ (
			await dbClient.appealEventSchedule.findUnique({ where: { eventId } })
		);
	if (!schedule) return APPEAL_EVENT_SCHEDULE_STATUS.FAILED;
	try {
		await scheduleFn(schedule, log);
		return APPEAL_EVENT_SCHEDULE_STATUS.SCHEDULED;
	} catch (error) {
		log(`Failed to schedule event ${eventId}:`, error);
		return APPEAL_EVENT_SCHEDULE_STATUS.FAILED;
	}
}

/**
 * Under the scheduling lock, record the outcome of the current event and, if claimNext, claim the oldest 'Ready' event.
 *
 * @param {import('@pins/inspector-programming-database/src/client/client.js').PrismaClient} dbClient
 * @param {string} eventId
 * @param {AppealEventScheduleStatus} status
 * @param {boolean} claimNext
 * @returns {Promise<string|null>} the claimed eventId, or null if none are Ready or claimNext is false
 */
async function completeAndClaimNext(dbClient, eventId, status, claimNext) {
	return dbClient.$transaction(async (tx) => {
		await acquireSchedulingLock(tx);

		// only update if still 'Pending', so an event re-queued as 'Ready' meanwhile is not lost
		await tx.appealEventSchedule.updateMany({
			where: { eventId, status: APPEAL_EVENT_SCHEDULE_STATUS.PENDING },
			data: {
				status,
				attempts: { increment: 1 },
				lastAttemptAt: new Date(),
				completedAt: status === APPEAL_EVENT_SCHEDULE_STATUS.SCHEDULED ? new Date() : null
			}
		});

		if (!claimNext) return null;

		const next =
			/** @type {Pick<import('@pins/inspector-programming-database/src/client/client.js').AppealEventSchedule, 'eventId'>|null} */ (
				await tx.appealEventSchedule.findFirst({
					where: { status: APPEAL_EVENT_SCHEDULE_STATUS.READY },
					orderBy: { createdAt: 'asc' },
					select: { eventId: true }
				})
			);
		if (!next) return null;

		await tx.appealEventSchedule.update({
			where: { eventId: next.eventId },
			data: { status: APPEAL_EVENT_SCHEDULE_STATUS.PENDING }
		});
		return next.eventId;
	});
}
