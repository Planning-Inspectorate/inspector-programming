import { APPEAL_CASE_PROCEDURE, APPEAL_CASE_TYPE } from '@planning-inspectorate/data-model';

export function shortCaseType(caseType) {
	switch (caseType) {
		case APPEAL_CASE_TYPE.C:
			return 'Enf.';
		case APPEAL_CASE_TYPE.D:
			return 'HAS';
		case APPEAL_CASE_TYPE.F:
			return 'ENF LB';
		case APPEAL_CASE_TYPE.G:
			return 'DN';
		case APPEAL_CASE_TYPE.H:
			return 'Adv';
		case APPEAL_CASE_TYPE.L:
			return 'CIL';
		case APPEAL_CASE_TYPE.Q:
			return 'S106B';
		case APPEAL_CASE_TYPE.S:
			return 'S106BC';
		case APPEAL_CASE_TYPE.V:
			return 'Call-in';
		case APPEAL_CASE_TYPE.W:
			return 'Planning';
		case APPEAL_CASE_TYPE.X:
			return 'LDC';
		case APPEAL_CASE_TYPE.Y:
			return 'LB';
		case APPEAL_CASE_TYPE.Z:
			return 'CAS';
		case APPEAL_CASE_TYPE.ZA:
			return 'CAS Ad';
		case APPEAL_CASE_TYPE.ZP:
			return 'CAS plan';
	}
	return caseType;
}

export function shortProcedure(procedure) {
	switch (procedure?.toLowerCase()) {
		case APPEAL_CASE_PROCEDURE.WRITTEN:
			return 'WR';
		case APPEAL_CASE_PROCEDURE.WRITTEN_PART_1:
			return 'WR (1)';
		case APPEAL_CASE_PROCEDURE.WRITTEN_PART_2:
			return 'WR (2)';
		case APPEAL_CASE_PROCEDURE.HEARING:
			return 'H';
		case APPEAL_CASE_PROCEDURE.INQUIRY:
			return 'LI';
	}
	return procedure;
}
