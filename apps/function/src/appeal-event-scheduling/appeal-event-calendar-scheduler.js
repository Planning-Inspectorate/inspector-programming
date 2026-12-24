import {
	generateAppealEventCalendarEvents,
	getInspectorOutOfOfficeEvents,
	submitCalendarEvents
} from '@pins/inspector-programming-lib/calendar/calendar-events.js';

/**
 * The app-only Entra client does not use a user session
 *
 * @type {Parameters<import('@pins/inspector-programming-lib/graph/types.js').InitEntraClient>[0]}
 */
const NO_SESSION = {};

/**
 * Builds the function that creates the inspector's calendar events for an appeal event (hearing or inquiry)
 * that is ready for scheduling. Throws on failure, so the event is marked as 'Failed'.
 *
 * @param {import('../service.js').FunctionService} service
 * @returns {import('./appeal-event-scheduling-queue.js').ScheduleFn}
 */
export function buildScheduleAppealEvent(service) {
	return async function scheduleAppealEvent(schedule, log) {
		/** @type {import('@pins/inspector-programming-database/src/client/client.ts').Prisma.AppealEventGetPayload<{ include: { AppealCase: { include: { AppealEventEstimate: true } } } }>|null} */
		const appealEvent = await service.dbClient.appealEvent.findUnique({
			where: { eventId: schedule.eventId },
			include: { AppealCase: { include: { AppealEventEstimate: true } } }
		});
		const appealCase = appealEvent?.AppealCase;
		const estimate = appealCase?.AppealEventEstimate;
		if (!appealEvent?.eventStartDateTime || !appealCase || !estimate) {
			throw new Error(`Event ${schedule.eventId} is not ready for scheduling`);
		}
		const inspectorId = appealCase.inspectorId;
		if (!inspectorId) {
			throw new Error(
				`Case ${appealCase.caseReference} has no assigned inspector (event ${schedule.eventId}, type ${appealEvent.eventType})`
			);
		}
		const context = `${appealEvent.eventType} event ${schedule.eventId} (case ${appealCase.caseReference}) for inspector ${inspectorId}`;
		log(`Scheduling ${context} starting ${appealEvent.eventStartDateTime.toISOString()}`);

		const outOfOfficeEvents = await getInspectorOutOfOfficeEvents(
			service.entraClient,
			NO_SESSION,
			inspectorId,
			appealEvent.eventStartDateTime.toISOString(),
			service.logger
		);
		const events = await generateAppealEventCalendarEvents(
			service,
			{ ...appealCase, caseLevel: appealCase.allocationLevel },
			appealEvent,
			estimate,
			outOfOfficeEvents
		);
		await submitCalendarEvents(service.entraClient, events, NO_SESSION, inspectorId, service.logger);
		log(`Created ${events.length} calendar event(s) for ${context}`);

		// TODO: notify the inspector, programme officer and case officer that the appeal event has been scheduled
	};
}
