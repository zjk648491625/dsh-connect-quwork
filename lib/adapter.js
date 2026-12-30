/**
 * The DSH adapter that serves the QuWork models.
 *
 * QuWork's gateway speaks plain OpenAI, so this adapter is much thinner than a
 * plan-proxy connector: a pi-ai provider over `openai-completions`, wrapped in
 * the host's adapter so the model list is rebuilt on demand rather than
 * snapshotted.
 *
 * The only compatibility work is per-model, and it comes from the QuWork
 * client's own configuration: the DeepSeek routes reject a `developer` role and
 * require `reasoning_content` on replayed tool-call turns. Those switches are
 * declared on the model descriptor and pi-ai honours them natively.
 *
 * @module dsh-connect-quwork/adapter
 */

import { randomBytes } from "node:crypto";
import { createProvider } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { LlmAdapter, resolveImageAttachmentAccess, resolveRetryPolicy } from "@deepseek-ai/dsh-llm";
import { PiAiAdapter } from "@deepseek-ai/dsh-llm-pi-ai";
import {
	DEFAULT_BASE_URL,
	PROVIDER_DISPLAY_NAME,
	PROVIDER_ID,
	STREAM_IDLE_TIMEOUT_MS
} from "./constants.js";

/** The account is billed in points, so the host must not price it per token. */
const NO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/**
 * An inert pi-ai credential plane.
 *
 * The route authenticates through the plugin's own token resolver, which reads
 * the signed-in account out of the QuWork client per request. pi-ai must never
 * manufacture a credential of its own for this route, or a stale store would
 * shadow the real token.
 */
const INERT_AUTH = {
	credentials: {
		async read() {},
		async list() {
			return [];
		},
		async modify() {
			throw new Error("dsh-connect-quwork: this route has no pi-ai credential lifecycle");
		},
		async delete() {}
	},
	authContext: {
		async env() {},
		async fileExists() {
			return false;
		}
	}
};

/**
 * Build a W3C trace context header value.
 *
 * The gateway logs one trace per request; a fresh header per call is what lets
 * a server-side trace be tied to a turn.
 *
 * @returns {string}
 */
export function newTraceparent() {
	const trace = randomBytes(16).toString("hex");
	const span = randomBytes(8).toString("hex");
	return `00-${trace}-${span}-01`;
}

/**
 * Convert one catalogue entry into a pi-ai model.
 *
 * @param {object} model catalogue row
 * @param {string} [baseUrl] gateway base URL
 */
export function toPiModel(model, baseUrl = DEFAULT_BASE_URL) {
	const descriptor = {
		id: model.id,
		name: model.name,
		api: "openai-completions",
		provider: PROVIDER_ID,
		baseUrl,
		reasoning: model.reasoning,
		input: model.multimodal ? ["text", "image"] : ["text"],
		cost: { ...NO_COST },
		contextWindow: model.contextWindow,
		maxTokens: model.maxTokens
	};

	// The client ships the exact switches the gateway expects. Passing them
	// through is what keeps the DeepSeek routes from answering with a bare 500
	// on a replayed tool-call turn, and keeps the `developer` role out of the
	// request. Models without a compat block (GLM, Qwen, Kimi) get pi-ai's
	// automatic detection, which is correct for them.
	if (model.compat !== undefined) descriptor.compat = { ...model.compat };

	return descriptor;
}

/**
 * An adapter that adds a per-request trace header to every call.
 *
 * The trace has to be fresh for every request, so it cannot live on the model
 * descriptor; it is injected here, right where the request options are known.
 */
class TracedAdapter extends LlmAdapter {
	#inner;

	constructor(inner) {
		super();
		this.#inner = inner;
	}

	providerInfo(provider) {
		return this.#inner.providerInfo(provider);
	}

	providerRetryPolicy(provider) {
		return this.#inner.providerRetryPolicy(provider);
	}

	listModels(provider) {
		return this.#inner.listModels(provider);
	}

	resolveModel(provider, model, signal) {
		return this.#inner.resolveModel(provider, model, signal);
	}

	async prepareCall(provider, model, signal) {
		const prepared = await this.#inner.prepareCall(provider, model, signal);
		return {
			...prepared,
			stream: (options) => prepared.stream(this.#traced(options))
		};
	}

	stream(options) {
		return this.#inner.stream(this.#traced(options));
	}

	#traced(options) {
		return {
			...options,
			headers: {
				...options?.headers,
				traceparent: newTraceparent()
			}
		};
	}
}

/**
 * Build the adapter that serves QuWork's models.
 *
 * @param {{
 *   catalog: { current: () => any[] },
 *   resolveAccessToken: () => Promise<string | undefined>,
 *   resolveBaseUrl: () => Promise<string> | string,
 *   resolveAttachments?: () => any,
 *   resolveImageAccess?: (attachments: any, ref: any) => any,
 *   visibleModels?: (model: any) => boolean
 * }} options
 * @returns {{ adapter: LlmAdapter, invalidate: () => void }}
 */
export function createQuWorkAdapter(options) {
	let cachedBaseUrl = DEFAULT_BASE_URL;

	/** Keep the last resolved base URL so `buildModels` can stay synchronous. */
	const primeBaseUrl = async () => {
		try {
			const url = await options.resolveBaseUrl();
			if (typeof url === "string" && url.startsWith("http")) cachedBaseUrl = url;
		} catch {
			// Keep the previous value: a credential failure must not change the
			// route the picker points at.
		}
	};

	const buildModels = () => {
		const rows = options.catalog.current();
		// The model picker is fed from here, so the user's hidden list has to be
		// applied at this point: filtering only the plugin card would leave the
		// checkbox with nothing to show for itself.
		const visible = options.visibleModels === undefined ? rows : rows.filter((model) => options.visibleModels(model));
		return visible.map((model) => toPiModel(model, cachedBaseUrl));
	};

	const provider = {
		...createProvider({
			id: PROVIDER_ID,
			name: PROVIDER_DISPLAY_NAME,
			baseUrl: DEFAULT_BASE_URL,
			auth: {
				apiKey: {
					name: "QuWork gateway token",
					async resolve() {
						const apiKey = await options.resolveAccessToken();
						return apiKey === undefined || apiKey.length === 0
							? undefined
							: { auth: { apiKey }, source: "QuWork" };
					}
				}
			},
			models: buildModels(),
			api: openAICompletionsApi()
		}),
		getModels: () => buildModels()
	};

	const buildProfiles = () => {
		/**
		 * The host learns a model's output reservation from this map: it is what
		 * compaction subtracts from the context window, and what a routed request
		 * defaults to. An empty map leaves both at zero, so publish the catalogue's
		 * own `maxTokens` per model.
		 */
		const configuredMaxTokens = () => new Map(options.catalog.current().map((model) => [model.id, model.maxTokens]));

		const route = {
			provider: PROVIDER_ID,
			displayName: PROVIDER_DISPLAY_NAME,
			streamIdleTimeoutMs: STREAM_IDLE_TIMEOUT_MS,
			retryPolicy: resolveRetryPolicy(undefined, "dsh-connect-quwork retryPolicy"),
			configuredMaxTokens: configuredMaxTokens(),
			modelErrors: new Map(),
			piProvider: provider
		};
		return new Map([[PROVIDER_ID, route]]);
	};

	let profiles = buildProfiles();
	const inner = new PiAiAdapter({
		profiles: () => profiles,
		resolveApiKey: async () => options.resolveAccessToken(),
		auth: INERT_AUTH,
		resolveAttachments: options.resolveAttachments,
		resolveImageAccess: options.resolveImageAccess
	});

	return {
		adapter: new TracedAdapter(inner),
		primeBaseUrl,
		invalidate: () => {
			profiles = buildProfiles();
		}
	};
}
