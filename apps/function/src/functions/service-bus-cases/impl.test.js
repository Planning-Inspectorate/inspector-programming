import { describe, test, mock } from 'node:test';
import assert from 'node:assert';
import { APPEAL_CASE_STATUS, APPEAL_LINKED_CASE_STATUS, MESSAGE_EVENT_TYPE } from '@planning-inspectorate/data-model';
import { buildHandleCaseMessage, mapToDatabase, deleteCase, upsertCase } from './impl.js';

// BASE TEST DATA - Single source of truth

const BASE_MESSAGE = {
	caseReference: 'APP/W1234/D/25/1234567',
	caseId: 12345,
	caseStatus: 'ready_to_start',
	caseType: 'D',
	caseProcedure: 'written',
	originalDevelopmentDescription: 'Test development',
	allocationLevel: 'A',
	allocationBand: 1,
	siteAddressLine1: '1 Test Street',
	siteAddressLine2: null,
	siteAddressTown: 'Test Town',
	siteAddressCounty: 'Test County',
	siteAddressPostcode: 'TE1 1ST',
	lpaCode: 'E1234',
	lpaName: 'Test LPA',
	caseCreatedDate: '2025-01-01T00:00:00.000Z',
	caseValidDate: '2025-01-02T00:00:00.000Z',
	finalCommentsDueDate: null,
	linkedCaseStatus: null,
	leadCaseReference: null,
	appellantCostsAppliedFor: false,
	lpaCostsAppliedFor: false,
	inspectorId: null,
	padsSapId: null,
	specialisms: [],
	caseOfficerId: 'officer-1',
	caseSpecialisms: [],
	caseSubmittedDate: '2025-01-01T00:00:00.000Z',
	caseUpdatedDate: '2025-01-01T00:00:00.000Z',
	caseValidationDate: '2025-01-01T00:00:00.000Z',
	caseValidationOutcome: 'valid',
	caseValidationInvalidDetails: [],
	caseValidationIncompleteDetails: [],
	caseExtensionDate: '2025-01-01T00:00:00.000Z',
	caseStartedDate: '2025-01-01T00:00:00.000Z',
	casePublishedDate: '2025-01-01T00:00:00.000Z',
	lpaQuestionnaireDueDate: '2025-01-01T00:00:00.000Z',
	lpaQuestionnaireSubmittedDate: '2025-01-01T00:00:00.000Z',
	lpaQuestionnaireCreatedDate: '2025-01-01T00:00:00.000Z',
	lpaQuestionnairePublishedDate: '2025-01-01T00:00:00.000Z',
	lpaQuestionnaireValidationOutcome: 'complete',
	lpaQuestionnaireValidationOutcomeDate: '2025-01-01T00:00:00.000Z',
	lpaQuestionnaireValidationDetails: [],
	lpaStatement: '',
	caseWithdrawnDate: '2025-01-01T00:00:00.000Z',
	caseTransferredDate: '2025-01-01T00:00:00.000Z',
	transferredCaseClosedDate: '2025-01-01T00:00:00.000Z',
	caseDecisionOutcomeDate: '2025-01-01T00:00:00.000Z',
	caseDecisionPublishedDate: '2025-01-01T00:00:00.000Z',
	caseDecisionOutcome: 'allowed',
	caseCompletedDate: '2025-01-01T00:00:00.000Z',
	enforcementNotice: false,
	applicationReference: 'APP/123',
	applicationDate: '2025-01-01T00:00:00.000Z',
	applicationDecision: 'granted',
	applicationDecisionDate: '2025-01-01T00:00:00.000Z',
	caseSubmissionDueDate: '2025-01-01T00:00:00.000Z',
	siteAccessDetails: [],
	siteSafetyDetails: [],
	siteAreaSquareMetres: 100,
	floorSpaceSquareMetres: 100,
	isCorrectAppealType: true,
	isGreenBelt: false,
	designatedSitesNames: ['Test Site'],
	typeOfPlanningApplication: 'householder-planning',
	inConservationArea: false,
	ownsAllLand: true,
	ownsSomeLand: false,
	knowsOtherOwners: 'No',
	knowsAllOwners: 'Yes',
	advertisedAppeal: false,
	notificationMethod: [],
	ownersInformed: false,
	changedDevelopmentDescription: false,
	newConditionDetails: '',
	nearbyCaseReferences: [],
	neighbouringSiteAddresses: [],
	affectedListedBuildingNumbers: [],
	isAonbNationalLandscape: false
};

const NULL_COORDS = { latitude: null, longitude: null };
const VALID_COORDS = { latitude: 51.5, longitude: -0.12 };
const VALID_POSTCODE_RESPONSE = { results: [{ DPA: { LAT: 51.5, LNG: -0.12 } }] };

const msg = (overrides = {}) => ({ ...BASE_MESSAGE, ...overrides });

const ctx = (type = MESSAGE_EVENT_TYPE.CREATE) => ({
	log: mock.fn(),
	triggerMetadata: { applicationProperties: { type } }
});

const svc = (options = {}) => {
	const { upsertThrow, deleteThrow, deleteNotFound, postcodeResponse } = options;

	const mocks = {
		delete: mock.fn(async () => {
			if (deleteNotFound) {
				const err = new Error('Not found');
				err.code = 'P2025';
				throw err;
			}
			if (deleteThrow) throw new Error('db delete failed');
		}),
		upsert: mock.fn(async () => {
			if (upsertThrow) throw new Error('db upsert failed');
			return { caseReference: 'APP/123' };
		}),
		updateMany: mock.fn(async () => ({ count: 0 })),
		deleteMany: mock.fn(async () => ({ count: 0 })),
		findMany: mock.fn(async () => []),
		create: mock.fn(async () => ({})),
		upsertSpecialism: mock.fn(async () => ({})),
		upsertStatus: mock.fn(async () => ({})),
		transaction: mock.fn(async (cb) =>
			cb({
				appealCase: {
					delete: mocks.delete,
					upsert: mocks.upsert,
					updateMany: mocks.updateMany
				},
				appealEvent: {
					deleteMany: mocks.deleteMany,
					findMany: mock.fn(async () => [])
				},
				appealEventEstimate: {
					findUnique: mock.fn(async () => null)
				},
				appealEventSchedule: {
					upsert: mock.fn(async () => ({}))
				},
				appealCaseSpecialism: {
					deleteMany: mocks.deleteMany,
					create: mocks.create,
					findMany: mocks.findMany,
					upsert: mocks.upsertSpecialism
				},
				appealCasePollStatus: {
					upsert: mocks.upsertStatus
				}
			})
		)
	};

	return {
		dbClient: {
			appealCase: { delete: mocks.delete, upsert: mocks.upsert },
			appealCaseSpecialism: { deleteMany: mocks.deleteMany, create: mocks.create },
			appealCasePollStatus: { upsert: mocks.upsertStatus },
			$transaction: mocks.transaction
		},
		osApiClient: { addressesForPostcode: mock.fn(async () => postcodeResponse) },
		mocks
	};
};

const assertCalls = (mockFn, expected, name) => {
	assert.strictEqual(
		mockFn.mock.callCount(),
		expected,
		`${name}: expected ${expected} calls, got ${mockFn.mock.callCount()}`
	);
};

describe('service-bus-cases', () => {
	describe('mapToDatabase', () => {
		test('maps fields and coordinates correctly', () => {
			const result = mapToDatabase(msg(), VALID_COORDS);
			assert.strictEqual(result.caseReference, 'APP/W1234/D/25/1234567');
			assert.strictEqual(result.caseId, 12345);
			assert.strictEqual(result.siteAddressLatitude, 51.5);
			assert.strictEqual(result.siteAddressLongitude, -0.12);
		});

		test('handles null coordinates', () => {
			const result = mapToDatabase(msg(), NULL_COORDS);
			assert.strictEqual(result.siteAddressLatitude, null);
			assert.strictEqual(result.siteAddressLongitude, null);
		});

		test('converts date strings to Date objects', () => {
			const result = mapToDatabase(msg(), NULL_COORDS);
			assert.ok(result.caseCreatedDate instanceof Date);
			assert.strictEqual(result.caseCreatedDate.toISOString(), '2025-01-01T00:00:00.000Z');
		});

		test('handles missing optional fields with null', () => {
			const result = mapToDatabase(msg({ caseStatus: undefined, caseProcedure: undefined }), NULL_COORDS);
			assert.strictEqual(result.caseStatus, null);
			assert.strictEqual(result.caseProcedure, null);
		});

		test('does not add LeadCase if linkedCaseStatus not set', () => {
			const result = mapToDatabase(
				msg({ linkedCaseStatus: APPEAL_LINKED_CASE_STATUS.LEAD, leadCaseReference: 'LEAD-REF-1' }),
				NULL_COORDS
			);
			assert.strictEqual(result.LeadCase, undefined);
		});

		test('does not add LeadCase if case is lead', () => {
			const result = mapToDatabase(
				msg({ linkedCaseStatus: APPEAL_LINKED_CASE_STATUS.LEAD, leadCaseReference: 'LEAD-REF-1' }),
				NULL_COORDS
			);
			assert.strictEqual(result.LeadCase, undefined);
		});

		test('adds LeadCase if case is child', () => {
			const result = mapToDatabase(
				msg({ linkedCaseStatus: APPEAL_LINKED_CASE_STATUS.CHILD, leadCaseReference: '6011010' }),
				NULL_COORDS
			);
			assert.deepStrictEqual(result.LeadCase?.connectOrCreate, {
				where: { caseReference: '6011010' },
				create: {
					caseId: 11010,
					caseReference: '6011010'
				}
			});
		});

		test('excludes empty designatedSitesNames', () => {
			const result = mapToDatabase(msg({ designatedSitesNames: [] }), NULL_COORDS);
			assert.strictEqual(result.designatedSitesNames, null);
		});
		test('includes designatedSitesNames array', () => {
			const result = mapToDatabase(msg({ designatedSitesNames: ['S1', 'S2'] }), NULL_COORDS);
			assert.strictEqual(result.designatedSitesNames, '["S1","S2"]');
		});

		test('maps inspectorId from message', () => {
			assert.strictEqual(mapToDatabase(msg({ inspectorId: 'insp-1' }), NULL_COORDS).inspectorId, 'insp-1');
		});

		test('maps inspectorId to null when not provided', () => {
			const { inspectorId: _omit, ...withoutInspector } = msg();
			assert.strictEqual(mapToDatabase(withoutInspector, NULL_COORDS).inspectorId, null);
		});

		test('maps padsSapId from message', () => {
			assert.strictEqual(mapToDatabase(msg({ padsSapId: 'pads-1' }), NULL_COORDS).padsSapId, 'pads-1');
		});

		test('maps padsSapId to null when not provided', () => {
			const { padsSapId: _omit, ...withoutPads } = msg();
			assert.strictEqual(mapToDatabase(withoutPads, NULL_COORDS).padsSapId, null);
		});

		test('maps caseOfficerId from message', () => {
			const result = mapToDatabase(msg({ caseOfficerId: 'officer-abc' }), NULL_COORDS);
			assert.strictEqual(result.caseOfficerId, 'officer-abc');
		});

		test('maps caseOfficerId to null when not provided', () => {
			const result = mapToDatabase(msg({ caseOfficerId: null }), NULL_COORDS);
			assert.strictEqual(result.caseOfficerId, null);
		});

		test('maps caseManagementConferenceDate to a Date', () => {
			const result = mapToDatabase(msg({ caseManagementConferenceDate: '2025-03-04T10:30:00.000Z' }), NULL_COORDS);
			assert.ok(result.caseManagementConferenceDate instanceof Date);
			assert.strictEqual(result.caseManagementConferenceDate.toISOString(), '2025-03-04T10:30:00.000Z');
		});

		test('maps caseManagementConferenceDate to null when null', () => {
			const result = mapToDatabase(msg({ caseManagementConferenceDate: null }), NULL_COORDS);
			assert.strictEqual(result.caseManagementConferenceDate, null);
		});

		test('maps caseManagementConferenceDate to null when not provided (e.g. HAS message)', () => {
			const result = mapToDatabase(msg(), NULL_COORDS);
			assert.strictEqual(result.caseManagementConferenceDate, null);
		});
	});

	describe('deleteCase', () => {
		test('calls database delete with correct caseReference', async (testContext) => {
			testContext.mock.timers.enable({
				apis: ['Date'],
				now: new Date('2023-10-04T12:00:00Z')
			});
			const service = svc();
			await deleteCase(service, 'APP/123', mock.fn());
			assertCalls(service.mocks.transaction, 1, 'transaction');
			assertCalls(service.mocks.delete, 1, 'delete');
			assert.deepStrictEqual(service.mocks.delete.mock.calls[0].arguments[0], { where: { caseReference: 'APP/123' } });
			assert.deepStrictEqual(service.mocks.upsertStatus.mock.calls[0].arguments[0], {
				where: { id: 1 },
				create: { lastPollAt: new Date(), casesFetched: -1 },
				update: { lastPollAt: new Date() }
			});
		});

		test('throws when caseReference empty', async () => {
			await assert.rejects(() => deleteCase(svc(), '', mock.fn()), { message: 'Delete event missing caseReference' });
		});

		test('throws when caseReference null', async () => {
			await assert.rejects(() => deleteCase(svc(), null, mock.fn()), { message: 'Delete event missing caseReference' });
		});

		test('handles P2025 not found gracefully', async () => {
			const service = svc({ deleteNotFound: true });
			await deleteCase(service, 'APP/123', mock.fn());
			assertCalls(service.mocks.delete, 1, 'delete');
		});

		test('wraps database errors', async () => {
			await assert.rejects(() => deleteCase(svc({ deleteThrow: true }), 'APP/123', mock.fn()), {
				message: 'Failed to delete case APP/123: db delete failed'
			});
		});
	});

	describe('upsertCase', () => {
		test('upserts with coordinates when postcode provided', async (testContext) => {
			testContext.mock.timers.enable({
				apis: ['Date'],
				now: new Date('2023-10-04T12:00:00Z')
			});
			const service = svc({ postcodeResponse: VALID_POSTCODE_RESPONSE });
			await upsertCase(service, msg(), mock.fn());
			assertCalls(service.mocks.upsert, 1, 'upsert');
			assertCalls(service.mocks.transaction, 1, 'transaction');
			assert.deepStrictEqual(service.mocks.upsertStatus.mock.calls[0].arguments[0], {
				where: { id: 1 },
				create: { lastPollAt: new Date(), casesFetched: -1 },
				update: { lastPollAt: new Date() }
			});
		});

		test('continues without coordinates when lookup fails', async () => {
			const service = svc({ postcodeResponse: null });
			await upsertCase(service, msg(), mock.fn());
			assertCalls(service.mocks.upsert, 1, 'upsert');
		});

		test('skips coordinate lookup when no postcode', async () => {
			const service = svc();
			await upsertCase(service, msg({ siteAddressPostcode: null }), mock.fn());
			assertCalls(service.mocks.upsert, 1, 'upsert');
		});

		test('throws when caseReference missing', async () => {
			await assert.rejects(() => upsertCase(svc(), msg({ caseReference: null }), mock.fn()), {
				message: 'Upsert event missing caseReference'
			});
		});

		test('syncs specialisms when provided', async () => {
			const service = svc({ postcodeResponse: VALID_POSTCODE_RESPONSE });
			await upsertCase(
				service,
				msg({
					caseSpecialisms: ['Highways', 'Heritage']
				}),
				mock.fn()
			);

			assertCalls(service.mocks.upsert, 1, 'upsert');
			assertCalls(service.mocks.deleteMany, 1, 'deleteMany');
			assertCalls(service.mocks.upsertSpecialism, 2, 'appealCaseSpecialism.upsert');
			assertCalls(service.mocks.findMany, 0, 'findMany');
			assertCalls(service.mocks.create, 0, 'create');
		});

		test('filters invalid specialisms', async () => {
			const service = svc({ postcodeResponse: VALID_POSTCODE_RESPONSE });
			await upsertCase(
				service,
				msg({
					caseSpecialisms: ['Valid', null, '']
				}),
				mock.fn()
			);
			assertCalls(service.mocks.deleteMany, 1, 'deleteMany');
			assertCalls(service.mocks.upsertSpecialism, 1, 'appealCaseSpecialism.upsert');
			assertCalls(service.mocks.create, 0, 'create');
		});

		test('wraps upsert errors', async () => {
			await assert.rejects(
				() => upsertCase(svc({ postcodeResponse: VALID_POSTCODE_RESPONSE, upsertThrow: true }), msg(), mock.fn()),
				/Failed to upsert case/
			);
		});
	});

	describe('buildHandleCaseMessage', () => {
		test('deletes for DELETE event', async () => {
			const service = svc();
			await buildHandleCaseMessage(service, 'appeal-has.schema.json')(msg(), ctx(MESSAGE_EVENT_TYPE.DELETE));
			assertCalls(service.mocks.delete, 1, 'delete');
			assertCalls(service.mocks.upsert, 0, 'upsert');
		});

		test('deletes when inspectorId set', async () => {
			const service = svc();
			await buildHandleCaseMessage(service, 'appeal-has.schema.json')(
				msg({ inspectorId: 'insp-1' }),
				ctx(MESSAGE_EVENT_TYPE.UPDATE)
			);
			assertCalls(service.mocks.delete, 1, 'delete');
			assertCalls(service.mocks.upsert, 0, 'upsert');
		});

		test('deletes when padsSapId set', async () => {
			const service = svc();
			await buildHandleCaseMessage(service, 'appeal-has.schema.json')(
				msg({ padsSapId: 'id-1' }),
				ctx(MESSAGE_EVENT_TYPE.UPDATE)
			);
			assertCalls(service.mocks.delete, 1, 'delete');
			assertCalls(service.mocks.upsert, 0, 'upsert');
		});
		test('retains eligible hearing case when inspectorId set', async () => {
			const service = svc({ postcodeResponse: VALID_POSTCODE_RESPONSE });
			await buildHandleCaseMessage(service, 'appeal-has.schema.json')(
				msg({ caseType: 'W', caseProcedure: 'hearing', inspectorId: 'insp-1' }),
				ctx(MESSAGE_EVENT_TYPE.UPDATE)
			);
			assertCalls(service.mocks.delete, 0, 'delete');
			assertCalls(service.mocks.upsert, 1, 'upsert');
			assert.strictEqual(service.mocks.upsert.mock.calls[0].arguments[0].create.inspectorId, 'insp-1');
		});

		test('retains eligible inquiry cases for the other planning and advert types', async () => {
			for (const caseType of ['Y', 'D', 'Z', 'ZP', 'Q', 'S', 'V', 'H', 'ZA']) {
				const service = svc({ postcodeResponse: VALID_POSTCODE_RESPONSE });
				await buildHandleCaseMessage(service, 'appeal-has.schema.json')(
					msg({ caseType, caseProcedure: 'inquiry', inspectorId: 'insp-1' }),
					ctx(MESSAGE_EVENT_TYPE.CREATE)
				);
				assertCalls(service.mocks.delete, 0, `delete ${caseType}`);
				assertCalls(service.mocks.upsert, 1, `upsert ${caseType}`);
			}
		});

		test('deletes enforcement hearing case when inspectorId set (out of scope)', async () => {
			const service = svc();
			await buildHandleCaseMessage(service, 'appeal-has.schema.json')(
				msg({ caseType: 'C', caseProcedure: 'hearing', inspectorId: 'insp-1' }),
				ctx(MESSAGE_EVENT_TYPE.UPDATE)
			);
			assertCalls(service.mocks.delete, 1, 'delete');
			assertCalls(service.mocks.upsert, 0, 'upsert');
		});

		test('deletes eligible type with written procedure when inspectorId set', async () => {
			const service = svc();
			await buildHandleCaseMessage(service, 'appeal-has.schema.json')(
				msg({ caseType: 'W', caseProcedure: 'written', inspectorId: 'insp-1' }),
				ctx(MESSAGE_EVENT_TYPE.UPDATE)
			);
			assertCalls(service.mocks.delete, 1, 'delete');
			assertCalls(service.mocks.upsert, 0, 'upsert');
		});

		test('retains eligible inquiry case when padsSapId set', async () => {
			const service = svc({ postcodeResponse: VALID_POSTCODE_RESPONSE });
			await buildHandleCaseMessage(service, 'appeal-has.schema.json')(
				msg({ caseType: 'Y', caseProcedure: 'inquiry', padsSapId: 'pads-1' }),
				ctx(MESSAGE_EVENT_TYPE.UPDATE)
			);
			assertCalls(service.mocks.delete, 0, 'delete');
			assertCalls(service.mocks.upsert, 1, 'upsert');
			assert.strictEqual(service.mocks.upsert.mock.calls[0].arguments[0].create.padsSapId, 'pads-1');
		});

		test('deletes written case for eligible type when padsSapId set', async () => {
			const service = svc();
			await buildHandleCaseMessage(service, 'appeal-has.schema.json')(
				msg({ caseType: 'H', caseProcedure: 'written', padsSapId: 'pads-1' }),
				ctx(MESSAGE_EVENT_TYPE.UPDATE)
			);
			assertCalls(service.mocks.delete, 1, 'delete');
			assertCalls(service.mocks.upsert, 0, 'upsert');
		});

		test('deletes retained hearing case once it reaches an end state', async () => {
			const service = svc();
			await buildHandleCaseMessage(service, 'appeal-has.schema.json')(
				msg({
					caseType: 'W',
					caseProcedure: 'hearing',
					inspectorId: 'insp-1',
					caseStatus: APPEAL_CASE_STATUS.COMPLETE
				}),
				ctx(MESSAGE_EVENT_TYPE.UPDATE)
			);
			assertCalls(service.mocks.delete, 1, 'delete');
			assertCalls(service.mocks.upsert, 0, 'upsert');
		});

		test('upserts with inspectorId and padsSapId null when a retained case is unassigned again', async () => {
			const service = svc({ postcodeResponse: VALID_POSTCODE_RESPONSE });
			await buildHandleCaseMessage(service, 'appeal-has.schema.json')(
				msg({ caseType: 'W', caseProcedure: 'hearing', inspectorId: null, padsSapId: null }),
				ctx(MESSAGE_EVENT_TYPE.UPDATE)
			);
			assertCalls(service.mocks.upsert, 1, 'upsert');
			const { update } = service.mocks.upsert.mock.calls[0].arguments[0];
			assert.strictEqual(update.inspectorId, null);
			assert.strictEqual(update.padsSapId, null);
		});

		test('deletes when end status', async () => {
			const service = svc();
			await buildHandleCaseMessage(service, 'appeal-has.schema.json')(
				msg({ caseStatus: APPEAL_CASE_STATUS.TRANSFERRED }),
				ctx(MESSAGE_EVENT_TYPE.UPDATE)
			);
			assertCalls(service.mocks.delete, 1, 'delete');
			assertCalls(service.mocks.upsert, 0, 'upsert');
		});

		test('upserts for CREATE without inspectorId', async () => {
			const service = svc({ postcodeResponse: VALID_POSTCODE_RESPONSE });
			await buildHandleCaseMessage(service, 'appeal-has.schema.json')(msg(), ctx(MESSAGE_EVENT_TYPE.CREATE));
			assertCalls(service.mocks.delete, 0, 'delete');
			assertCalls(service.mocks.upsert, 1, 'upsert');
		});

		test('upserts for UPDATE without inspectorId', async () => {
			const service = svc({ postcodeResponse: VALID_POSTCODE_RESPONSE });
			await buildHandleCaseMessage(service, 'appeal-has.schema.json')(msg(), ctx(MESSAGE_EVENT_TYPE.UPDATE));
			assertCalls(service.mocks.upsert, 1, 'upsert');
		});

		test('logs are called', async () => {
			const service = svc({ postcodeResponse: VALID_POSTCODE_RESPONSE });
			const context = ctx(MESSAGE_EVENT_TYPE.CREATE);
			await buildHandleCaseMessage(service, 'appeal-has.schema.json')(msg(), context);
			assert.ok(context.log.mock.callCount() > 0, 'Expected logging');
		});
	});
});
