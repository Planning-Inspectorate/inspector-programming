import { describe, it, mock } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildScheduleAppealEvent, isHearingWithPreparation } from './appeal-event-calendar-scheduler.js';
import { CALENDAR_EVENT_STAGES } from '@pins/inspector-programming-lib/calendar/calendar-events.js';
import { EXTENSION_ID } from '@pins/inspector-programming-lib/graph/entra.js';

/**
 * @typedef {import('@pins/inspector-programming-lib/graph/types.js').CalendarEventInput} CalendarEventInput
 * @typedef {import('@pins/inspector-programming-lib/graph/types.js').EntraUser} EntraUser
 * @typedef {import('../notify/gov-notify-client.js').FunctionGovNotifyClient} FunctionGovNotifyClient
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
	/** @type {Record<string, EntraUser>} */
	const ENTRA_USERS = {
		'programmer-1': { id: 'programmer-1', displayName: 'Paul Programmer', mail: 'paul@example.com' },
		'case-officer-1': { id: 'case-officer-1', displayName: 'Cath Officer', mail: 'cath@example.com' }
	};
	const DB_INSPECTOR = {
		firstName: 'Jane',
		lastName: 'Smith',
		email: 'jane@example.com',
		programmerId: 'programmer-1'
	};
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
			),
			getUserById: mock.fn(async (/** @type {string} */ id) => ENTRA_USERS[id] ?? null)
		};
		const mocks = {
			dbClient: {
				appealEvent: { findUnique: mock.fn(async (/** @type {object} */ _args) => event) }
			},
			inspectorClient: { getInspectorDetails: mock.fn(async () => DB_INSPECTOR) },
			entraClient: () => entraClient,
			calendarClient: {
				getAllCalendarEventTimingRules: mock.fn(async () => []),
				getEnglandWalesBankHolidays: mock.fn(async () => [])
			},
			govNotifyClient: {
				sendInspectorEventScheduledEmail: mock.fn(
					/** @type {FunctionGovNotifyClient['sendInspectorEventScheduledEmail']} */ (async () => {})
				),
				sendInspectorEventScheduledToProgrammeOfficerEmail: mock.fn(
					/** @type {FunctionGovNotifyClient['sendInspectorEventScheduledToProgrammeOfficerEmail']} */ (async () => {})
				),
				sendInspectorEventScheduledToCaseOfficerEmail: mock.fn(
					/** @type {FunctionGovNotifyClient['sendInspectorEventScheduledToCaseOfficerEmail']} */ (async () => {})
				)
			},
			logger: { warn: mock.fn(), error: mock.fn() },
			cbosLink: 'https://cbos.example.com/'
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
		assert.strictEqual(service.govNotifyClient.sendInspectorEventScheduledEmail.mock.callCount(), 0);
		assert.strictEqual(service.govNotifyClient.sendInspectorEventScheduledToProgrammeOfficerEmail.mock.callCount(), 0);
		assert.strictEqual(service.govNotifyClient.sendInspectorEventScheduledToCaseOfficerEmail.mock.callCount(), 0);
	});

	it('should email the inspector, programme officer and case officer after creating the calendar events', async () => {
		const { service } = newService();
		await buildScheduleAppealEvent(service)(SCHEDULE, mock.fn());

		assert.deepStrictEqual(service.inspectorClient.getInspectorDetails.mock.calls[0].arguments, ['inspector-1']);
		assert.deepStrictEqual(service.govNotifyClient.sendInspectorEventScheduledEmail.mock.calls[0].arguments, [
			'jane@example.com',
			{
				inspectorName: 'Jane Smith',
				eventStartDateTime: '14 Jan 2026',
				caseReference: '6000123',
				cbosLink: 'https://cbos.example.com/',
				earlyPreparation: 'yes'
			}
		]);
		assert.strictEqual(
			service.govNotifyClient.sendInspectorEventScheduledToProgrammeOfficerEmail.mock.calls[0].arguments[0],
			'paul@example.com'
		);
		assert.strictEqual(
			service.govNotifyClient.sendInspectorEventScheduledToCaseOfficerEmail.mock.calls[0].arguments[0],
			'cath@example.com'
		);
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
		/** @param {ReturnType<typeof newService>['service']} service */
		const inspectorPersonalisation = (service) =>
			service.govNotifyClient.sendInspectorEventScheduledEmail.mock.calls[0].arguments[1];

		it('should use the preparation estimate without adding an extra preparation day', async () => {
			const estimate = { preparationTime: 2, sittingTime: 1, reportingTime: 1 };
			const { service, entraClient } = newService(appealEvent({ AppealEventEstimate: estimate }));
			await buildScheduleAppealEvent(service)(SCHEDULE, mock.fn());

			const [events] = entraClient.createCalendarEvents.mock.calls[0].arguments;
			assert.strictEqual(prepHours(events), 2 * 8);
			assert.strictEqual(events.filter((e) => getCalendarEventType(e) === CALENDAR_EVENT_STAGES.PREP).length, 2);
		});

		for (const eventType of ['hearing', 'hearing_virtual']) {
			it(`should tell the inspector one preparation entry is early preparation for a ${eventType}`, async () => {
				const { service } = newService(appealEvent({}, { eventType }));
				await buildScheduleAppealEvent(service)(SCHEDULE, mock.fn());

				assert.strictEqual(inspectorPersonalisation(service).earlyPreparation, 'yes');
			});
		}

		for (const eventType of ['inquiry', 'inquiry_virtual']) {
			it(`should not include the early preparation instruction for an ${eventType}`, async () => {
				const { service } = newService(appealEvent({ caseProcedure: 'inquiry' }, { eventType }));
				await buildScheduleAppealEvent(service)(SCHEDULE, mock.fn());

				assert.strictEqual(inspectorPersonalisation(service).earlyPreparation, 'no');
			});
		}

		it('should not include the early preparation instruction for a hearing with no preparation entries', async () => {
			const estimate = { preparationTime: 0, sittingTime: 1, reportingTime: 1 };
			const { service, entraClient } = newService(appealEvent({ AppealEventEstimate: estimate }));
			await buildScheduleAppealEvent(service)(SCHEDULE, mock.fn());

			const [events] = entraClient.createCalendarEvents.mock.calls[0].arguments;
			assert.strictEqual(prepHours(events), 0);
			assert.strictEqual(inspectorPersonalisation(service).earlyPreparation, 'no');
		});
	});

	describe('isHearingWithPreparation', () => {
		it('should be true for a hearing with a preparation estimate above 0', () => {
			assert.strictEqual(isHearingWithPreparation('hearing', 0.5), true);
			assert.strictEqual(isHearingWithPreparation('hearing_virtual', 2), true);
		});
		it('should accept a Decimal-like preparation estimate', () => {
			assert.strictEqual(isHearingWithPreparation('hearing', { toString: () => '1.5' }), true);
		});
		it('should be false for a hearing with no preparation estimate', () => {
			assert.strictEqual(isHearingWithPreparation('hearing', 0), false);
			assert.strictEqual(isHearingWithPreparation('hearing', null), false);
			assert.strictEqual(isHearingWithPreparation('hearing', undefined), false);
		});
		it('should be false for non-hearing event types', () => {
			assert.strictEqual(isHearingWithPreparation('inquiry', 1), false);
			assert.strictEqual(isHearingWithPreparation('inquiry_virtual', 1), false);
			assert.strictEqual(isHearingWithPreparation(null, 1), false);
		});
	});
});
