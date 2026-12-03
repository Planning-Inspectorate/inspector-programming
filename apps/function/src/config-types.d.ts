import type { DatabaseConfig } from '@planning-inspectorate/core/app';
import type { RetryOptions } from '@planning-inspectorate/core/util';
import type { ManageAppealsApiOptions } from '@pins/inspector-programming-lib/data/cbos/types';
import type { TemplateIds } from './notify/types.js';

interface Config {
	cbos: ManageAppealsApiOptions;
	cbosLink?: string;
	database: DatabaseConfig;
	databaseRetry: RetryOptions;
	graph: {
		calendarDisabled: boolean;
		clientId?: string;
		clientSecret?: string;
		tenantId?: string;
		cacheTtl: number;
	};
	NODE_ENV: string;
	logLevel: string;
	notify: {
		apiKey?: string;
		disabled: boolean;
		templateIds: TemplateIds;
	};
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
		emailAddress?: string;
	};
}
