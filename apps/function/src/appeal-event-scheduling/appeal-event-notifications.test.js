import { describe, it, mock } from 'node:test';
import { strict as assert } from 'node:assert';
import { notifyOfScheduledAppealEvent } from './appeal-event-notifications.js';

/**
 * @typedef {import('@pins/inspector-programming-lib/graph/types.js').EntraUser} EntraUser
 * @typedef {{firstName: string, lastName: string, email: string|null, programmerId: string|null}} DbInspector
 * @typedef {{notify?: boolean, graph?: boolean, dbInspector?: DbInspector|null, entraUsers?: Record<string, EntraUser>}} ServiceOptions
 * @typedef {import('../notify/gov-notify-client.js').FunctionGovNotifyClient} FunctionGovNotifyClient
 */

const govNotifyMocks = () => ({
	sendInspectorEventScheduledEmail: mock.fn(
		/** @type {FunctionGovNotifyClient['sendInspectorEventScheduledEmail']} */ (async () => {})
	),
	sendInspectorEventScheduledToProgrammeOfficerEmail: mock.fn(
		/** @type {FunctionGovNotifyClient['sendInspectorEventScheduledToProgrammeOfficerEmail']} */ (async () => {})
	),
	sendInspectorEventScheduledToCaseOfficerEmail: mock.fn(
		/** @type {FunctionGovNotifyClient['sendInspectorEventScheduledToCaseOfficerEmail']} */ (async () => {})
	)
});

describe('appeal-event-notifications', () => {
	describe('notifyOfScheduledAppealEvent', () => {
		/** @type {DbInspector} */
		const DB_INSPECTOR = {
			firstName: 'Jane',
			lastName: 'Smith',
			email: 'jane@example.com',
			programmerId: 'programmer-1'
		};
		/** @type {Record<string, EntraUser>} */
		const ENTRA_USERS = {
			'inspector-1': { id: 'inspector-1', displayName: 'Jane Entra', mail: 'jane.entra@example.com' },
			'programmer-1': { id: 'programmer-1', displayName: 'Paul Programmer', mail: 'paul@example.com' },
			'case-officer-1': { id: 'case-officer-1', displayName: 'Cath Officer', mail: 'cath@example.com' }
		};
		const SCHEDULED_EVENT = {
			inspectorId: 'inspector-1',
			caseOfficerId: 'case-officer-1',
			caseReference: '6000123',
			eventStartDateTime: new Date('2026-01-14T10:00:00.000Z')
		};
		/** @param {ServiceOptions} [options] */
		const newService = ({
			notify = true,
			graph = true,
			dbInspector = /** @type {DbInspector|null} */ (DB_INSPECTOR),
			entraUsers = ENTRA_USERS
		} = {}) => {
			const graphClient = { getUserById: mock.fn(async (/** @type {string} */ id) => entraUsers[id] ?? null) };
			const govNotifyClient = govNotifyMocks();
			const mocks = {
				graphClient,
				inspectorClient: { getInspectorDetails: mock.fn(async () => dbInspector) },
				entraClient: () => (graph ? graphClient : null),
				govNotifyClient: notify ? govNotifyClient : undefined,
				logger: { warn: mock.fn() },
				cbosLink: 'https://cbos.example.com/'
			};
			return /** @type {import('../service.js').FunctionService & typeof mocks & {govNotifyClient: typeof govNotifyClient}} */ (
				/** @type {unknown} */ (mocks)
			);
		};
		/** @param {ReturnType<typeof newService>} service */
		const warnMessages = (service) => service.logger.warn.mock.calls.map((c) => c.arguments[1]);

		it('should email the inspector, programme officer and case officer', async () => {
			const service = newService();
			const log = mock.fn();
			await notifyOfScheduledAppealEvent(service, SCHEDULED_EVENT, log);

			assert.deepStrictEqual(service.inspectorClient.getInspectorDetails.mock.calls[0].arguments, ['inspector-1']);
			assert.deepStrictEqual(service.govNotifyClient.sendInspectorEventScheduledEmail.mock.calls[0].arguments, [
				'jane@example.com',
				{
					inspectorName: 'Jane Smith',
					eventStartDateTime: '14 Jan 2026',
					caseReference: '6000123',
					cbosLink: 'https://cbos.example.com/',
					earlyPreparation: 'no'
				}
			]);
			assert.deepStrictEqual(
				service.govNotifyClient.sendInspectorEventScheduledToProgrammeOfficerEmail.mock.calls[0].arguments,
				[
					'paul@example.com',
					{
						programmeOfficerName: 'Paul Programmer',
						inspectorName: 'Jane Smith',
						eventStartDateTime: '14 Jan 2026',
						caseReference: '6000123'
					}
				]
			);
			assert.deepStrictEqual(
				service.govNotifyClient.sendInspectorEventScheduledToCaseOfficerEmail.mock.calls[0].arguments,
				[
					'cath@example.com',
					{
						caseOfficerName: 'Cath Officer',
						inspectorName: 'Jane Smith',
						eventStartDateTime: '14 Jan 2026',
						caseReference: '6000123'
					}
				]
			);
			// inspector details come from the database, so Entra is only used for the programme officer and case officer
			const entraIds = service.graphClient.getUserById.mock.calls.map((c) => c.arguments[0]);
			assert.deepStrictEqual(entraIds.sort(), ['case-officer-1', 'programmer-1']);
			const logs = log.mock.calls.map((c) => c.arguments[0]);
			assert.ok(logs.includes('Scheduled event email sent to inspector for case 6000123'));
			assert.ok(logs.includes('Scheduled event email sent to programme officer for case 6000123'));
			assert.ok(logs.includes('Scheduled event email sent to case officer for case 6000123'));
			assert.strictEqual(service.logger.warn.mock.callCount(), 0);
		});

		it('should tell the inspector to move the early preparation entry for a hearing', async () => {
			const service = newService();
			const log = mock.fn();
			await notifyOfScheduledAppealEvent(service, { ...SCHEDULED_EVENT, includesEarlyPreparation: true }, log);

			const [, personalisation] = service.govNotifyClient.sendInspectorEventScheduledEmail.mock.calls[0].arguments;
			assert.strictEqual(personalisation.earlyPreparation, 'yes');
			assert.ok(
				log.mock.calls.some((c) => c.arguments[0] === 'Scheduled event email sent to inspector for case 6000123')
			);
			// only the inspector is told to move the entry
			const [, poPersonalisation] =
				service.govNotifyClient.sendInspectorEventScheduledToProgrammeOfficerEmail.mock.calls[0].arguments;
			const [, coPersonalisation] =
				service.govNotifyClient.sendInspectorEventScheduledToCaseOfficerEmail.mock.calls[0].arguments;
			assert.ok(!('earlyPreparation' in poPersonalisation));
			assert.ok(!('earlyPreparation' in coPersonalisation));
		});

		it('should skip all emails if Gov Notify is not configured', async () => {
			const service = newService({ notify: false });
			const log = mock.fn();
			await notifyOfScheduledAppealEvent(service, SCHEDULED_EVENT, log);

			assert.strictEqual(service.inspectorClient.getInspectorDetails.mock.callCount(), 0);
			assert.strictEqual(service.graphClient.getUserById.mock.callCount(), 0);
			assert.strictEqual(
				log.mock.calls[0].arguments[0],
				'Gov Notify client not configured, skipping scheduled event emails'
			);
		});

		it('should fall back to Entra ID for the inspector if they are not in the database', async () => {
			const service = newService({ dbInspector: null });
			const log = mock.fn();
			await notifyOfScheduledAppealEvent(service, SCHEDULED_EVENT, log);

			assert.deepStrictEqual(service.govNotifyClient.sendInspectorEventScheduledEmail.mock.calls[0].arguments, [
				'jane.entra@example.com',
				{
					inspectorName: 'Jane Entra',
					eventStartDateTime: '14 Jan 2026',
					caseReference: '6000123',
					cbosLink: 'https://cbos.example.com/',
					earlyPreparation: 'no'
				}
			]);
			assert.strictEqual(
				service.govNotifyClient.sendInspectorEventScheduledToCaseOfficerEmail.mock.calls[0].arguments[1].inspectorName,
				'Jane Entra'
			);
			// no programme officer can be found without the database record
			assert.strictEqual(
				service.govNotifyClient.sendInspectorEventScheduledToProgrammeOfficerEmail.mock.callCount(),
				0
			);
			assert.ok(
				log.mock.calls.some(
					(c) =>
						c.arguments[0] ===
						'No programme officer assigned to inspector inspector-1, skipping scheduled event email to programme officer'
				)
			);
			assert.strictEqual(service.logger.warn.mock.callCount(), 0);
		});

		it('should fall back to Entra ID for the inspector if they have no email in the database', async () => {
			const service = newService({ dbInspector: { ...DB_INSPECTOR, email: null } });
			await notifyOfScheduledAppealEvent(service, SCHEDULED_EVENT, mock.fn());

			assert.strictEqual(
				service.govNotifyClient.sendInspectorEventScheduledEmail.mock.calls[0].arguments[0],
				'jane.entra@example.com'
			);
			assert.strictEqual(
				service.govNotifyClient.sendInspectorEventScheduledToProgrammeOfficerEmail.mock.callCount(),
				1
			);
		});

		it('should fall back to Entra ID if the database lookup fails', async () => {
			const service = newService();
			service.inspectorClient.getInspectorDetails.mock.mockImplementation(async () => {
				throw new Error('DB error');
			});
			await notifyOfScheduledAppealEvent(service, SCHEDULED_EVENT, mock.fn());

			assert.strictEqual(
				service.govNotifyClient.sendInspectorEventScheduledEmail.mock.calls[0].arguments[0],
				'jane.entra@example.com'
			);
			assert.deepStrictEqual(warnMessages(service), [
				'Failed to read inspector from database for scheduled event emails'
			]);
		});

		it('should skip the programme officer email if no programme officer is assigned to the inspector', async () => {
			const service = newService({ dbInspector: { ...DB_INSPECTOR, programmerId: null } });
			await notifyOfScheduledAppealEvent(service, SCHEDULED_EVENT, mock.fn());

			assert.strictEqual(
				service.govNotifyClient.sendInspectorEventScheduledToProgrammeOfficerEmail.mock.callCount(),
				0
			);
			assert.strictEqual(service.govNotifyClient.sendInspectorEventScheduledEmail.mock.callCount(), 1);
			assert.strictEqual(service.govNotifyClient.sendInspectorEventScheduledToCaseOfficerEmail.mock.callCount(), 1);
			assert.strictEqual(service.logger.warn.mock.callCount(), 0);
		});

		it('should skip the case officer email if the case has no case officer', async () => {
			const service = newService();
			const log = mock.fn();
			await notifyOfScheduledAppealEvent(service, { ...SCHEDULED_EVENT, caseOfficerId: null }, log);

			assert.strictEqual(service.govNotifyClient.sendInspectorEventScheduledToCaseOfficerEmail.mock.callCount(), 0);
			assert.strictEqual(service.govNotifyClient.sendInspectorEventScheduledEmail.mock.callCount(), 1);
			assert.strictEqual(
				service.govNotifyClient.sendInspectorEventScheduledToProgrammeOfficerEmail.mock.callCount(),
				1
			);
			assert.ok(
				log.mock.calls.some(
					(c) =>
						c.arguments[0] ===
						'No case officer assigned to case 6000123, skipping scheduled event email to case officer'
				)
			);
		});

		it('should log, not throw, and still send the other emails if one fails', async () => {
			const service = newService();
			service.govNotifyClient.sendInspectorEventScheduledEmail.mock.mockImplementation(async () => {
				throw new Error('Notify error');
			});
			await notifyOfScheduledAppealEvent(service, SCHEDULED_EVENT, mock.fn());

			assert.strictEqual(
				service.govNotifyClient.sendInspectorEventScheduledToProgrammeOfficerEmail.mock.callCount(),
				1
			);
			assert.strictEqual(service.govNotifyClient.sendInspectorEventScheduledToCaseOfficerEmail.mock.callCount(), 1);
			assert.strictEqual(service.logger.warn.mock.callCount(), 1);
			const [context, message] = service.logger.warn.mock.calls[0].arguments;
			assert.strictEqual(context.err.message, 'Notify error');
			assert.strictEqual(context.inspectorId, 'inspector-1');
			assert.strictEqual(context.caseReference, '6000123');
			assert.strictEqual(message, 'Failed to send scheduled event email to inspector');
		});

		it('should log, not throw, if the programme officer email fails', async () => {
			const service = newService();
			service.govNotifyClient.sendInspectorEventScheduledToProgrammeOfficerEmail.mock.mockImplementation(async () => {
				throw new Error('Notify error');
			});
			await notifyOfScheduledAppealEvent(service, SCHEDULED_EVENT, mock.fn());

			const [context, message] = service.logger.warn.mock.calls[0].arguments;
			assert.strictEqual(context.programmeOfficerId, 'programmer-1');
			assert.strictEqual(message, 'Failed to send scheduled event email to programme officer');
			assert.strictEqual(service.govNotifyClient.sendInspectorEventScheduledEmail.mock.callCount(), 1);
		});

		it('should log, not throw, if the case officer email fails', async () => {
			const service = newService();
			service.govNotifyClient.sendInspectorEventScheduledToCaseOfficerEmail.mock.mockImplementation(async () => {
				throw new Error('Notify error');
			});
			await notifyOfScheduledAppealEvent(service, SCHEDULED_EVENT, mock.fn());

			const [context, message] = service.logger.warn.mock.calls[0].arguments;
			assert.strictEqual(context.caseOfficerId, 'case-officer-1');
			assert.strictEqual(message, 'Failed to send scheduled event email to case officer');
		});

		it('should log, not throw, if the Entra ID lookup fails', async () => {
			const service = newService();
			service.graphClient.getUserById.mock.mockImplementation(async () => {
				throw new Error('Forbidden');
			});
			await notifyOfScheduledAppealEvent(service, SCHEDULED_EVENT, mock.fn());

			// the inspector is still emailed using the database details
			assert.strictEqual(service.govNotifyClient.sendInspectorEventScheduledEmail.mock.callCount(), 1);
			assert.strictEqual(
				service.govNotifyClient.sendInspectorEventScheduledToProgrammeOfficerEmail.mock.callCount(),
				0
			);
			assert.strictEqual(service.govNotifyClient.sendInspectorEventScheduledToCaseOfficerEmail.mock.callCount(), 0);
			assert.deepStrictEqual(warnMessages(service).sort(), [
				'Failed to send scheduled event email to case officer',
				'Failed to send scheduled event email to programme officer'
			]);
		});

		for (const [name, options] of /** @type {[string, ServiceOptions][]} */ ([
			['Graph is not configured', { graph: false }],
			['the Entra ID users are not found', { entraUsers: {} }],
			[
				'the Entra ID users have no email',
				{
					entraUsers: Object.fromEntries(Object.entries(ENTRA_USERS).map(([id, u]) => [id, { ...u, mail: null }]))
				}
			],
			[
				'the Entra ID users have no display name',
				{
					entraUsers: Object.fromEntries(
						Object.entries(ENTRA_USERS).map(([id, u]) => [id, { ...u, displayName: null }])
					)
				}
			]
		])) {
			it(`should log, not throw, if the inspector is not in the database and ${name}`, async () => {
				const service = newService({ ...options, dbInspector: null });
				await notifyOfScheduledAppealEvent(service, SCHEDULED_EVENT, mock.fn());

				assert.strictEqual(service.govNotifyClient.sendInspectorEventScheduledEmail.mock.callCount(), 0);
				assert.strictEqual(service.govNotifyClient.sendInspectorEventScheduledToCaseOfficerEmail.mock.callCount(), 0);
				const errors = service.logger.warn.mock.calls.map((c) => c.arguments[0].err.message);
				assert.deepStrictEqual(errors, ['Could not retrieve inspector email and name']);
			});

			it(`should log and skip, not warn, the programme officer and case officer emails if ${name}`, async () => {
				const service = newService(options);
				const log = mock.fn();
				await notifyOfScheduledAppealEvent(service, SCHEDULED_EVENT, log);

				assert.strictEqual(service.govNotifyClient.sendInspectorEventScheduledEmail.mock.callCount(), 1);
				assert.strictEqual(
					service.govNotifyClient.sendInspectorEventScheduledToProgrammeOfficerEmail.mock.callCount(),
					0
				);
				assert.strictEqual(service.govNotifyClient.sendInspectorEventScheduledToCaseOfficerEmail.mock.callCount(), 0);
				assert.strictEqual(service.logger.warn.mock.callCount(), 0);
				const logs = log.mock.calls.map((c) => c.arguments[0]);
				assert.ok(
					logs.includes('Programme officer programmer-1 not found, skipping scheduled event email to programme officer')
				);
				assert.ok(
					logs.includes('Case officer case-officer-1 not found, skipping scheduled event email to case officer')
				);
			});
		}
	});
});
