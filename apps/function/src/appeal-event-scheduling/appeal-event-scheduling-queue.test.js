import { describe, test, mock } from 'node:test';
import assert from 'node:assert';
import {
	APPEAL_EVENT_SCHEDULE_STATUS,
	isReadyForScheduling,
	runAppealEventScheduling,
	upsertReadyAppealOralEventsForScheduling
} from './appeal-event-scheduling-queue.js';

const CASE_REF = '6000123';
const ESTIMATE = { preparationTime: 0.5, sittingTime: 1, reportingTime: 2 };
const START = new Date('2026-03-01T10:00:00.000Z');
const EVENT = { eventId: 'e1', caseReference: CASE_REF, eventStartDateTime: START };
const WHERE_E1 = { eventId: 'e1' };

const tx = ({ estimate = ESTIMATE, events = [EVENT], inProgress = 0, lockError = null, existing = [] } = {}) => ({
	appealEventSchedulingLock: {
		upsert: mock.fn(async () => {
			if (lockError) throw lockError;
		})
	},
	appealEventEstimate: { findUnique: mock.fn(async () => estimate) },
	appealEvent: { findMany: mock.fn(async () => events) },
	appealEventSchedule: {
		count: mock.fn(async () => inProgress),
		findMany: mock.fn(async () => existing),
		upsert: mock.fn(async () => ({}))
	}
});

describe('appeal-event-scheduling-queue', () => {
	describe('isReadyForScheduling', () => {
		test('true when start date and all estimate times present (including 0)', () => {
			assert.strictEqual(isReadyForScheduling(EVENT, ESTIMATE), true);
			assert.strictEqual(isReadyForScheduling(EVENT, { preparationTime: 0, sittingTime: 0, reportingTime: 0 }), true);
		});

		test('false when any field missing', () => {
			assert.strictEqual(isReadyForScheduling({ eventStartDateTime: null }, ESTIMATE), false);
			assert.strictEqual(isReadyForScheduling(null, ESTIMATE), false);
			assert.strictEqual(isReadyForScheduling(EVENT, null), false);
			for (const key of Object.keys(ESTIMATE)) {
				assert.strictEqual(isReadyForScheduling(EVENT, { ...ESTIMATE, [key]: null }), false);
			}
		});
	});

	describe('upsertReadyAppealOralEventsForScheduling', () => {
		test('takes the scheduling lock, saves Pending and returns the event when nothing is being scheduled', async () => {
			const client = tx();
			const result = await upsertReadyAppealOralEventsForScheduling(client, CASE_REF, mock.fn());

			assert.strictEqual(result, 'e1');
			assert.strictEqual(client.appealEventSchedulingLock.upsert.mock.callCount(), 1);
			const args = client.appealEventSchedule.upsert.mock.calls[0].arguments[0];
			assert.deepStrictEqual(args.where, WHERE_E1);
			assert.strictEqual(args.create.status, APPEAL_EVENT_SCHEDULE_STATUS.PENDING);
			assert.strictEqual(args.create.startDate, START);
			assert.strictEqual(args.update.status, APPEAL_EVENT_SCHEDULE_STATUS.PENDING);
		});

		test('saves Ready when another event is being scheduled', async () => {
			const client = tx({ inProgress: 1 });
			const result = await upsertReadyAppealOralEventsForScheduling(client, CASE_REF, mock.fn());

			assert.strictEqual(result, null);
			assert.deepStrictEqual(client.appealEventSchedule.upsert.mock.calls[0].arguments[0], {
				where: WHERE_E1,
				create: {
					caseReference: CASE_REF,
					eventId: 'e1',
					status: APPEAL_EVENT_SCHEDULE_STATUS.READY,
					startDate: START
				},
				update: { startDate: START, status: APPEAL_EVENT_SCHEDULE_STATUS.READY, completedAt: null }
			});
		});

		test('only the first ready event is Pending when nothing is being scheduled', async () => {
			const client = tx({ events: [EVENT, { ...EVENT, eventId: 'e2' }] });
			const result = await upsertReadyAppealOralEventsForScheduling(client, CASE_REF, mock.fn());

			assert.strictEqual(result, 'e1');
			assert.deepStrictEqual(
				client.appealEventSchedule.upsert.mock.calls.map((c) => c.arguments[0].create.status),
				[APPEAL_EVENT_SCHEDULE_STATUS.PENDING, APPEAL_EVENT_SCHEDULE_STATUS.READY]
			);
		});

		test('does not lock or save when no event is ready', async () => {
			const client = tx({ estimate: { ...ESTIMATE, reportingTime: null } });
			const result = await upsertReadyAppealOralEventsForScheduling(client, CASE_REF, mock.fn());

			assert.strictEqual(result, null);
			assert.strictEqual(client.appealEventSchedulingLock.upsert.mock.callCount(), 0);
			assert.strictEqual(client.appealEventSchedule.upsert.mock.callCount(), 0);
		});

		test('throws when the scheduling lock cannot be acquired, without saving', async () => {
			const client = tx({ lockError: new Error('Transaction timed out') });
			await assert.rejects(() => upsertReadyAppealOralEventsForScheduling(client, CASE_REF, mock.fn()), {
				message: 'Transaction timed out'
			});
			assert.strictEqual(client.appealEventSchedule.upsert.mock.callCount(), 0);
		});

		const schedule = (status, startDate = START, updatedAt = new Date()) => ({
			eventId: 'e1',
			status,
			startDate,
			updatedAt
		});

		test('skips an event already Scheduled for the same start date', async () => {
			const client = tx({ existing: [schedule(APPEAL_EVENT_SCHEDULE_STATUS.SCHEDULED)] });
			const result = await upsertReadyAppealOralEventsForScheduling(client, CASE_REF, mock.fn());

			assert.strictEqual(result, null);
			assert.strictEqual(client.appealEventSchedule.upsert.mock.callCount(), 0);
		});

		test('skips an event currently being scheduled for the same start date', async () => {
			const client = tx({ existing: [schedule(APPEAL_EVENT_SCHEDULE_STATUS.PENDING)], inProgress: 1 });
			const result = await upsertReadyAppealOralEventsForScheduling(client, CASE_REF, mock.fn());

			assert.strictEqual(result, null);
			assert.strictEqual(client.appealEventSchedule.upsert.mock.callCount(), 0);
		});

		test('skips a Scheduled event even when its start date changes', async () => {
			const client = tx({
				existing: [schedule(APPEAL_EVENT_SCHEDULE_STATUS.SCHEDULED, new Date('2026-02-01T10:00:00.000Z'))]
			});
			const result = await upsertReadyAppealOralEventsForScheduling(client, CASE_REF, mock.fn());

			assert.strictEqual(result, null);
			assert.strictEqual(client.appealEventSchedule.upsert.mock.callCount(), 0);
		});

		test('skips a Scheduled event when only its venue changes', async () => {
			const client = tx({
				events: [{ ...EVENT, addressLine1: '1 Venue Road', addressPostcode: 'VE1 1NU' }],
				existing: [schedule(APPEAL_EVENT_SCHEDULE_STATUS.SCHEDULED)]
			});
			const result = await upsertReadyAppealOralEventsForScheduling(client, CASE_REF, mock.fn());

			assert.strictEqual(result, null);
			assert.strictEqual(client.appealEventSchedule.upsert.mock.callCount(), 0);
		});

		test('re-schedules a Pending event when its start date changes', async () => {
			const client = tx({
				existing: [schedule(APPEAL_EVENT_SCHEDULE_STATUS.PENDING, new Date('2026-02-01T10:00:00.000Z'))]
			});
			const result = await upsertReadyAppealOralEventsForScheduling(client, CASE_REF, mock.fn());

			assert.strictEqual(result, 'e1');
			assert.strictEqual(client.appealEventSchedule.upsert.mock.callCount(), 1);
		});

		test('skips a Failed event that has not been updated since the last attempt', async () => {
			const lastAttemptAt = new Date('2026-03-01T09:00:00.000Z');
			const client = tx({
				events: [{ ...EVENT, updatedAt: new Date('2026-03-01T08:00:00.000Z') }],
				existing: [{ ...schedule(APPEAL_EVENT_SCHEDULE_STATUS.FAILED), lastAttemptAt }]
			});
			const log = mock.fn();
			const result = await upsertReadyAppealOralEventsForScheduling(client, CASE_REF, log);

			assert.strictEqual(result, null);
			assert.strictEqual(client.appealEventSchedule.upsert.mock.callCount(), 0);
			assert.ok(log.mock.calls.some((c) => String(c.arguments[0]).includes('previously failed scheduling')));
		});

		test('skips a Failed event but still schedules other ready events for the case', async () => {
			const lastAttemptAt = new Date('2026-03-01T09:00:00.000Z');
			const updatedAt = new Date('2026-03-01T08:00:00.000Z');
			const client = tx({
				events: [
					{ ...EVENT, updatedAt },
					{ ...EVENT, eventId: 'e2', updatedAt }
				],
				existing: [{ ...schedule(APPEAL_EVENT_SCHEDULE_STATUS.FAILED), lastAttemptAt }]
			});
			const result = await upsertReadyAppealOralEventsForScheduling(client, CASE_REF, mock.fn());

			assert.strictEqual(result, 'e2');
			assert.strictEqual(client.appealEventSchedule.upsert.mock.callCount(), 1);
			assert.deepStrictEqual(client.appealEventSchedule.upsert.mock.calls[0].arguments[0].where, { eventId: 'e2' });
		});

		test('re-schedules a Failed event updated since the last attempt, and stale Pending events', async () => {
			const lastAttemptAt = new Date('2026-03-01T09:00:00.000Z');
			for (const { event, existing } of [
				{
					event: { ...EVENT, updatedAt: new Date('2026-03-01T10:00:00.000Z') },
					existing: { ...schedule(APPEAL_EVENT_SCHEDULE_STATUS.FAILED), lastAttemptAt }
				},
				{
					event: EVENT,
					existing: schedule(APPEAL_EVENT_SCHEDULE_STATUS.PENDING, START, new Date(Date.now() - 31 * 60 * 1000))
				}
			]) {
				const client = tx({ events: [event], existing: [existing] });
				const result = await upsertReadyAppealOralEventsForScheduling(client, CASE_REF, mock.fn());

				assert.strictEqual(result, 'e1');
				assert.strictEqual(client.appealEventSchedule.upsert.mock.callCount(), 1);
			}
		});
	});

	describe('runAppealEventScheduling', () => {
		const dbClient = ({ readyQueue = [] } = {}) => {
			const queue = [...readyQueue];
			const schedule = {
				findUnique: mock.fn(async ({ where }) => ({ eventId: where.eventId, caseReference: CASE_REF })),
				updateMany: mock.fn(async () => ({ count: 1 })),
				findFirst: mock.fn(async () => (queue.length ? { eventId: queue[0] } : null)),
				update: mock.fn(async () => queue.shift())
			};
			const txClient = {
				appealEventSchedulingLock: { upsert: mock.fn(async () => ({})) },
				appealEventSchedule: schedule
			};
			return { appealEventSchedule: schedule, txClient, $transaction: mock.fn(async (fn) => fn(txClient)) };
		};

		test('does nothing when no event is given', async () => {
			const client = dbClient({ readyQueue: ['r1'] });
			const scheduleFn = mock.fn(async () => {});
			await runAppealEventScheduling(client, null, mock.fn(), scheduleFn);
			assert.strictEqual(scheduleFn.mock.callCount(), 0);
			assert.strictEqual(client.$transaction.mock.callCount(), 0);
		});

		test('schedules the event then picks up Ready events under the lock', async () => {
			const client = dbClient({ readyQueue: ['r1', 'r2'] });
			const scheduleFn = mock.fn(async () => {});
			await runAppealEventScheduling(client, 'e1', mock.fn(), scheduleFn);

			assert.deepStrictEqual(
				scheduleFn.mock.calls.map((c) => c.arguments[0].eventId),
				['e1', 'r1', 'r2']
			);
			assert.strictEqual(client.txClient.appealEventSchedulingLock.upsert.mock.callCount(), 3);
			assert.deepStrictEqual(
				client.appealEventSchedule.updateMany.mock.calls.map((c) => [
					c.arguments[0].where.eventId,
					c.arguments[0].data.status
				]),
				[
					['e1', APPEAL_EVENT_SCHEDULE_STATUS.SCHEDULED],
					['r1', APPEAL_EVENT_SCHEDULE_STATUS.SCHEDULED],
					['r2', APPEAL_EVENT_SCHEDULE_STATUS.SCHEDULED]
				]
			);
			assert.deepStrictEqual(
				client.appealEventSchedule.update.mock.calls.map((c) => c.arguments[0]),
				['r1', 'r2'].map((eventId) => ({ where: { eventId }, data: { status: APPEAL_EVENT_SCHEDULE_STATUS.PENDING } }))
			);
		});

		test('stops claiming Ready events once the per-invocation limit is reached', async () => {
			const client = dbClient({ readyQueue: ['r1', 'r2', 'r3'] });
			const scheduleFn = mock.fn(async () => {});
			await runAppealEventScheduling(client, 'e1', mock.fn(), scheduleFn, 2);

			assert.deepStrictEqual(
				scheduleFn.mock.calls.map((c) => c.arguments[0].eventId),
				['e1', 'r1']
			);
			assert.deepStrictEqual(
				client.appealEventSchedule.updateMany.mock.calls.map((c) => c.arguments[0].where.eventId),
				['e1', 'r1']
			);
			assert.strictEqual(client.appealEventSchedule.update.mock.callCount(), 1);
			assert.strictEqual(client.appealEventSchedule.findFirst.mock.callCount(), 1);
		});

		test('marks event Failed when scheduling throws', async () => {
			const client = dbClient();
			const scheduleFn = mock.fn(async () => {
				throw new Error('boom');
			});
			await runAppealEventScheduling(client, 'e1', mock.fn(), scheduleFn);

			const update = client.appealEventSchedule.updateMany.mock.calls[0].arguments[0];
			assert.strictEqual(update.data.status, APPEAL_EVENT_SCHEDULE_STATUS.FAILED);
		});

		test('logs instead of throwing when the database fails', async () => {
			const client = dbClient();
			client.$transaction = mock.fn(async () => {
				throw new Error('db down');
			});
			const log = mock.fn();
			await runAppealEventScheduling(
				client,
				'e1',
				log,
				mock.fn(async () => {})
			);
			assert.ok(log.mock.calls.some((c) => c.arguments[0] === 'Failed to run appeal event scheduling:'));
		});
	});
});
