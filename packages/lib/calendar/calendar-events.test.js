import { describe, it, mock } from 'node:test';
import { strict as assert } from 'node:assert';
import { generateAppealEventCalendarEvents } from './calendar-events.js';

describe('generateAppealEventCalendarEvents', () => {
	const timingRules = [
		{
			caseType: 'W',
			caseProcedure: 'hearing',
			allocationLevel: 'B',
			CalendarEventTiming: { prepTime: 2, siteVisitTime: 2, reportTime: 8, costsTime: 4 }
		}
	];
	const service = ({ bankHolidays = [] } = {}) => ({
		calendarClient: {
			getAllCalendarEventTimingRules: mock.fn(async () => timingRules),
			getEnglandWalesBankHolidays: mock.fn(async () => bankHolidays)
		}
	});
	const appealCase = {
		caseReference: '6000123',
		caseType: 'W',
		caseProcedure: 'hearing',
		caseLevel: 'B',
		lpaName: 'Test LPA',
		siteAddressLine1: '1 Main Street',
		siteAddressPostcode: 'AB12 3YZ',
		appellantCostsAppliedFor: false,
		lpaCostsAppliedFor: false
	};
	// Wednesday, in winter so Europe/London is the same as UTC
	const appealEvent = {
		eventType: 'hearing',
		eventStartDateTime: new Date('2026-01-14T10:00:00.000Z'),
		eventEndDateTime: new Date('2026-01-14T16:00:00.000Z')
	};
	const estimate = { preparationTime: 0.5, sittingTime: 1, reportingTime: 1 };

	/** @param {import('../graph/types.js').CalendarEventInput[]} events */
	const summary = (events) =>
		events.map((e) => [
			JSON.parse(e.singleValueExtendedProperties?.[0].value ?? '{}').eventType,
			e.start.dateTime,
			e.end.dateTime
		]);

	it('should create the sitting from the event start for the sitting estimate, with preparation before and reporting after', async () => {
		const events = await generateAppealEventCalendarEvents(service(), appealCase, appealEvent, estimate);

		assert.deepStrictEqual(summary(events), [
			['hearing', '2026-01-14T10:00:00.000', '2026-01-14T18:00:00.000'],
			['prep', '2026-01-13T09:00:00.000', '2026-01-13T13:00:00.000'],
			['report', '2026-01-15T09:00:00.000', '2026-01-15T17:00:00.000']
		]);
		assert.strictEqual(events[0].subject, '6000123, Planning, H, Test LPA, hearing, 1');
		assert.strictEqual(events[0].location.displayName, 'Venue TBC');
		assert.strictEqual(events[0].start.timeZone, 'Europe/London');
	});

	describe('sitting location', () => {
		const venue = {
			addressLine1: 'Council Offices',
			addressLine2: 'High Street',
			addressTown: 'Maidstone',
			addressCounty: 'Kent',
			addressPostcode: 'MD21 5XY'
		};
		const locations = (/** @type {import('../graph/types.js').CalendarEventInput[]} */ events) =>
			events.map((e) => [JSON.parse(e.singleValueExtendedProperties?.[0].value ?? '{}').eventType, e.location]);

		it('should use the confirmed event venue for sitting entries only', async () => {
			const events = await generateAppealEventCalendarEvents(
				service(),
				{ ...appealCase, appellantCostsAppliedFor: true },
				{ ...appealEvent, ...venue },
				estimate
			);
			const siteLocation = {
				displayName: '1 Main Street, AB12 3YZ',
				address: { street: '1 Main Street', postalCode: 'AB12 3YZ' }
			};
			assert.deepStrictEqual(locations(events), [
				[
					'hearing',
					{
						displayName: 'Council Offices, High Street, Maidstone, Kent, MD21 5XY',
						address: { street: 'Council Offices, High Street, Maidstone, Kent', postalCode: 'MD21 5XY' }
					}
				],
				['prep', siteLocation],
				['report', siteLocation],
				['costs', siteLocation]
			]);
		});

		it('should treat a venue with only a postcode as confirmed', async () => {
			const events = await generateAppealEventCalendarEvents(
				service(),
				appealCase,
				{ ...appealEvent, addressPostcode: 'MD21 5XY' },
				estimate
			);
			assert.deepStrictEqual(events[0].location, {
				displayName: 'MD21 5XY',
				address: { street: null, postalCode: 'MD21 5XY' }
			});
		});

		it('should show Venue TBC on sitting entries, not the appeal-site address, when the venue is not confirmed', async () => {
			const events = await generateAppealEventCalendarEvents(
				service(),
				appealCase,
				{ ...appealEvent, addressLine1: ' ', addressTown: 'Maidstone', addressPostcode: null },
				estimate
			);
			const siteLocation = {
				displayName: '1 Main Street, AB12 3YZ',
				address: { street: '1 Main Street', postalCode: 'AB12 3YZ' }
			};
			assert.deepStrictEqual(locations(events), [
				['hearing', { displayName: 'Venue TBC', address: { street: null, postalCode: null } }],
				['prep', siteLocation],
				['report', siteLocation]
			]);
		});

		it('should show Venue TBC on each sitting day when the venue is not confirmed', async () => {
			const events = await generateAppealEventCalendarEvents(service(), appealCase, appealEvent, {
				...estimate,
				sittingTime: 3
			});
			const sittings = events.filter((e) => e.subject.includes(', hearing, '));
			assert.strictEqual(sittings.length, 3);
			assert.ok(sittings.every((e) => e.location.displayName === 'Venue TBC'));
		});
	});

	it('should skip weekends, bank holidays and out-of-office days', async () => {
		const mondayEvent = {
			...appealEvent,
			eventStartDateTime: new Date('2026-01-12T10:00:00.000Z'),
			eventEndDateTime: new Date('2026-01-12T16:00:00.000Z')
		};
		const outOfOffice = [
			{ startTime: new Date('2026-01-13T00:00:00.000Z'), endTime: new Date('2026-01-13T23:00:00.000Z') }
		];
		const events = await generateAppealEventCalendarEvents(
			service({ bankHolidays: ['2026-01-14'] }),
			appealCase,
			mondayEvent,
			estimate,
			outOfOffice
		);

		assert.deepStrictEqual(summary(events).slice(1), [
			['prep', '2026-01-09T09:00:00.000', '2026-01-09T13:00:00.000'],
			['report', '2026-01-15T09:00:00.000', '2026-01-15T17:00:00.000']
		]);
	});

	it('should sit on consecutive working days when more than one sitting day is required', async () => {
		// Thursday start, Monday is a bank holiday
		const thursdayEvent = { ...appealEvent, eventStartDateTime: new Date('2026-01-15T10:00:00.000Z') };
		const events = await generateAppealEventCalendarEvents(
			service({ bankHolidays: ['2026-01-19'] }),
			appealCase,
			thursdayEvent,
			{ ...estimate, sittingTime: 2.5 }
		);

		assert.deepStrictEqual(summary(events), [
			['hearing', '2026-01-15T10:00:00.000', '2026-01-15T18:00:00.000'],
			['hearing', '2026-01-16T10:00:00.000', '2026-01-16T18:00:00.000'],
			['hearing', '2026-01-20T10:00:00.000', '2026-01-20T14:00:00.000'],
			['prep', '2026-01-14T09:00:00.000', '2026-01-14T13:00:00.000'],
			['report', '2026-01-21T09:00:00.000', '2026-01-21T17:00:00.000']
		]);
	});

	it('should keep the sitting start time when the clocks change', async () => {
		// Friday 27 March 2026 10:00 GMT, the clocks go forward on Sunday
		const fridayEvent = { ...appealEvent, eventStartDateTime: new Date('2026-03-27T10:00:00.000Z') };
		const events = await generateAppealEventCalendarEvents(service(), appealCase, fridayEvent, {
			...estimate,
			sittingTime: 2
		});

		assert.deepStrictEqual(summary(events).slice(0, 2), [
			['hearing', '2026-03-27T10:00:00.000', '2026-03-27T18:00:00.000'],
			['hearing', '2026-03-30T10:00:00.000', '2026-03-30T18:00:00.000']
		]);
	});

	it('should not create events for stages with no estimated time', async () => {
		const events = await generateAppealEventCalendarEvents(service(), appealCase, appealEvent, {
			...estimate,
			preparationTime: 0,
			reportingTime: 0
		});

		assert.deepStrictEqual(
			summary(events).map(([type]) => type),
			['hearing']
		);
	});

	it('should add 0.75 day of costs after the event for each costs application', async () => {
		const oneApplication = await generateAppealEventCalendarEvents(
			service(),
			{ ...appealCase, appellantCostsAppliedFor: true },
			appealEvent,
			estimate
		);
		assert.deepStrictEqual(summary(oneApplication).slice(3), [
			['costs', '2026-01-16T09:00:00.000', '2026-01-16T15:00:00.000']
		]);

		const twoApplications = await generateAppealEventCalendarEvents(
			service(),
			{ ...appealCase, appellantCostsAppliedFor: true, lpaCostsAppliedFor: true },
			appealEvent,
			estimate
		);
		assert.deepStrictEqual(summary(twoApplications).slice(3), [
			['costs', '2026-01-16T09:00:00.000', '2026-01-16T17:00:00.000'],
			['costs', '2026-01-19T09:00:00.000', '2026-01-19T13:00:00.000']
		]);
	});

	it('should add 0.75 day of costs for an inquiry', async () => {
		const events = await generateAppealEventCalendarEvents(
			service(),
			{ ...appealCase, caseProcedure: 'inquiry', lpaCostsAppliedFor: true },
			{ ...appealEvent, eventType: 'inquiry' },
			estimate
		);
		assert.deepStrictEqual(summary(events).slice(3), [['costs', '2026-01-16T09:00:00.000', '2026-01-16T15:00:00.000']]);
	});

	it('should add 1 day of costs for each costs application for enforcement hearings and inquiries', async () => {
		for (const caseType of ['C', 'F', 'X']) {
			const oneApplication = await generateAppealEventCalendarEvents(
				service(),
				{ ...appealCase, caseType, caseProcedure: 'inquiry', appellantCostsAppliedFor: true },
				{ ...appealEvent, eventType: 'inquiry' },
				estimate
			);
			assert.deepStrictEqual(
				summary(oneApplication).slice(3),
				[['costs', '2026-01-16T09:00:00.000', '2026-01-16T17:00:00.000']],
				caseType
			);

			const twoApplications = await generateAppealEventCalendarEvents(
				service(),
				{ ...appealCase, caseType, appellantCostsAppliedFor: true, lpaCostsAppliedFor: true },
				appealEvent,
				estimate
			);
			assert.deepStrictEqual(
				summary(twoApplications).slice(3),
				[
					['costs', '2026-01-16T09:00:00.000', '2026-01-16T17:00:00.000'],
					['costs', '2026-01-19T09:00:00.000', '2026-01-19T17:00:00.000']
				],
				caseType
			);
		}
	});

	it('should add 0.75 day of costs for each planning case type', async () => {
		for (const caseType of ['W', 'Y', 'H', 'D', 'Z', 'ZA', 'ZP', 'Q', 'S', 'V']) {
			const events = await generateAppealEventCalendarEvents(
				service(),
				{ ...appealCase, caseType, appellantCostsAppliedFor: true },
				appealEvent,
				estimate
			);
			assert.deepStrictEqual(
				summary(events).slice(3),
				[['costs', '2026-01-16T09:00:00.000', '2026-01-16T15:00:00.000']],
				caseType
			);
		}
	});

	it('should keep 0.5 day of costs for other oral event case types', async () => {
		const events = await generateAppealEventCalendarEvents(
			service(),
			{ ...appealCase, caseType: 'G', appellantCostsAppliedFor: true },
			appealEvent,
			estimate
		);
		assert.deepStrictEqual(summary(events).slice(3), [['costs', '2026-01-16T09:00:00.000', '2026-01-16T13:00:00.000']]);
	});

	it('should not add costs when there are no costs applications', async () => {
		const events = await generateAppealEventCalendarEvents(service(), appealCase, appealEvent, estimate);
		assert.ok(!summary(events).some(([eventType]) => eventType === 'costs'));
	});

	it('should use the timing rule costs time, not 0.75 day, for written representations', async () => {
		const svc = service();
		svc.calendarClient.getAllCalendarEventTimingRules.mock.mockImplementation(async () => [
			{
				caseType: 'W',
				caseProcedure: 'written',
				allocationLevel: 'B',
				CalendarEventTiming: { prepTime: 2, siteVisitTime: 2, reportTime: 8, costsTime: 3 }
			}
		]);
		const events = await generateAppealEventCalendarEvents(
			svc,
			{ ...appealCase, caseProcedure: 'written', appellantCostsAppliedFor: true },
			appealEvent,
			estimate
		);
		assert.deepStrictEqual(summary(events).slice(3), [['costs', '2026-01-16T09:00:00.000', '2026-01-16T12:00:00.000']]);
		assert.strictEqual(svc.calendarClient.getAllCalendarEventTimingRules.mock.callCount(), 1);
	});

	it('should not fetch timing rules when there are no cost applications', async () => {
		const svc = service();
		await generateAppealEventCalendarEvents(svc, appealCase, appealEvent, estimate);

		assert.strictEqual(svc.calendarClient.getAllCalendarEventTimingRules.mock.callCount(), 0);
	});

	it('should use 0.75 day per costs application for oral events if there is no matching timing rule', async () => {
		const oneApplication = await generateAppealEventCalendarEvents(
			service(),
			{ ...appealCase, caseType: 'D', appellantCostsAppliedFor: true },
			appealEvent,
			estimate
		);
		assert.deepStrictEqual(summary(oneApplication).slice(3), [
			['costs', '2026-01-16T09:00:00.000', '2026-01-16T15:00:00.000']
		]);

		const twoApplications = await generateAppealEventCalendarEvents(
			service(),
			{ ...appealCase, caseType: 'D', appellantCostsAppliedFor: true, lpaCostsAppliedFor: true },
			appealEvent,
			estimate
		);
		assert.deepStrictEqual(summary(twoApplications).slice(3), [
			['costs', '2026-01-16T09:00:00.000', '2026-01-16T17:00:00.000'],
			['costs', '2026-01-19T09:00:00.000', '2026-01-19T13:00:00.000']
		]);
	});
});
