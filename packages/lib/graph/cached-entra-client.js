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
 * @param {boolean} authEnabled
 * @param {MapCache} cache
 * @param {import('@azure/identity').TokenCredential|null} credential
 * @returns {import('./types.js').InitEntraClient}
 */
export function buildInitAppOnlyEntraClient(authEnabled, cache, credential) {
	if (!authEnabled || !credential) {
		return () => null;
	}
	const client = Client.initWithMiddleware({
		authProvider: {
			async getAccessToken() {
				const accessToken = await credential.getToken(GRAPH_DEFAULT_SCOPE);
				if (!accessToken) {
					throw new Error('Failed to acquire Microsoft Graph access token');
				}
				return accessToken.token;
			}
		}
	});
	const entraClient = new EntraClient(client);
	const cachedEntraClient = new CachedEntraClient(entraClient, cache);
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
