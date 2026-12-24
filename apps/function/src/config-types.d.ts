import type { DatabaseConfig } from '@planning-inspectorate/core/app';
import type { RetryOptions } from '@planning-inspectorate/core/util';
import type { ManageAppealsApiOptions } from '@pins/inspector-programming-lib/data/cbos/types';

interface Config {
	cbos: ManageAppealsApiOptions;
	database: DatabaseConfig;
	databaseRetry: RetryOptions;
	NODE_ENV: string;
	logLevel: string;
	osApi: {
		key: string;
	};
	serviceBus: {
		inspector: {
			topic: string;
			subscription: string;
		};
		caseHas: {
			topic: string;
			subscription: string;
		};
		caseS78: {
			topic: string;
			subscription: string;
		};
		appealEvent: {
			topic: string;
			subscription: string;
		};
		appealEventEstimate: {
			topic: string;
			subscription: string;
		};
	};
	syncCases: {
		transactionWaitTime: number;
		transactionTimeout: number;
	};
	weeklyReport: {
		appInsightsWorkspaceId?: string;
		notifyApiKey?: string;
		notifyTemplateId?: string;
		emailAddress?: string;
	};
	auth: {
		disabled: boolean;
		clientId?: string;
		clientSecret?: string;
		tenantId?: string;
	};
	entra: {
		cacheTtl: number;
		groupIds: {
			inspectors: string;
			teamLeads: string;
			nationalTeam: string;
			inspectorGroups: string;
		};
	};
}
