export interface TemplateIds {
	weeklyReport?: string;
	scheduledEvent?: string;
	scheduledEventProgrammeOfficer?: string;
	scheduledEventCaseOfficer?: string;
}

export interface WeeklyReportPersonalisation {
	[key: string]: string; // satisfies the GovNotifyOptions personalisation type

	weekStart: string;
	casesCount: string;
	greeting: string;
}

export interface BaseInspectorEventScheduledPersonalisation {
	[key: string]: string; // satisfies the GovNotifyOptions personalisation type

	eventStartDateTime: string;
	caseReference: string;
}

export interface InspectorEventScheduledPersonalisation extends BaseInspectorEventScheduledPersonalisation {
	inspectorName: string;
	cbosLink: string;
	earlyPreparation?: 'yes' | 'no';
}

export interface InspectorEventScheduledProgrammeOfficerPersonalisation extends BaseInspectorEventScheduledPersonalisation {
	programmeOfficerName: string;
	inspectorName?: string;
}

export interface InspectorEventScheduledCaseOfficerPersonalisation extends BaseInspectorEventScheduledPersonalisation {
	caseOfficerName: string;
	inspectorName: string;
}
