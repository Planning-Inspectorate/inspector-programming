import { describe, test, mock } from 'node:test';
import assert from 'node:assert';
import { APPEAL_EVENT_TYPE } from '@planning-inspectorate/data-model';
import { buildHandleAppealEventMessage } from './impl.js';

const BASE_EVENT_MESSAGE = {
	eventId: '7000000-1',
	caseReference: 'APP/W1234/D/25/1234567',
	eventType: 'site_visit_accompanied',
	eventName: 'Site visit',
	eventStatus: 'confirmed',
	isUrgent: false,
	eventPublished: true,
	eventStartDateTime: '2025-03-01T10:00:00.000Z',
	eventEndDateTime: '2025-03-01T12:00:00.000Z',
	notificationOfSiteVisit: '2025-02-20T00:00:00.000Z',
	addressLine1: '1 Test Street',
	addressLine2: null,
	addressTown: 'Test Town',
	addressCounty: 'Test County',
	addressPostcode: 'TE1 1ST'
};

const msg = (overrides = {}) => ({ ...BASE_EVENT_MESSAGE, ...overrides });

const ctx = () => ({
	log: mock.fn()
});

const svc = (options = {}) => {
	const { caseExists = true, updateThrow = false, upsertThrow = false } = options;

	const appealCase = {
		findUnique: mock.fn(async () => (caseExists ? { caseReference: BASE_EVENT_MESSAGE.caseReference } : null)),
		update: mock.fn(async () => {
			if (updateThrow) throw new Error('db update failed');
			return { caseReference: BASE_EVENT_MESSAGE.caseReference };
		})
	};

	const appealEvent = {
		upsert: mock.fn(async () => {
			if (upsertThrow) throw new Error('db upsert failed');
			return { eventId: BASE_EVENT_MESSAGE.eventId };
		}),
		findMany: mock.fn(async () => [])
	};
	const appealEventEstimate = { findUnique: mock.fn(async () => null) };
	const appealEventSchedule = {
		upsert: mock.fn(async () => ({}))
	};

	return {
		dbClient: {
			appealCase,
			appealEvent,
			appealEventEstimate,
			appealEventSchedule,
			$transaction: mock.fn(async (callback) =>
				callback({ appealCase, appealEvent, appealEventEstimate, appealEventSchedule })
			)
		}
	};
};

describe('service-bus-appeal-event', () => {
	describe('buildHandleAppealEventMessage', () => {
		test('updates eventType for site_visit_accompanied', async () => {
			const service = svc();
			const context = ctx();
			await buildHandleAppealEventMessage(service)(msg(), context);

			assert.strictEqual(service.dbClient.$transaction.mock.callCount(), 1);
			assert.strictEqual(service.dbClient.appealCase.findUnique.mock.callCount(), 1);
			assert.strictEqual(service.dbClient.appealCase.update.mock.callCount(), 1);
			assert.deepStrictEqual(service.dbClient.appealCase.update.mock.calls[0].arguments[0], {
				where: { caseReference: 'APP/W1234/D/25/1234567' },
				data: { eventType: 'site_visit_accompanied' }
			});
		});

		test('updates eventType for site_visit_unaccompanied', async () => {
			const service = svc();
			const context = ctx();
			await buildHandleAppealEventMessage(service)(
				msg({ eventType: APPEAL_EVENT_TYPE.SITE_VISIT_UNACCOMPANIED }),
				context
			);

			assert.strictEqual(service.dbClient.appealCase.update.mock.callCount(), 1);
			assert.deepStrictEqual(service.dbClient.appealCase.update.mock.calls[0].arguments[0], {
				where: { caseReference: 'APP/W1234/D/25/1234567' },
				data: { eventType: 'site_visit_unaccompanied' }
			});
		});

		test('updates eventType for site_visit_access_required', async () => {
			const service = svc();
			const context = ctx();
			await buildHandleAppealEventMessage(service)(
				msg({ eventType: APPEAL_EVENT_TYPE.SITE_VISIT_ACCESS_REQUIRED }),
				context
			);

			assert.strictEqual(service.dbClient.appealCase.update.mock.callCount(), 1);
			assert.deepStrictEqual(service.dbClient.appealCase.update.mock.calls[0].arguments[0], {
				where: { caseReference: 'APP/W1234/D/25/1234567' },
				data: { eventType: 'site_visit_access_required' }
			});
		});

		for (const eventType of ['hearing', 'hearing_virtual', 'inquiry', 'inquiry_virtual']) {
			test(`upserts AppealEvent by eventId for ${eventType}`, async () => {
				const service = svc();
				const context = ctx();
				await buildHandleAppealEventMessage(service)(msg({ eventType }), context);

				assert.strictEqual(service.dbClient.appealCase.findUnique.mock.callCount(), 1);
				assert.strictEqual(service.dbClient.appealCase.update.mock.callCount(), 0);
				assert.strictEqual(service.dbClient.appealEvent.upsert.mock.callCount(), 1);

				const expectedData = {
					caseReference: 'APP/W1234/D/25/1234567',
					eventType,
					eventStartDateTime: new Date('2025-03-01T10:00:00.000Z'),
					eventEndDateTime: new Date('2025-03-01T12:00:00.000Z'),
					addressLine1: '1 Test Street',
					addressLine2: null,
					addressTown: 'Test Town',
					addressCounty: 'Test County',
					addressPostcode: 'TE1 1ST'
				};
				assert.deepStrictEqual(service.dbClient.appealEvent.upsert.mock.calls[0].arguments[0], {
					where: { eventId: '7000000-1' },
					create: { eventId: '7000000-1', ...expectedData },
					update: expectedData
				});
			});
		}

		test('stores null dates when hearing has no start/end date', async () => {
			const service = svc();
			const context = ctx();
			await buildHandleAppealEventMessage(service)(
				msg({ eventType: 'hearing', eventStartDateTime: null, eventEndDateTime: null }),
				context
			);

			const { update } = service.dbClient.appealEvent.upsert.mock.calls[0].arguments[0];
			assert.strictEqual(update.eventStartDateTime, null);
			assert.strictEqual(update.eventEndDateTime, null);
		});

		test('stores null venue address when the hearing venue is not confirmed', async () => {
			const service = svc();
			const context = ctx();
			const message = msg({ eventType: 'hearing', addressLine1: null, addressTown: null, addressCounty: null });
			delete message.addressLine2;
			delete message.addressPostcode;
			await buildHandleAppealEventMessage(service)(message, context);

			const { update } = service.dbClient.appealEvent.upsert.mock.calls[0].arguments[0];
			for (const key of ['addressLine1', 'addressLine2', 'addressTown', 'addressCounty', 'addressPostcode']) {
				assert.strictEqual(update[key], null, key);
			}
		});

		test('stores start date when hearing has no end date', async () => {
			const service = svc();
			const context = ctx();
			await buildHandleAppealEventMessage(service)(msg({ eventType: 'hearing', eventEndDateTime: null }), context);

			const { create, update } = service.dbClient.appealEvent.upsert.mock.calls[0].arguments[0];
			assert.deepStrictEqual(update.eventStartDateTime, new Date('2025-03-01T10:00:00.000Z'));
			assert.strictEqual(update.eventEndDateTime, null);
			assert.deepStrictEqual(create.eventStartDateTime, new Date('2025-03-01T10:00:00.000Z'));
		});

		test('stores null start date when hearing has an end date but no start date', async () => {
			const service = svc();
			const context = ctx();
			await buildHandleAppealEventMessage(service)(msg({ eventType: 'hearing', eventStartDateTime: null }), context);

			const { update } = service.dbClient.appealEvent.upsert.mock.calls[0].arguments[0];
			assert.strictEqual(update.eventStartDateTime, null);
			assert.deepStrictEqual(update.eventEndDateTime, new Date('2025-03-01T12:00:00.000Z'));
		});
		test('stores null venue address when the hearing venue is not confirmed', async () => {
			const service = svc();
			const context = ctx();
			const message = msg({ eventType: 'hearing', addressLine1: null, addressTown: null, addressCounty: null });
			delete message.addressLine2;
			delete message.addressPostcode;
			await buildHandleAppealEventMessage(service)(message, context);

			const { update } = service.dbClient.appealEvent.upsert.mock.calls[0].arguments[0];
			for (const key of ['addressLine1', 'addressLine2', 'addressTown', 'addressCounty', 'addressPostcode']) {
				assert.strictEqual(update[key], null, key);
			}
		});

		test('does not upsert AppealEvent for site visit event types', async () => {
			const service = svc();
			const context = ctx();
			await buildHandleAppealEventMessage(service)(msg(), context);

			assert.strictEqual(service.dbClient.appealEvent.upsert.mock.callCount(), 0);
		});

		test('ignores hearing event if case not found in database', async () => {
			const service = svc({ caseExists: false });
			const context = ctx();
			await buildHandleAppealEventMessage(service)(msg({ eventType: 'hearing' }), context);

			assert.strictEqual(service.dbClient.appealCase.findUnique.mock.callCount(), 1);
			assert.strictEqual(service.dbClient.appealEvent.upsert.mock.callCount(), 0);
		});

		test('throws on AppealEvent upsert failure', async () => {
			const service = svc({ upsertThrow: true });
			const context = ctx();
			await assert.rejects(() => buildHandleAppealEventMessage(service)(msg({ eventType: 'inquiry' }), context), {
				message: 'Failed to process appeal event for case APP/W1234/D/25/1234567: db upsert failed'
			});
		});

		for (const eventType of ['in_house', 'pre_inquiry', 'pre_inquiry_virtual']) {
			test(`ignores unsupported event type (${eventType})`, async () => {
				const service = svc();
				const context = ctx();
				await buildHandleAppealEventMessage(service)(msg({ eventType }), context);

				assert.strictEqual(service.dbClient.$transaction.mock.callCount(), 0);
				assert.strictEqual(service.dbClient.appealCase.findUnique.mock.callCount(), 0);
				assert.strictEqual(service.dbClient.appealCase.update.mock.callCount(), 0);
				assert.strictEqual(service.dbClient.appealEvent.upsert.mock.callCount(), 0);
			});
		}

		test('ignores event if case not found in database', async () => {
			const service = svc({ caseExists: false });
			const context = ctx();
			await buildHandleAppealEventMessage(service)(msg(), context);

			assert.strictEqual(service.dbClient.appealCase.findUnique.mock.callCount(), 1);
			assert.strictEqual(service.dbClient.appealCase.update.mock.callCount(), 0);
		});

		test('throws on update failure', async () => {
			const service = svc({ updateThrow: true });
			const context = ctx();
			await assert.rejects(() => buildHandleAppealEventMessage(service)(msg(), context), {
				message: 'Failed to process appeal event for case APP/W1234/D/25/1234567: db update failed'
			});
		});

		test('logs are called', async () => {
			const service = svc();
			const context = ctx();
			await buildHandleAppealEventMessage(service)(msg(), context);
			assert.ok(context.log.mock.callCount() > 0, 'Expected logging');
		});
	});
});
