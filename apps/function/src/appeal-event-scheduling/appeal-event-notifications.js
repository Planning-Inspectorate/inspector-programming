import { formatDateForDisplay } from '@pins/inspector-programming-lib/util/date.js';

/**
 * The app-only Entra client does not use a user session
 *
 * @type {Parameters<import('@pins/inspector-programming-lib/graph/types.js').InitEntraClient>[0]}
 */
const NO_SESSION = {};

/**
 * Email the inspector, their assigned programme officer and the case officer that the case has been scheduled.
 * Each email is sent independently; failures are logged, not thrown, as the calendar events have already been created.
 *
 * @param {import('../service.js').FunctionService} service
 * @param {import('./types.js').ScheduledAppealEvent} scheduledAppealEvent
 * @param {import('./types.js').Log} log
 * @returns {Promise<void>}
 */
export async function notifyOfScheduledAppealEvent(service, scheduledAppealEvent, log) {
	if (!service.govNotifyClient) {
		log('Gov Notify client not configured, skipping scheduled event emails');
		return;
	}
	const { inspectorId, caseOfficerId, caseReference, eventStartDateTime, includesEarlyPreparation } =
		scheduledAppealEvent;

	/** @type {import('./types.js').ScheduledAppealEventNotification} */
	const notificationParams = {
		inspector: await getInspector(service, inspectorId),
		caseOfficerId,
		caseReference,
		eventStartDateTime: formatDateForDisplay(eventStartDateTime),
		includesEarlyPreparation
	};

	await Promise.all([
		notifyInspector(service, notificationParams, log),
		notifyProgrammeOfficer(service, notificationParams, log),
		notifyCaseOfficer(service, notificationParams, log)
	]);
	log(`Scheduled event notifications processed for case ${notificationParams.caseReference}`);
}

/**
 * @param {import('../service.js').FunctionService} service
 * @param {import('./types.js').ScheduledAppealEventNotification} notificationParams
 * @param {import('./types.js').Log} log
 * @returns {Promise<void>}
 */
async function notifyInspector(
	service,
	{ inspector, caseReference, eventStartDateTime, includesEarlyPreparation },
	log
) {
	try {
		if (!(inspector.email && inspector.name)) {
			throw new Error('Could not retrieve inspector email and name');
		}

		const personalisation = {
			caseReference,
			cbosLink: service.cbosLink ?? '',
			earlyPreparation: includesEarlyPreparation ? 'yes' : 'no',
			eventStartDateTime,
			inspectorName: inspector.name
		};

		await getNotifyClient(service).sendInspectorEventScheduledEmail(inspector.email, personalisation);

		log(`Scheduled event email sent to inspector for case ${caseReference}`);
	} catch (error) {
		service.logger.warn(
			{ err: error, inspectorId: inspector.inspectorId, caseReference },
			'Failed to send scheduled event email to inspector'
		);
	}
}

/**
 * The programme officer is assigned to the inspector in Programme Appeals (Assignments), so is read from our database.
 *
 * @param {import('../service.js').FunctionService} service
 * @param {import('./types.js').ScheduledAppealEventNotification} notification
 * @param {import('./types.js').Log} log
 * @returns {Promise<void>}
 */
async function notifyProgrammeOfficer(service, { inspector, caseReference, eventStartDateTime }, log) {
	const { programmeOfficerId } = inspector;
	if (!programmeOfficerId) {
		log(
			`No programme officer assigned to inspector ${inspector.inspectorId}, skipping scheduled event email to programme officer`
		);
		return;
	}
	try {
		const programmeOfficer = await getEntraUser(service, programmeOfficerId);
		if (!(programmeOfficer?.email && programmeOfficer.name)) {
			log(`Programme officer ${programmeOfficerId} not found, skipping scheduled event email to programme officer`);
			return;
		}
		const personalisation = {
			caseReference,
			eventStartDateTime,
			inspectorName: inspector.name ?? '',
			programmeOfficerName: programmeOfficer.name
		};

		await getNotifyClient(service).sendInspectorEventScheduledToProgrammeOfficerEmail(
			programmeOfficer.email,
			personalisation
		);

		log(`Scheduled event email sent to programme officer for case ${caseReference}`);
	} catch (error) {
		service.logger.warn(
			{ err: error, inspectorId: inspector.inspectorId, programmeOfficerId, caseReference },
			'Failed to send scheduled event email to programme officer'
		);
	}
}

/**
 * @param {import('../service.js').FunctionService} service
 * @param {import('./types.js').ScheduledAppealEventNotification} notification
 * @param {import('./types.js').Log} log
 * @returns {Promise<void>}
 */
async function notifyCaseOfficer(service, { inspector, caseOfficerId, caseReference, eventStartDateTime }, log) {
	if (!caseOfficerId) {
		log(`No case officer assigned to case ${caseReference}, skipping scheduled event email to case officer`);
		return;
	}
	try {
		const caseOfficer = await getEntraUser(service, caseOfficerId);
		if (!(caseOfficer?.email && caseOfficer.name)) {
			log(`Case officer ${caseOfficerId} not found, skipping scheduled event email to case officer`);
			return;
		}
		if (!inspector.name) {
			throw new Error('Could not retrieve inspector name');
		}

		const personalisation = {
			caseOfficerName: caseOfficer.name,
			caseReference,
			eventStartDateTime,
			inspectorName: inspector.name
		};

		await getNotifyClient(service).sendInspectorEventScheduledToCaseOfficerEmail(caseOfficer.email, personalisation);

		log(`Scheduled event email sent to case officer for case ${caseReference}`);
	} catch (error) {
		service.logger.warn(
			{ err: error, inspectorId: inspector.inspectorId, caseOfficerId, caseReference },
			'Failed to send scheduled event email to case officer'
		);
	}
}

/**
 * Get the inspector's details, including their assigned programme officer, from our database.
 * Any missing email or name falls back to Entra ID, in case the inspector is not in our database (or has no email).
 *
 * @param {import('../service.js').FunctionService} service
 * @param {string} inspectorId - Entra ID
 * @returns {Promise<import('./types.js').Inspector>}
 */
async function getInspector(service, inspectorId) {
	// Read the inspector from our database; if not found, fall back to Entra ID (Microsoft Graph)
	const dbInspector = await tryGetDbInspector(service, inspectorId);

	let email = dbInspector?.email || null;
	let name = formatName(dbInspector);

	if (!(email && name)) {
		const entraUser = await getEntraUser(service, inspectorId).catch((error) => {
			service.logger.warn(
				{ err: error, inspectorId },
				'Failed to read inspector from Entra ID for scheduled event emails'
			);
			return null;
		});

		email = email || entraUser?.email || null;
		name = name || entraUser?.name || null;
	}

	return {
		inspectorId,
		email,
		name,
		programmeOfficerId: dbInspector?.programmerId ?? null
	};
}

/**
 * Read the inspector from our database; failures are logged and treated as not found.
 *
 * @param {import('../service.js').FunctionService} service
 * @param {string} inspectorId - Entra ID
 */
async function tryGetDbInspector(service, inspectorId) {
	try {
		return await service.inspectorClient.getInspectorDetails(inspectorId);
	} catch (error) {
		service.logger.warn(
			{ err: error, inspectorId },
			'Failed to read inspector from database for scheduled event emails'
		);
		return null;
	}
}

/**
 * Get a user's email and name from Entra ID (Microsoft Graph), returning whichever are available.
 *
 * @param {import('../service.js').FunctionService} service
 * @param {string} userId - Entra ID
 * @returns {Promise<import('./types.js').EntraUser|null>}
 */
async function getEntraUser(service, userId) {
	const user = await service.entraClient(NO_SESSION)?.getUserById(userId);
	return user ? { email: user.mail || null, name: user.displayName || null } : null;
}

/**
 * @param {import('../service.js').FunctionService} service
 * @returns {import('../notify/gov-notify-client.js').FunctionGovNotifyClient}
 */
function getNotifyClient(service) {
	if (!service.govNotifyClient) {
		throw new Error('Gov Notify client not configured');
	}
	return service.govNotifyClient;
}

/**
 * @param {{ firstName?: string|null, lastName?: string|null }|null|undefined} person
 * @returns {string|null}
 */
function formatName(person) {
	return [person?.firstName, person?.lastName].filter(Boolean).join(' ') || null;
}
