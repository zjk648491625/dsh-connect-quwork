/**
 * Thin HTTP client for the QuWork model gateway.
 *
 * The gateway speaks the OpenAI dialect, so this layer only carries the bearer
 * token, unwraps the error envelope and exposes the two reads the plugin needs:
 * the model directory and the account balance.
 *
 * @module dsh-connect-quwork/api
 */

import { QuWorkCredentialError } from "./credentials.js";
import { DAILY_REWARD_CLAIM_PATH, DAILY_REWARD_STATUS_PATH } from "./constants.js";

/** Raised when the gateway answers but refuses the call. */
export class QuWorkApiError extends Error {
	constructor(message, status, body) {
		super(message);
		this.name = "QuWorkApiError";
		this.status = status;
		this.body = body;
	}
}

/** Headers every gateway call shares. */
function headers(token) {
	return {
		accept: "application/json",
		"content-type": "application/json",
		authorization: `Bearer ${token}`
	};
}

/**
 * One gateway request.
 *
 * `fetch` is injected so the tests can drive it without a network.
 */
async function request(baseUrl, token, path, options = {}) {
	const { method = "GET", body, signal, fetch: fetchImpl = globalThis.fetch } = options;
	const url = `${baseUrl.replace(/\/+$/, "")}${path}`;

	let response;
	try {
		response = await fetchImpl(url, {
			method,
			headers: headers(token),
			body: body === undefined ? undefined : JSON.stringify(body),
			signal
		});
	} catch (error) {
		throw new QuWorkApiError(`请求 QuWork 网关失败：${error.message}`, 0, undefined);
	}

	const text = await response.text();
	let payload;
	try {
		payload = text.length === 0 ? undefined : JSON.parse(text);
	} catch {
		payload = text;
	}

	if (!response.ok) {
		const detail =
			typeof payload === "object" && payload !== null
				? payload.error?.message ?? payload.message ?? JSON.stringify(payload)
				: String(payload ?? response.statusText);
		throw new QuWorkApiError(`QuWork 网关返回 ${response.status}：${detail}`, response.status, payload);
	}

	return payload;
}

/**
 * The chat models the gateway advertises.
 *
 * The raw directory mixes in image, video, speech and embedding endpoints that
 * cannot hold a conversation, so the caller narrows it down before showing it.
 */
export async function fetchModels({ baseUrl, token, fetch }) {
	const payload = await request(baseUrl, token, "/models", { fetch });
	const list = Array.isArray(payload?.data) ? payload.data : [];
	return list.map((entry) => ({
		id: entry.id,
		owner: entry.owned_by,
		endpointTypes: Array.isArray(entry.supported_endpoint_types) ? entry.supported_endpoint_types : []
	}));
}

/**
 * The account balance, read from the gateway's own accounting endpoint.
 *
 * QuWork's client reads points from the login session; the gateway also
 * exposes the same figure, which is what a long-lived session should trust.
 */
export async function fetchBalance({ baseUrl, token, fetch }) {
	try {
		const payload = await request(baseUrl, token, "/dashboard/billing/subscription", { fetch });
		const quota = Number.parseFloat(payload?.hard_limit_usd ?? payload?.system_hard_limit_usd ?? "");
		return { quota: Number.isFinite(quota) ? quota : null, raw: payload };
	} catch (error) {
		if (error instanceof QuWorkApiError && error.status === 401) throw error;
		return { quota: null, raw: undefined };
	}
}

/**
 * The daily check-in status.
 *
 * Lives on the account API, not the chat gateway, and is authorised by the
 * platform session token. Shape: `{ can_claim, points, consecutive_days,
 * next_refresh_at, claimed, wechat_required }` inside the `data` envelope.
 */
export async function fetchDailyReward({ accountBaseUrl, accountToken, fetch }) {
	const payload = await request(accountBaseUrl, accountToken, DAILY_REWARD_STATUS_PATH, { fetch });
	const data = payload?.data ?? {};
	return {
		canClaim: data.can_claim === true,
		claimed: data.claimed === true,
		points: Number.isFinite(Number(data.points)) ? Number(data.points) : null,
		consecutiveDays: Number.isFinite(Number(data.consecutive_days)) ? Number(data.consecutive_days) : null,
		wechatRequired: data.wechat_required === true,
		nextRefreshAt: Number.isFinite(Number(data.next_refresh_at)) ? Number(data.next_refresh_at) * 1000 : undefined
	};
}

/**
 * Claim today's reward.
 *
 * The server answers `success: false` with "当前没有可领取的奖励" when the day
 * is already collected — an ordinary outcome, reported as `alreadyClaimed`
 * rather than an error, so a double click never looks like a failure.
 */
export async function claimDailyReward({ accountBaseUrl, accountToken, fetch }) {
	const payload = await request(accountBaseUrl, accountToken, DAILY_REWARD_CLAIM_PATH, {
		method: "POST",
		body: {},
		fetch
	});
	const data = payload?.data ?? {};
	const claimed = payload?.success === true;
	return {
		ok: true,
		claimed,
		alreadyClaimed: !claimed,
		points: Number.isFinite(Number(data.points)) ? Number(data.points) : null,
		consecutiveDays: Number.isFinite(Number(data.consecutive_days)) ? Number(data.consecutive_days) : null,
		message: typeof payload?.message === "string" && payload.message.length > 0 ? payload.message : undefined
	};
}

/** One non-streaming completion, used by the self-test. */
export async function complete({ baseUrl, token, model, messages, maxTokens = 64, fetch }) {
	const payload = await request(baseUrl, token, "/chat/completions", {
		method: "POST",
		fetch,
		body: { model, messages, max_tokens: maxTokens, stream: false }
	});
	const choice = payload?.choices?.[0];
	return {
		model: payload?.model ?? model,
		content: choice?.message?.content ?? "",
		reasoning: choice?.message?.reasoning_content ?? "",
		finishReason: choice?.finish_reason,
		usage: payload?.usage
	};
}

export { QuWorkCredentialError };
