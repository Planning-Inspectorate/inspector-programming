export interface BookedEventTimeslot {
	startTime: Date;
	endTime: Date;
}

/**
 * The case fields needed to generate calendar events
 */
export interface CalendarCase {
	caseId?: string | number;
	caseReference: string;

	// used for timing rules
	caseProcedure: string | null;
	caseLevel: string | null;
	caseType: string | null;

	// used for event generation
	lpaName: string | null;
	siteAddressPostcode: string | null;
	siteAddressLine1: string | null;

	// costs
	appellantCostsAppliedFor: boolean | null;
	lpaCostsAppliedFor: boolean | null;
}

/**
 * The appeal event (hearing or inquiry) fields needed to generate calendar events
 */
export interface CalendarAppealEvent {
	eventType: string;
	eventStartDateTime: Date | string;
	eventEndDateTime?: Date | string | null;
	// the oral-event venue address, unset until the venue is confirmed
	addressLine1?: string | null;
	addressLine2?: string | null;
	addressTown?: string | null;
	addressCounty?: string | null;
	addressPostcode?: string | null;
}

/**
 * The appeal event estimate, times are in days (e.g. Prisma Decimals)
 */
export interface CalendarEventEstimate {
	preparationTime: unknown;
	sittingTime: unknown;
	reportingTime: unknown;
}
