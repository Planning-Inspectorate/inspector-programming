import { APPEAL_CASE_TYPE } from '@planning-inspectorate/data-model';

/**
 * The set of case types that are considered enforcement cases
 */
export const ENFORCEMENT_CASE_TYPES = Object.freeze([
	APPEAL_CASE_TYPE.C, // Enforcement (Enf.)
	APPEAL_CASE_TYPE.F, // Enforcement listed building (ENF LB)
	APPEAL_CASE_TYPE.X // Lawful development certificate (LDC)
]);
