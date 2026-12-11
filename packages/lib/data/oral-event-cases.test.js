import { describe, test } from 'node:test';
import assert from 'node:assert';
import { isOralEventCase, ORAL_EVENT_CASE_TYPES, ORAL_EVENT_PROCEDURES } from './oral-event-cases.js';

describe('oral-event-cases', () => {
	test('in-scope types and procedures', () => {
		assert.deepStrictEqual([...ORAL_EVENT_CASE_TYPES], ['W', 'Y', 'D', 'Z', 'ZP', 'Q', 'S', 'V', 'H', 'ZA']);
		assert.deepStrictEqual([...ORAL_EVENT_PROCEDURES], ['hearing', 'inquiry']);
	});

	test('isOralEventCase', () => {
		assert.strictEqual(isOralEventCase({ caseType: 'W', caseProcedure: 'hearing' }), true);
		assert.strictEqual(isOralEventCase({ caseType: 'Y', caseProcedure: 'inquiry' }), true);
		assert.strictEqual(isOralEventCase({ caseType: 'H', caseProcedure: 'hearing' }), true);
		assert.strictEqual(isOralEventCase({ caseType: 'W', caseProcedure: 'written' }), false);
		assert.strictEqual(isOralEventCase({ caseType: 'C', caseProcedure: 'hearing' }), false);
		assert.strictEqual(isOralEventCase({ caseType: 'D', caseProcedure: 'inquiry' }), true);
		assert.strictEqual(isOralEventCase({ caseType: 'ZA', caseProcedure: 'hearing' }), true);
		assert.strictEqual(isOralEventCase({ caseType: null, caseProcedure: null }), false);
		assert.strictEqual(isOralEventCase({}), false);
	});
});
