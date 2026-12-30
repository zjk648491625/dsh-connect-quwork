/**
 * dsh-connect-quwork
 *
 * Brings the QuWork models into the harness.
 *
 * The plugin reads the signed-in account out of the local QuWork client and
 * talks to its gateway with that account's own token, so the user never signs
 * in twice, never copies a key, and never has to keep the QuWork client
 * running for the models to work.
 *
 * @module dsh-connect-quwork
 */

import { createQuWorkAdapter } from "./adapter.js";
import { resolveImageAttachmentAccess } from "@deepseek-ai/dsh-llm";
import { claimDailyReward, complete, fetchDailyReward, QuWorkApiError } from "./api.js";
import { ModelCatalog } from "./catalog.js";
import {
	ACTION_PATH,
	BALANCE_TTL_MS,
	CATALOG_TTL_MS,
	PLUGIN_NAME,
	PROVIDER_DISPLAY_NAME,
	PROVIDER_ID,
	STATUS_PATH
} from "./constants.js";
import { loadCredentials, QuWorkCredentialError } from "./credentials.js";
import { quworkHome } from "./paths.js";
import { SettingsStore } from "./settings.js";

export const name = PLUGIN_NAME;

/** The host services this plugin needs before it may mount. */
export const inject = ["llm"];

/** Answer a request with a JSON document. */
function json(res, status, body) {
	res.statusCode = status;
	res.setHeader("content-type", "application/json; charset=utf-8");
	res.setHeader("cache-control", "no-store");
	res.end(JSON.stringify(body));
}

/** Whether a hostname names this machine. */
function isLocalHostname(hostname) {
	const value = hostname.toLowerCase();
	return value === "localhost" || value === "127.0.0.1" || value === "::1" || value === "[::1]";
}

/**
 * Whether the request's Host header names this machine.
 *
 * The routes below are loopback-only: they hand out the account identity and
 * balance, so a page on another machine must not be able to drive them.
 */
function hostIsLocal(req) {
	const host = req.headers.host;
	if (typeof host !== "string" || host.trim().length === 0) return false;
	const hostname = host.startsWith("[") ? host.slice(1, host.indexOf("]")) : host.split(":")[0];
	if (isLocalHostname(hostname)) return true;
	const localAddress = req.socket?.localAddress;
	if (typeof localAddress !== "string") return false;
	return localAddress.replace(/^\[|\]$/g, "") === hostname.replace(/^\[|\]$/g, "");
}

/**
 * Whether a browser-sent Origin may drive the route.
 *
 * An absent Origin passes: that is the shape of a non-browser client.
 */
function originIsLocal(req) {
	const origin = req.headers.origin;
	if (typeof origin !== "string" || origin.trim().length === 0) return true;
	try {
		return isLocalHostname(new URL(origin).hostname);
	} catch {
		return false;
	}
}

/** Whether the request may drive the plugin's routes at all. */
function requireLocal(req, res) {
	if (!hostIsLocal(req)) {
		json(res, 403, { error: "host-not-trusted" });
		return false;
	}
	if (!originIsLocal(req)) {
		json(res, 403, { error: "origin-not-trusted" });
		return false;
	}
	return true;
}

/** Parse a request url into query parameters (never throws on a bad url). */
function queryOf(url) {
	try {
		return new URL(url ?? "", "http://127.0.0.1").searchParams;
	} catch {
		return new URLSearchParams();
	}
}

/** Read the action out of a request url. */
function actionOf(url) {
	return queryOf(url).get("action") ?? "";
}

/** Read a JSON body, tolerating an absent or malformed one. */
async function readBody(req) {
	const chunks = [];
	for await (const chunk of req) chunks.push(chunk);
	if (chunks.length === 0) return {};
	try {
		const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
		return parsed && typeof parsed === "object" ? parsed : {};
	} catch {
		return {};
	}
}

/** Milliseconds since an epoch, formatted for the UI. */
function isoOrUndefined(value) {
	return typeof value === "number" && Number.isFinite(value) ? new Date(value).toISOString() : undefined;
}

/**
 * Mount the plugin.
 *
 * @param {import("@deepseek-ai/cordis").Context} ctx
 */
export function apply(ctx) {
	const settings = new SettingsStore();
	void settings.load();

	const catalog = new ModelCatalog({ credentials: loadCredentials });

	const { adapter, invalidate, primeBaseUrl } = createQuWorkAdapter({
		catalog,
		resolveBaseUrl: async () => (await loadCredentials()).baseUrl,
		resolveAccessToken: async () => (await loadCredentials()).token,
		// Lazy per-request reads: the host's attachment service and read-only image
		// path mapping are looked up when a request is made, never cached at load.
		resolveAttachments: () => ctx.get("attachments"),
		resolveImageAccess: (attachments, ref) => resolveImageAttachmentAccess(
			attachments,
			(hostPath) => ctx.get("fs")?.processPathFromHostPath(hostPath),
			ref
		),
		// The same filter the card uses, so a model hidden in the settings page
		// disappears from the model picker too. `enabled: false` retires the
		// whole route: an empty model list is how a provider says "not offered".
		visibleModels: (model) => {
			if (settings.get("enabled") === false) return false;
			if (!model.accessible) return false;
			const hidden = settings.get("hiddenModelIds") ?? [];
			return !hidden.includes(model.id);
		}
	});

	const settingsNs = ctx.fiber.entry?.options?.id ?? PLUGIN_NAME;

	// Read the directory once at mount so the model picker is filled without
	// waiting for the first tick.
	void primeBaseUrl()
		.then(() => catalog.refresh())
		.then(() => {
			// The promise settles after this setup body finishes, so the helper
			// below is initialised by then.
			announceModelCatalog();
		})
		.catch(() => {
			// A cold start without a QuWork client is not an error worth
			// shouting about: the status document reports it.
		});

	const releaseAdapter = ctx.llm.registerAdapter([PROVIDER_ID], adapter);

	/**
	 * Rebuild the route and announce it to the host.
	 *
	 * `invalidate()` alone only swaps the plugin's own profiles: the client
	 * caches the model catalog per connection and refreshes it on
	 * `llm/adapters-updated` (see `dsh-client-ui-model-selection`), an event the
	 * host publishes from the llm service whenever a route set is committed.
	 * Replacing the route set with itself is the documented no-op way to
	 * republish it, so a model hidden in the settings page — or a catalog
	 * refresh that discovered new models — reaches the picker immediately
	 * instead of after a reconnect.
	 */
	const announceModelCatalog = () => {
		invalidate();
		try {
			releaseAdapter.replace([PROVIDER_ID]);
		} catch (error) {
			ctx.logger.warn(
				`dsh-connect-quwork: 模型目录变更已生效，但通知宿主失败：${error instanceof Error ? error.message : String(error)}`
			);
		}
	};

	const releaseDirectory = ctx.llm.registerConfigurableProviders([
		{
			provider: PROVIDER_ID,
			displayName: PROVIDER_DISPLAY_NAME,
			settingsNs,
			settingsPath: [],
			declared: false
		}
	]);

	ctx.llm.registerModelDiscovery(settingsNs, async (_request, _signal) => {
		if (!catalog.live) await catalog.refresh();
		return catalog
			.current()
			.filter((model) => model.accessible)
			.map((model) => ({
				id: model.id,
				name: model.name,
				contextWindow: model.contextWindow,
				maxTokens: model.maxTokens,
				inputModalities: model.multimodal ? ["text", "image"] : ["text"]
			}));
	});

	try {
		ctx.effect(() => () => {
			releaseAdapter?.();
			releaseDirectory?.();
		});
	} catch {
		releaseAdapter?.();
		releaseDirectory?.();
	}

	/** The credential read, reported rather than thrown. */
	const credentialsOrError = async () => {
		try {
			return { credentials: await loadCredentials() };
		} catch (error) {
			return { error: error instanceof QuWorkCredentialError ? error.message : String(error) };
		}
	};

	/**
	 * The read-only status document the card and the settings page render.
	 *
	 * The model list here is deliberately NOT filtered by `hiddenModelIds`: the
	 * settings page needs every row so a hidden model can be turned back on.
	 * The picker's filter lives in the adapter's `visibleModels`.
	 */
	const status = async () => {
		const loaded = await credentialsOrError();
		const models = catalog.current().filter((model) => model.accessible !== false);

		if (loaded.error !== undefined) {
			return {
				ok: false,
				plugin: PLUGIN_NAME,
				provider: PROVIDER_ID,
				displayName: PROVIDER_DISPLAY_NAME,
				loggedIn: false,
				error: loaded.error,
				models: [],
				catalogLive: false,
				settings: settings.all()
			};
		}

		const { credentials } = loaded;
		const signin = await readSignin(credentials);
		return {
			ok: true,
			plugin: PLUGIN_NAME,
			provider: PROVIDER_ID,
			displayName: PROVIDER_DISPLAY_NAME,
			loggedIn: true,
			account: {
				nickname: credentials.account.displayName,
				username: credentials.account.username,
				userId: credentials.account.id,
				affCode: credentials.account.affCode,
				wechatBound: credentials.account.wechatBound
			},
			tokenExpiresAt: credentials.account.expiresAt,
			tokenExpires: isoOrUndefined(credentials.account.expiresAt),
			baseUrl: credentials.baseUrl,
			balance: {
				points: credentials.points,
				quota: credentials.account.quota,
				requestCount: credentials.account.requestCount
			},
			signin,
			models: models.map((model) => ({
				id: model.id,
				name: model.name,
				contextWindow: model.contextWindow,
				maxTokens: model.maxTokens,
				reasoning: model.reasoning,
				multimodal: model.multimodal
			})),
			catalogLive: catalog.live,
			catalogError: catalog.error,
			settings: settings.all()
		};
	};

	/**
	 * One real round-trip, used by the "connectivity self-test" button.
	 *
	 * `complex` replays an agent-shaped turn (system prompt, a tool definition
	 * and a tool-call history) because that is the shape that used to fail with
	 * a bare 500 on stricter gateways.
	 */
	const selfTest = async ({ complex = false, model: requested } = {}) => {
		const started = Date.now();
		let credentials;
		try {
			credentials = await loadCredentials();
		} catch (error) {
			return {
				ok: false,
				elapsedMs: Date.now() - started,
				error: error instanceof QuWorkCredentialError ? error.message : String(error)
			};
		}

		const rows = catalog.current();
		const probe =
			rows.find((row) => row.id === requested) ??
			rows.find((row) => row.id === "deepseek-flash") ??
			rows[0];
		if (probe === undefined) {
			return { ok: false, elapsedMs: Date.now() - started, error: "模型目录为空，无法自检。" };
		}

		const messages = complex
			? [
					{ role: "system", content: "你是代码助手，请简短回复。" },
					{ role: "user", content: "列出文件，然后只回复两个字：通了" },
					{
						role: "assistant",
						content: "好的",
						tool_calls: [
							{
								id: "call_probe_1",
								type: "function",
								function: { name: "list_files", arguments: JSON.stringify({ path: "." }) }
							}
						]
					},
					{ role: "tool", tool_call_id: "call_probe_1", content: "a.txt" }
				]
			: [{ role: "user", content: "只回复两个字：通了" }];

		try {
			const result = await complete({
				baseUrl: credentials.baseUrl,
				token: credentials.token,
				model: probe.id,
				messages,
				maxTokens: 512
			});
			const reply = result.content.trim();
			return {
				ok: true,
				model: probe.id,
				complex,
				reply: reply.length > 0 ? reply : `(stream ok, reasoning-only model)`,
				elapsedMs: Date.now() - started
			};
		} catch (error) {
			return {
				ok: false,
				model: probe.id,
				complex,
				elapsedMs: Date.now() - started,
				error: error instanceof QuWorkApiError ? error.message : String(error)
			};
		}
	};

	/**
	 * Today's check-in, read from the account API.
	 *
	 * The chat gateway and the account API are different hosts: `llmToken`
	 * authorises the former, the platform `accessToken` the latter. A session
	 * that has no platform token (or a reward route that fails) must not take
	 * the whole status document down — the card simply shows no check-in row.
	 */
	const readSignin = async (credentials) => {
		if (credentials.accountToken === undefined) return undefined;
		try {
			return await fetchDailyReward({
				accountBaseUrl: credentials.accountBaseUrl,
				accountToken: credentials.accountToken
			});
		} catch (error) {
			return {
				error: error instanceof QuWorkApiError ? error.message : String(error)
			};
		}
	};

	/**
	 * Claim the daily reward.
	 *
	 * The status is read first so an already-collected day is reported as an
	 * ordinary outcome instead of a failure, and the claim call itself is
	 * idempotent on the server side ("当前没有可领取的奖励").
	 */
	const claim = async () => {
		const credentials = await loadCredentials();
		if (credentials.accountToken === undefined) {
			return { ok: false, error: "会话里没有平台令牌，请在 QuWork 里重新登录。" };
		}

		const before = await readSignin(credentials);
		if (before?.canClaim === false) {
			return {
				ok: true,
				alreadyClaimed: true,
				points: before.points,
				consecutiveDays: before.consecutiveDays,
				signin: before,
				message: "今日已签到，无需重复领取"
			};
		}

		const result = await claimDailyReward({
			accountBaseUrl: credentials.accountBaseUrl,
			accountToken: credentials.accountToken
		});
		const after = await readSignin(credentials);
		return {
			ok: true,
			alreadyClaimed: result.alreadyClaimed === true,
			points: result.points ?? after?.points,
			reward: result.points ?? undefined,
			consecutiveDays: result.consecutiveDays ?? after?.consecutiveDays,
			signin: after,
			message: result.alreadyClaimed
				? result.message ?? "今日已签到，无需重复领取"
				: `签到成功，获得 ${result.points ?? "—"} 积分`
		};
	};

	/** Re-read the catalogue and the balance. */
	const refreshAll = async () => {
		await catalog.refresh({ force: true });
		announceModelCatalog();
	};

	// The host exposes HTTP routes through the `webServer` service, which has to
	// be injected: reading `ctx.webServer` without the inject throws at mount
	// time ("cannot get property ... without inject").
	ctx.inject(["webServer"], (webCtx) => {
		webCtx.effect(() => {
			const disposeStatus = webCtx.webServer.register({
				kind: "exact",
				path: STATUS_PATH,
				handler: async (req, res) => {
					if (req.method !== "GET") {
						json(res, 405, { error: "method not allowed" });
						return;
					}
					if (!requireLocal(req, res)) return;
					try {
						json(res, 200, await status());
					} catch (error) {
						json(res, 500, { error: error instanceof Error ? error.message : String(error) });
					}
				}
			});
			const disposeAction = webCtx.webServer.register({
				kind: "exact",
				path: ACTION_PATH,
				handler: async (req, res) => {
					if (req.method !== "POST") {
						json(res, 405, { error: "method not allowed" });
						return;
					}
					if (!requireLocal(req, res)) return;
					const action = actionOf(req.url);
		const body = await readBody(req);
		const started = Date.now();

		try {
			switch (action) {
				case "refresh-models": {
					await catalog.refresh({ force: true });
					announceModelCatalog();
					const models = catalog.current();
					json(res, 200, {
						ok: true,
						action,
						message: catalog.live
							? `已刷新模型目录：${models.length} 个可用模型`
							: `网关不可达，沿用本地目录：${models.length} 个模型`,
						models: models.length,
						catalogLive: catalog.live,
						elapsedMs: Date.now() - started
					});
					return;
				}
				case "refresh-all": {
					await refreshAll();
					json(res, 200, {
						ok: true,
						action,
						message: `已刷新：${catalog.current().length} 个模型`,
						elapsedMs: Date.now() - started
					});
					return;
				}
				case "self-test": {
					const result = await selfTest({
						complex: body.complex === true || queryOf(req.url).get("complex") === "1",
						model: typeof body.model === "string" ? body.model : undefined
					});
					json(res, 200, { ...result, action });
					return;
				}
				case "claim-checkin": {
					const result = await claim();
					json(res, result.ok === false ? 500 : 200, {
						...result,
						action,
						elapsedMs: Date.now() - started
					});
					return;
				}
				case "update-settings": {
					const beforeEnabled = settings.get("enabled");
					const beforeHidden = JSON.stringify(settings.get("hiddenModelIds") ?? []);
					const next = await settings.update(body);
					const modelsChanged =
						beforeEnabled !== next.enabled || beforeHidden !== JSON.stringify(next.hiddenModelIds ?? []);
					if (modelsChanged) announceModelCatalog();
					json(res, 200, {
						ok: true,
						action,
						message: "设置已保存",
						settings: next,
						elapsedMs: Date.now() - started
					});
					return;
				}
				case "open-client": {
					// The data directory is reported, not launched: a plugin must not
					// start processes on the user's desktop.
					json(res, 200, {
						ok: true,
						action,
						message: "QuWork 客户端数据目录",
						path: quworkHome(),
						elapsedMs: Date.now() - started
					});
					return;
				}
				default:
					json(res, 400, { ok: false, action, error: `未知操作：${action}` });
			}
		} catch (error) {
			json(res, 500, {
				ok: false,
				action,
				error: error instanceof Error ? error.message : String(error),
				elapsedMs: Date.now() - started
			});
		}
				}
			});
			return () => {
				disposeStatus();
				disposeAction();
			};
		});
	});

	ctx.logger?.info?.(`dsh-connect-quwork: 已注册 provider ${PROVIDER_ID}`);
}

export { BALANCE_TTL_MS, CATALOG_TTL_MS };
