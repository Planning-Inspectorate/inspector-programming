import { describe, it, mock } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildScheduleAppealEvent } from './appeal-event-calendar-scheduler.js';
import { CALENDAR_EVENT_STAGES } from '@pins/inspector-programming-lib/calendar/calendar-events.js';
import { EXTENSION_ID } from '@pins/inspector-programming-lib/graph/entra.js';

/**
 * @typedef {import('@pins/inspector-programming-lib/graph/types.js').CalendarEventInput} CalendarEventInput
 */

/**
 * The event type stored in the calendar event's extended property: a stage (e.g. prep, costs),
 * or the appeal event type for sitting entries
 *
 * @param {CalendarEventInput} calendarEvent
 * @returns {string|undefined}
 */
const getCalendarEventType = (calendarEvent) => {
	const extension = calendarEvent.singleValueExtendedProperties?.find((property) => property.id === EXTENSION_ID);
	return extension && JSON.parse(extension.value).eventType;
};

describe('buildScheduleAppealEvent', () => {
	const SCHEDULE = { eventId: 'e1', caseReference: '6000123' };
	const appealEvent = (caseOverrides = {}, eventOverrides = {}) => ({
		eventId: 'e1',
		eventType: 'hearing',
		eventStartDateTime: new Date('2026-01-14T10:00:00.000Z'),
		eventEndDateTime: new Date('2026-01-14T16:00:00.000Z'),
		...eventOverrides,
		AppealCase: {
			caseReference: '6000123',
			caseType: 'W',
			caseProcedure: 'hearing',
			allocationLevel: 'B',
			lpaName: 'Test LPA',
			siteAddressLine1: null,
			siteAddressPostcode: null,
			appellantCostsAppliedFor: false,
			lpaCostsAppliedFor: false,
			inspectorId: 'inspector-1',
			caseOfficerId: 'case-officer-1',
			AppealEventEstimate: { preparationTime: 0.5, sittingTime: 1, reportingTime: 1 },
			...caseOverrides
		}
	});
	const newService = (event = appealEvent()) => {
		const entraClient = {
			getUserCalendarEvents: mock.fn(async (/** @type {string} */ _inspectorId) => ({ value: [] })),
			createCalendarEvents: mock.fn(
				async (/** @type {CalendarEventInput[]} */ _events, /** @type {string} */ _inspectorId) => {}
			)
		};
		const mocks = {
			dbClient: {
				appealEvent: { findUnique: mock.fn(async (/** @type {object} */ _args) => event) }
			},
			entraClient: () => entraClient,
			calendarClient: {
				getEnglandWalesBankHolidays: mock.fn(async () => [])
			},
			logger: { warn: mock.fn(), error: mock.fn() }
		};
		return {
			entraClient,
			service: /** @type {import('../service.js').FunctionService & typeof mocks} */ (/** @type {unknown} */ (mocks))
		};
	};

	it('should create the calendar events in the assigned inspector calendar', async () => {
		const { service, entraClient } = newService();
		await buildScheduleAppealEvent(service)(SCHEDULE, mock.fn());

		assert.deepStrictEqual(service.dbClient.appealEvent.findUnique.mock.calls[0].arguments[0], {
			where: { eventId: 'e1' },
			include: { AppealCase: { include: { AppealEventEstimate: true } } }
		});
		assert.strictEqual(entraClient.getUserCalendarEvents.mock.calls[0].arguments[0], 'inspector-1');
		assert.strictEqual(entraClient.createCalendarEvents.mock.callCount(), 1);
		const [events, inspectorId] = entraClient.createCalendarEvents.mock.calls[0].arguments;
		assert.strictEqual(inspectorId, 'inspector-1');
		assert.strictEqual(events.length, 3);
	});

	it('should include 0.75 day of costs for each costs application recorded on the case', async () => {
		const { service, entraClient } = newService(appealEvent({ appellantCostsAppliedFor: true }));
		await buildScheduleAppealEvent(service)(SCHEDULE, mock.fn());

		const [events] = entraClient.createCalendarEvents.mock.calls[0].arguments;
		const costs = events.filter((e) => getCalendarEventType(e) === CALENDAR_EVENT_STAGES.COSTS);
		assert.deepStrictEqual(
			costs.map((e) => [e.start.dateTime, e.end.dateTime]),
			[['2026-01-16T09:00:00.000', '2026-01-16T15:00:00.000']]
		);
	});

	it('should include 1 day of costs for each costs application on an enforcement case', async () => {
		const { service, entraClient } = newService(appealEvent({ caseType: 'C', lpaCostsAppliedFor: true }));
		await buildScheduleAppealEvent(service)(SCHEDULE, mock.fn());

		const [events] = entraClient.createCalendarEvents.mock.calls[0].arguments;
		const costs = events.filter((e) => getCalendarEventType(e) === CALENDAR_EVENT_STAGES.COSTS);
		assert.deepStrictEqual(
			costs.map((e) => [e.start.dateTime, e.end.dateTime]),
			[['2026-01-16T09:00:00.000', '2026-01-16T17:00:00.000']]
		);
	});

	it('should not include costs when there are no costs applications', async () => {
		const { service, entraClient } = newService();
		await buildScheduleAppealEvent(service)(SCHEDULE, mock.fn());

		const [events] = entraClient.createCalendarEvents.mock.calls[0].arguments;
		assert.ok(!events.some((e) => getCalendarEventType(e) === CALENDAR_EVENT_STAGES.COSTS));
	});

	it('should throw if the case has no assigned inspector', async () => {
		const { service, entraClient } = newService(appealEvent({ inspectorId: null }));
		await assert.rejects(() => buildScheduleAppealEvent(service)(SCHEDULE, mock.fn()), {
			message: 'Case 6000123 has no assigned inspector (event e1, type hearing)'
		});
		assert.strictEqual(entraClient.createCalendarEvents.mock.callCount(), 0);
	});

	it('should throw if the event is not ready for scheduling', async () => {
		const { service } = newService(appealEvent({ AppealEventEstimate: null }));
		await assert.rejects(() => buildScheduleAppealEvent(service)(SCHEDULE, mock.fn()), {
			message: 'Event e1 is not ready for scheduling'
		});
	});

	it('should throw if the calendar events cannot be created', async () => {
		const { service, entraClient } = newService();
		entraClient.createCalendarEvents.mock.mockImplementation(async () => {
			throw new Error('Graph error');
		});
		await assert.rejects(() => buildScheduleAppealEvent(service)(SCHEDULE, mock.fn()), /Graph error/);
	});

	describe('early preparation for hearings', () => {
		/** @param {CalendarEventInput[]} events */
		const prepHours = (events) =>
			events
				.filter((e) => getCalendarEventType(e) === CALENDAR_EVENT_STAGES.PREP)
				.reduce(
					(total, e) => total + (new Date(e.end.dateTime).getTime() - new Date(e.start.dateTime).getTime()) / 3_600_000,
					0
				);

		it('should use the preparation estimate without adding an extra preparation day', async () => {
			const estimate = { preparationTime: 2, sittingTime: 1, reportingTime: 1 };
			const { service, entraClient } = newService(appealEvent({ AppealEventEstimate: estimate }));
			await buildScheduleAppealEvent(service)(SCHEDULE, mock.fn());

			const [events] = entraClient.createCalendarEvents.mock.calls[0].arguments;
			assert.strictEqual(prepHours(events), 2 * 8);
			assert.strictEqual(events.filter((e) => getCalendarEventType(e) === CALENDAR_EVENT_STAGES.PREP).length, 2);
		});

		it('should not create preparation entries for a hearing with no preparation estimate', async () => {
			const estimate = { preparationTime: 0, sittingTime: 1, reportingTime: 1 };
			const { service, entraClient } = newService(appealEvent({ AppealEventEstimate: estimate }));
			await buildScheduleAppealEvent(service)(SCHEDULE, mock.fn());

			const [events] = entraClient.createCalendarEvents.mock.calls[0].arguments;
			assert.strictEqual(prepHours(events), 0);
		});
	});
});
