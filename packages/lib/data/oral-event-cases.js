import { APPEAL_CASE_PROCEDURE, APPEAL_CASE_TYPE } from '@planning-inspectorate/data-model';

/**
 * Appeal types in scope for oral-event (hearing/inquiry) capture:
 * Planning (W), Planning listed building (Y) and Advertisement (H).
 * Enforcement appeals are out of scope for now.
 */
export const ORAL_EVENT_CASE_TYPES = Object.freeze([APPEAL_CASE_TYPE.W, APPEAL_CASE_TYPE.Y, APPEAL_CASE_TYPE.H]);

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
