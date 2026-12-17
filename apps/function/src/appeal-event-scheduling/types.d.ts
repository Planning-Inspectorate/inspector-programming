export interface Inspector {
	/** Entra ID of the inspector assigned to the case */
	inspectorId: string;
	email: string | null;
	name: string | null;
	/** Entra ID of the programme officer assigned to the inspector */
	programmeOfficerId: string | null;
}

/**
 * Fields common to a scheduled appeal event and its notification
 */
interface AppealEventDetails<TDateTime extends Date | string> {
	/** Entra ID of the assigned case officer */
	caseOfficerId?: string | null;
	caseReference: string;
	eventStartDateTime: TDateTime;
	includesEarlyPreparation?: boolean;
}

export interface ScheduledAppealEvent extends AppealEventDetails<Date> {
	/** Entra ID of the assigned inspector */
	inspectorId: string;
}

/**
 * Everything needed to send the scheduled event emails, with eventStartDateTime formatted for display
 */
export interface ScheduledAppealEventNotification extends AppealEventDetails<string> {
	inspector: Inspector;
}

export interface EntraUser {
	email: string | null;
	name: string | null;
}

export type Log = (...args: unknown[]) => void;
