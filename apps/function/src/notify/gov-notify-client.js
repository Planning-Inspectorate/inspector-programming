import { NotifyClient } from 'notifications-node-client';

/**
 * @typedef {import('@pins/inspector-programming-lib/emails/types.js').GovNotifyOptions} GovNotifyOptions
 */

export class FunctionGovNotifyClient {
	#reportTemplateId;
	#scheduledEventTemplateId;
	#scheduledEventProgrammeOfficerTemplateId;
	#scheduledEventCaseOfficerTemplateId;

	/**
	 * @param {import('pino').Logger} logger
	 * @param {string} govNotifyApiKey - Gov Notify API key
	 * @param {import('./types.js').TemplateIds} [templateIds]
	 **/
	constructor(logger, govNotifyApiKey, templateIds = {}) {
		this.logger = logger;
		this.notifyClient = new NotifyClient(govNotifyApiKey);
		this.#reportTemplateId = templateIds.weeklyReport;
		this.#scheduledEventTemplateId = templateIds.scheduledEvent;
		this.#scheduledEventProgrammeOfficerTemplateId = templateIds.scheduledEventProgrammeOfficer;
		this.#scheduledEventCaseOfficerTemplateId = templateIds.scheduledEventCaseOfficer;
	}

	/**
	 * @param {string} email - Recipients email address
	 * @param {import('./types.js').WeeklyReportPersonalisation} personalisation
	 * @returns {Promise<void>}
	 */
	async sendWeeklyReportEmail(email, personalisation) {
		const fields = ['weekStart', 'casesCount', 'greeting'];
		await this.sendEmail(this.#reportTemplateId, email, { personalisation }, fields, 'weekly report');
	}

	/**
	 * @param {string} email - Recipients email address
	 * @param {import('./types.js').InspectorEventScheduledPersonalisation} personalisation
	 * @returns {Promise<void>}
	 */
	async sendInspectorEventScheduledEmail(email, personalisation) {
		const fields = ['caseReference', 'cbosLink', 'eventStartDateTime', 'inspectorName'];
		await this.sendEmail(
			this.#scheduledEventTemplateId,
			email,
			{ personalisation },
			fields,
			'inspector event scheduled'
		);
	}

	/**
	 * @param {string} email - Recipients email address
	 * @param {import('./types.js').InspectorEventScheduledProgrammeOfficerPersonalisation} personalisation
	 * @returns {Promise<void>}
	 */
	async sendInspectorEventScheduledToProgrammeOfficerEmail(email, personalisation) {
		const fields = ['caseReference', 'eventStartDateTime', 'inspectorName', 'programmeOfficerName'];
		await this.sendEmail(
			this.#scheduledEventProgrammeOfficerTemplateId,
			email,
			{ personalisation },
			fields,
			'inspector event scheduled to programme officer'
		);
	}

	/**
	 * @param {string} email - Recipients email address
	 * @param {import('./types.js').InspectorEventScheduledCaseOfficerPersonalisation} personalisation
	 * @returns {Promise<void>}
	 */
	async sendInspectorEventScheduledToCaseOfficerEmail(email, personalisation) {
		const fields = ['caseOfficerName', 'caseReference', 'eventStartDateTime', 'inspectorName'];
		await this.sendEmail(
			this.#scheduledEventCaseOfficerTemplateId,
			email,
			{ personalisation },
			fields,
			'inspector event scheduled to case officer'
		);
	}

	/**
	 * @param {string|undefined} templateId - Gov Notify email template id
	 * @param {string} emailAddress - Recipients email address
	 * @param {GovNotifyOptions} options - Options to pass to Gov Notify
	 * @param {string[]} [fields] - required fields
	 * @param {string} [name] - name of the email for logging only
	 **/
	async sendEmail(templateId, emailAddress, options, fields = [], name = templateId) {
		if (!templateId) {
			throw new Error(`no template configured for ${name} email`);
		}
		// Ensure all required fields are present in the personalisation object
		for (const field of fields) {
			if (!options.personalisation[field]) {
				throw new Error(`${field} is required for ${name} email`);
			}
		}
		try {
			this.logger.info(`dispatching email ${name} (${templateId})`);
			await this.notifyClient.sendEmail(templateId, emailAddress, options);
		} catch (e) {
			// log the original error
			const errors = e?.response?.data?.errors;
			this.logger.error({ error: e, templateId, errors }, 'failed to dispatch email');
			throw new Error(`email failed to dispatch: ${e.message}`, { cause: e });
		}
	}
}
