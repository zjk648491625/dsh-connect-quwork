/**
 * Reads the signed-in QuWork account out of the desktop client's database.
 *
 * The client keeps one row in `auth_session` whose `session_json` column holds
 * the whole session: the gateway token, the account identity and the points
 * entitlement. The token is plain text, so reading it needs neither the OS
 * keychain nor the client running.
 *
 * The database is opened read-only and every statement is defensive: a locked
 * file, a schema change or a missing row all surface as a readable error
 * instead of an exception escaping into the host.
 *
 * @module dsh-connect-quwork/credentials
 */

import { existsSync, readFileSync } from "node:fs";
import { quworkDatabasePath, endpointConfigPath, modelConfigPath } from "./paths.js";
import { ACCOUNT_BASE_URL, DEFAULT_BASE_URL } from "./constants.js";

/** Raised when the local client cannot supply a usable session. */
export class QuWorkCredentialError extends Error {
	constructor(message, options) {
		super(message, options);
		this.name = "QuWorkCredentialError";
	}
}

/**
 * Load the `auth_session` row.
 *
 * `node:sqlite` is imported lazily so a host without the builtin (or a test
 * harness that stubs the module) still loads the plugin.
 */
async function readSessionRow() {
	const file = quworkDatabasePath();
	if (!existsSync(file)) {
		throw new QuWorkCredentialError(`找不到 QuWork 客户端数据库：${file}。请先安装并登录 QuWork。`);
	}

	let DatabaseSync;
	try {
		({ DatabaseSync } = await import("node:sqlite"));
	} catch (error) {
		throw new QuWorkCredentialError("当前 Node 运行时不带 node:sqlite，无法读取 QuWork 登录态。", { cause: error });
	}

	let database;
	try {
		database = new DatabaseSync(file, { readOnly: true });
	} catch (error) {
		throw new QuWorkCredentialError(
			`无法打开 QuWork 数据库（可能被客户端独占）：${file}`,
			{ cause: error }
		);
	}

	try {
		// Only the needed column is selected: the row also carries timestamps
		// outside the safe integer range, which makes `select *` throw.
		const row = database.prepare("select session_json from auth_session order by id limit 1").get();
		if (row === undefined || typeof row.session_json !== "string") {
			throw new QuWorkCredentialError("QuWork 客户端里没有登录会话，请先在 QuWork 里登录。");
		}
		return JSON.parse(row.session_json);
	} catch (error) {
		if (error instanceof QuWorkCredentialError) throw error;
		throw new QuWorkCredentialError(`读取 QuWork 登录态失败：${error.message}`, { cause: error });
	} finally {
		try {
			database.close();
		} catch {
			// A close failure must not mask the real error above.
		}
	}
}

/** Read a JSON cache file the client maintains, or undefined when absent. */
function readJsonCache(file) {
	try {
		if (!existsSync(file)) return undefined;
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return undefined;
	}
}

/**
 * The gateway base URL the client is configured to use.
 *
 * Two caches name a gateway and they do not always agree: the endpoint cache
 * carries the platform's own API host (`llm.rrzu.com`), while the model
 * configuration carries the host the chat models are actually served from
 * (`llm.quwork.cn`). The latter is the authority for this plugin — the former
 * answers a chat completion with "无可用渠道" — so the model configuration wins.
 */
export async function resolveBaseUrl() {
	const provider = readModelConfig();
	const configured = provider?.baseURL;
	if (typeof configured === "string" && configured.startsWith("http")) {
		return configured.endsWith("/v1") ? configured : `${configured.replace(/\/+$/, "")}/v1`;
	}

	const cached = readJsonCache(endpointConfigPath());
	const url = cached?.apiBaseUrl;
	if (typeof url === "string" && url.startsWith("http")) {
		return url.endsWith("/v1") ? url : `${url.replace(/\/+$/, "")}/v1`;
	}
	return DEFAULT_BASE_URL;
}

/**
 * The chat model catalogue the client offers.
 *
 * Returns undefined when the cache is unreadable so the caller can fall back
 * to the built-in catalogue.
 */
export function readModelConfig() {
	const cached = readJsonCache(modelConfigPath());
	const provider = cached?.providers?.find?.((entry) => entry.id === "qurwork");
	if (provider === undefined) return undefined;
	return provider;
}

/**
 * The platform API origin that serves the account routes.
 *
 * The endpoint cache carries it as a bare origin (no `/v1`); the daily reward
 * and profile routes hang directly off it.
 */
export function resolveAccountBaseUrl() {
	const cached = readJsonCache(endpointConfigPath());
	const url = cached?.apiBaseUrl;
	if (typeof url === "string" && url.startsWith("http")) {
		return url.replace(/\/+$/, "").replace(/\/v1$/, "");
	}
	return ACCOUNT_BASE_URL;
}

/**
 * Load the account and token.
 *
 * @returns {Promise<{token: string, accountToken: string|undefined, account: object, baseUrl: string, accountBaseUrl: string, points: number|null}>}
 */
export async function loadCredentials() {
	const session = await readSessionRow();

	const token = session.llmToken;
	if (typeof token !== "string" || token.length === 0) {
		throw new QuWorkCredentialError("QuWork 会话里没有模型网关令牌，请在 QuWork 里重新登录。");
	}

	const user = session.user ?? {};
	const entitlement = user.points_entitlement ?? {};
	const points = Number.parseFloat(entitlement.total_points ?? "");

	return {
		token,
		/**
		 * The platform session token, which authorises the account routes. It is a
		 * different credential from `llmToken`: chat bills against the latter, the
		 * daily check-in and profile against this one.
		 */
		accountToken: typeof session.accessToken === "string" && session.accessToken.length > 0 ? session.accessToken : undefined,
		baseUrl: await resolveBaseUrl(),
		accountBaseUrl: resolveAccountBaseUrl(),
		points: Number.isFinite(points) ? points : null,
		account: {
			id: user.id,
			username: user.username ?? user.display_name,
			displayName: user.display_name ?? user.username,
			affCode: user.aff_code,
			amount: user.amount,
			quota: user.quota,
			requestCount: user.request_count,
			wechatBound: user.wechat_bound === true,
			// Session expiry is stored as an epoch in milliseconds.
			expiresAt: typeof session.expiresAt === "number" ? session.expiresAt : undefined,
			points
		}
	};
}
