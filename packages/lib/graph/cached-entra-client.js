import { Client } from '@microsoft/microsoft-graph-client';
import { EntraClient } from './entra.js';

const CACHE_PREFIX = 'entra-group__';
const GRAPH_DEFAULT_SCOPE = 'https://graph.microsoft.com/.default';

/**
 * @typedef {import('../util/map-cache.js').MapCache} MapCache
 */

/**
 * @param {boolean} authEnabled
 * @param {MapCache} cache
 * @returns {import('./types.js').InitEntraClient}
 */
export function buildInitEntraClient(authEnabled, cache) {
	return (session) => {
		if (!authEnabled) {
			return null;
		}
		const accessToken = session.account?.accessToken;

		const client = Client.initWithMiddleware({
			authProvider: {
				getAccessToken() {
					return accessToken;
				}
			}
		});
		const entraClient = new EntraClient(client);
		return new CachedEntraClient(entraClient, cache);
	};
}

/**
 * Build an Entra client initialiser that authenticates as the application itself (client credentials flow),
 * for use where there is no user session, e.g. in Azure Functions.
 * The session argument passed to the returned initialiser is ignored.
 *
 * @param {import('@azure/identity').TokenCredential|null} credential - if null, the initialiser returns null
 * @param {MapCache} cache
 * @returns {import('./types.js').InitEntraClient}
 */
export function buildInitAppOnlyEntraClient(credential, cache) {
	if (!credential) {
		return () => null;
	}
	const client = Client.initWithMiddleware({
		authProvider: {
			async getAccessToken() {
				// the credential caches and refreshes tokens internally
				const token = await credential.getToken(GRAPH_DEFAULT_SCOPE);
				if (!token) {
					throw new Error('Failed to acquire Microsoft Graph access token');
				}
				return token.token;
			}
		}
	});
	const cachedEntraClient = new CachedEntraClient(new EntraClient(client), cache);
	return () => cachedEntraClient;
}

/**
 * Wraps the EntraClient with a cache
 */
export class CachedEntraClient {
	/** @type {EntraClient} */
	#client;
	/** @type {MapCache} */
	#cache;

	/**
	 *
	 * @param {EntraClient} client
	 * @param {MapCache} cache
	 */
	constructor(client, cache) {
		this.#client = client;
		this.#cache = cache;
	}

	/**
	 * Fetch all group members - direct and indirect - of an Entra group, up to a maximum of 5000
	 *
	 * @param {string} groupId
	 * @returns {Promise<import('./types.js').GroupMember[]>}
	 */
	async listAllGroupMembers(groupId) {
		const key = CACHE_PREFIX + groupId;
		let members = this.#cache.get(key);
		if (members) {
			return members;
		}
		members = await this.#client.listAllGroupMembers(groupId);
		this.#cache.set(key, members);
		return members;
	}

	/**
	 *
	 * @param {string} userId
	 * @param {boolean} [fetchExtension]
	 * @param {Date} [startDate]
	 * @param {Date} [endDate]
	 * @returns {Promise<import('./types').CalendarEvents>}
	 */
	async getUserCalendarEvents(userId, fetchExtension, startDate, endDate) {
		return this.#client.getUserCalendarEvents(userId, fetchExtension, startDate, endDate);
	}

	/**
	 * Fetch all calendar events for an Entra user ID, up to a maximum of 5000
	 *
	 * @param {string} userId
	 * @param {{calendarEventsDayRange: number, calendarEventsFromDateOffset: number, fetchExtension?: boolean}} options
	 * @returns {Promise<import('./types.js').CalendarEvent[]>}
	 */
	async listAllUserCalendarEvents(userId, options) {
		const key = CACHE_PREFIX + userId;
		let members = this.#cache.get(key);
		if (members) {
			return members;
		}
		members = await this.#client.listAllUserCalendarEvents(userId, options);
		this.#cache.set(key, members);
		return members;
	}

	/**
	 *
	 * @param {import('./types').CalendarEventInput[]} events
	 * @param {string} userId
	 */
	async createCalendarEvents(events, userId) {
		await this.#client.createCalendarEvents(events, userId);
	}

	async getMetadata() {
		return this.#client.getMetadata();
	}

	/**
	 * * Fetch a user by their Entra user ID
	 * @param {string} userId
	 * @returns {Promise<import('./types').EntraUser>}
	 */

	async getUserById(userId) {
		return this.#client.getUserById(userId);
	}
}
