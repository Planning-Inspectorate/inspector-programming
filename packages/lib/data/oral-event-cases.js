import { APPEAL_CASE_PROCEDURE, APPEAL_CASE_TYPE } from '@planning-inspectorate/data-model';

/**
 * Appeal types in scope for oral-event (hearing/inquiry) capture: Planning and Advertisement appeals.
 * Enforcement appeals are out of scope for now.
 */
export const ORAL_EVENT_CASE_TYPES = Object.freeze([
	APPEAL_CASE_TYPE.W, // Planning (s78)
	APPEAL_CASE_TYPE.Y, // Planning listed building
	APPEAL_CASE_TYPE.D, // Householder
	APPEAL_CASE_TYPE.Z, // Commercial (CAS)
	APPEAL_CASE_TYPE.ZP, // CAS planning
	APPEAL_CASE_TYPE.Q, // Planning obligation
	APPEAL_CASE_TYPE.S, // Affordable housing obligation
	APPEAL_CASE_TYPE.V, // Call-in application
	APPEAL_CASE_TYPE.H, // Advertisement
	APPEAL_CASE_TYPE.ZA // CAS advertisement
]);

/**
 * Procedures that are oral events
 */
export const ORAL_EVENT_PROCEDURES = Object.freeze([APPEAL_CASE_PROCEDURE.HEARING, APPEAL_CASE_PROCEDURE.INQUIRY]);

/**
 * Is this an oral-event case that should be retained even when an inspector (inspectorId or padsSapId) is already assigned?
 *
 * @param {{caseType?: string|null, caseProcedure?: string|null}} appeal
 * @returns {boolean}
 */
export function isOralEventCase({ caseType, caseProcedure }) {
	return ORAL_EVENT_CASE_TYPES.includes(caseType) && ORAL_EVENT_PROCEDURES.includes(caseProcedure);
}
