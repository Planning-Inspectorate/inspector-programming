import { newDatabaseClient } from '@pins/inspector-programming-database';
import { CbosApiClient } from '@pins/inspector-programming-lib/data/cbos/cbos-api-client.js';
import { OsApiClient } from '@pins/inspector-programming-lib/os/os-api-client.js';
import { initLogger } from '@planning-inspectorate/core/util';
import { ApplicationInsightsClient } from '@pins/inspector-programming-lib/util/app-insights-client.js';
import { FunctionGovNotifyClient } from './notify/gov-notify-client.js';
import { buildInitAppOnlyEntraClient } from '@pins/inspector-programming-lib/graph/cached-entra-client.js';
import { CalendarClient } from '@pins/inspector-programming-lib/data/database/calendar-client.js';
import { InspectorClient } from '@pins/inspector-programming-lib/data/database/inspector-client.js';
import { MapCache } from '@planning-inspectorate/core/util';
import { ClientSecretCredential } from '@azure/identity';

/**
 * This class encapsulates all the services and clients for the application
 */
export class FunctionService {
	/**
	 * @type {import('./config-types.js').Config}
	 * @private
	 */
	#config;
	/**
	 * @type {import('pino').Logger}
	 */
	logger;
	/**
	 * @type {import('@pins/inspector-programming-database/src/client/client.ts').PrismaClient}
	 */
	dbClient;
	/** @type {import('@pins/inspector-programming-lib/os/os-api-client.js').OsApiClient} */
	osApiClient;
	/** @type {import('@pins/inspector-programming-lib/data/cbos/cbos-api-client.js').CbosApiClient} */
	cbosClient;
	/**
	 * @type {import('@pins/inspector-programming-lib/util/app-insights-client.js').ApplicationInsightsClient|undefined}
	 */
	appInsightsClient;
	/**
	 * Used for the weekly report and scheduled event emails
	 * @type {import('./notify/gov-notify-client.js').FunctionGovNotifyClient|undefined}
	 */
	govNotifyClient;
	/**
	 * App-only Microsoft Graph client initialiser; the session argument is ignored.
	 * Returns null if Graph credentials are not configured.
	 * @type {import('@pins/inspector-programming-lib/graph/types.js').InitEntraClient}
	 */
	entraClient;
	/** @type {import('@pins/inspector-programming-lib/data/database/calendar-client.js').CalendarClient} */
	calendarClient;
	/** @type {import('@pins/inspector-programming-lib/data/database/inspector-client.js').InspectorClient} */
	inspectorClient;

	/**
	 * @param {import('./config-types.js').Config} config
	 */
	constructor(config) {
		this.#config = config;
		const logger = initLogger(config);
		this.logger = logger;
		this.dbClient = newDatabaseClient(config.database.connectionString);
		const osApiClient = new OsApiClient(config.osApi.key);
		this.osApiClient = osApiClient;
		this.cbosClient = new CbosApiClient(config.cbos, osApiClient, logger);

		const { calendarDisabled, clientId, clientSecret, tenantId, cacheTtl } = config.graph;
		const hasGraphCredentials = Boolean(clientId && clientSecret && tenantId);
		const graphCredential =
			!calendarDisabled && hasGraphCredentials ? new ClientSecretCredential(tenantId, clientId, clientSecret) : null;

		// Initialise the Microsoft Graph client if credentials are configured and calendar is not disabled
		this.entraClient = buildInitAppOnlyEntraClient(graphCredential, new MapCache(cacheTtl));
		this.calendarClient = new CalendarClient(this.dbClient);
		this.inspectorClient = new InspectorClient(this.dbClient);

		const { apiKey, disabled, templateIds } = config.notify;

		// Initialise the Gov Notify client if the API key is configured and notifications are not disabled
		if (apiKey && !disabled) {
			this.govNotifyClient = new FunctionGovNotifyClient(logger, apiKey, templateIds);
		}

		// Only initialise the Application Insights client if the workspace ID is configured
		if (this.weeklyReportEnabled) {
			this.appInsightsClient = new ApplicationInsightsClient(config.weeklyReport.appInsightsWorkspaceId, logger);
		}
	}

	get databaseTransactionOptions() {
		return {
			maxWait: this.#config.database.transactionMaxWait
		};
	}

	get databaseRetryOptions() {
		return this.#config.databaseRetry;
	}

	get inspectorServiceBusConfig() {
		return this.#config.serviceBus.inspector;
	}
	get caseHasServiceBusConfig() {
		return this.#config.serviceBus.caseHas;
	}
	get caseS78ServiceBusConfig() {
		return this.#config.serviceBus.caseS78;
	}
	get appealEventServiceBusConfig() {
		return this.#config.serviceBus.appealEvent;
	}
	get appealEventEstimateServiceBusConfig() {
		return this.#config.serviceBus.appealEventEstimate;
	}
	get syncCasesTransactionOptions() {
		return {
			maxWait: this.#config.syncCases.transactionWaitTime,
			timeout: this.#config.syncCases.transactionTimeout
		};
	}

	get weeklyReportEnabled() {
		const { appInsightsWorkspaceId, emailAddress } = this.#config.weeklyReport;
		const { apiKey, templateIds } = this.#config.notify;
		return Boolean(appInsightsWorkspaceId && apiKey && templateIds.weeklyReport && emailAddress);
	}

	get cbosLink() {
		return this.#config.cbosLink;
	}

	get weeklyReportEmail() {
		return this.#config.weeklyReport.emailAddress;
	}
}
