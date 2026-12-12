/**
 * Builds the chat model catalogue the provider exposes.
 *
 * Two sources are merged:
 *
 * - The QuWork client's own model configuration, which carries the friendly
 *   name, context window, token ceiling, multimodal flag and — for the
 *   DeepSeek models — the `compat` switches the gateway needs.
 * - The gateway's `/models` directory, which is the authority on what this
 *   account can actually call right now.
 *
 * The gateway also advertises image, video, speech and embedding endpoints.
 * Those cannot hold a conversation, so they are filtered out: offering them in
 * a chat picker only produces confusing failures.
 *
 * @module dsh-connect-quwork/catalog
 */

import { FALLBACK_MODELS, CATALOG_TTL_MS } from "./constants.js";
import { readModelConfig } from "./credentials.js";
import { fetchModels } from "./api.js";

/**
 * Model families that are not chat models.
 *
 * Matched against the model id; the gateway names image and video endpoints
 * after their family (`gpt-image`, `doubao-seedream`, `wan2.7-image`, …), and
 * the embedding and TTS endpoints after their purpose.
 */
const NON_CHAT_PATTERNS = [
	/image/i,
	/seedream/i,
	/seedance/i,
	/seedream/i,
	/vidu/i,
	/happyhorse/i,
	/video/i,
	/tts/i,
	/voiceclone/i,
	/voicedesign/i,
	/embedding/i
];

/** True when the id names something other than a chat model. */
export function isChatModel(id) {
	return !NON_CHAT_PATTERNS.some((pattern) => pattern.test(id));
}

/**
 * Merge the client's metadata with the gateway's directory.
 *
 * @param {string[]} availableIds ids the gateway currently serves
 * @returns {object[]} catalogue rows, ready for the adapter and the UI
 */
export function mergeCatalog(availableIds) {
	const available = new Set(availableIds);
	const configured = readModelConfig()?.models ?? [];

	const rows = [];
	const seen = new Set();

	const push = (model) => {
		if (seen.has(model.id)) return;
		if (!isChatModel(model.id)) return;
		seen.add(model.id);
		rows.push({
			id: model.id,
			name: model.name ?? model.id,
			contextWindow: model.contextWindow ?? 128_000,
			maxTokens: model.maxTokens ?? 8_192,
			// The client's cache spells these `supportsImage` / `reasoningEfforts`;
			// the adapter and the UI use `multimodal` / `reasoning`.
			reasoning: model.reasoning === true || model.reasoningEfforts !== undefined,
			multimodal: model.multimodal === true || model.supportsImage === true,
			compat: model.compat,
			// `accessible` mirrors the adapter's vocabulary: a model the gateway
			// does not serve cannot be called, but it still appears in the
			// settings list so the user can see what the client offers.
			accessible: available.size === 0 ? true : available.has(model.id)
		});
	};

	for (const model of configured) push(model);
	for (const model of FALLBACK_MODELS) push(model);

	return rows;
}

/**
 * Caches the catalogue so a settings page refresh does not hammer the gateway.
 */
export class ModelCatalog {
	#entries = [];
	#loadedAt = 0;
	#error;
	#live = false;

	constructor(options) {
		this.options = options;
	}

	/** The last built catalogue. */
	current() {
		return this.#entries;
	}

	/** True when the last build reached the gateway. */
	get live() {
		return this.#live;
	}

	/** The last build failure, if any. */
	get error() {
		return this.#error;
	}

	/**
	 * Rebuild the catalogue.
	 *
	 * A gateway failure is not fatal: the client's own configuration is still
	 * a usable directory, so the picker keeps working offline and the failure
	 * is reported alongside it.
	 */
	async refresh({ force = false } = {}) {
		const age = Date.now() - this.#loadedAt;
		if (!force && this.#entries.length > 0 && age < CATALOG_TTL_MS) return this.#entries;

		const { token, baseUrl } = await this.options.credentials();

		let ids = [];
		this.#error = undefined;
		try {
			const models = await fetchModels({ baseUrl, token, fetch: this.options.fetch });
			ids = models.filter((model) => model.endpointTypes.includes("openai")).map((model) => model.id);
			this.#live = true;
		} catch (error) {
			this.#live = false;
			this.#error = error.message;
		}

		this.#entries = mergeCatalog(ids);
		this.#loadedAt = Date.now();
		return this.#entries;
	}

	/** Drop the cache so the next read hits the gateway. */
	invalidate() {
		this.#loadedAt = 0;
	}
}
