/**
 * Shared constants for the QuWork connection plugin.
 *
 * QuWork ships a DSH distribution of its own, so its model gateway speaks the
 * plain OpenAI dialect. Every endpoint and identifier lives here so the
 * credential layer, the model catalog and the HTTP surface cannot drift apart.
 *
 * @module dsh-connect-quwork/constants
 */

/** Loader entry name; also the id the bundle patch inserts. */
export const PLUGIN_NAME = "dsh-connect-quwork";

/**
 * The provider route this plugin owns.
 *
 * `quwork` matches the id QuWork's own model configuration uses, but that
 * document lives in the QuWork client's cache directory rather than in the DSH
 * settings document, so the two never collide in the host registry.
 */
export const PROVIDER_ID = "quwork";

/** How the provider is shown in the model picker. */
export const PROVIDER_DISPLAY_NAME = "QuWork";

/** Default gateway. Overridable through the cached endpoint config. */
export const DEFAULT_BASE_URL = "https://llm.quwork.cn/v1";

/**
 * The account API, which is a different host from the chat gateway.
 *
 * QuWork's own shell keeps them apart: chat goes to the model gateway
 * (`llm.quwork.cn`, OpenAI dialect), while sign-in, points and the daily reward
 * live on the platform API (`llm.rrzu.com`). The client stores that host in
 * `quwork-api-endpoint-config-cache.json`; this is the production default used
 * when the cache is missing.
 */
export const ACCOUNT_BASE_URL = "https://llm.rrzu.com";

/** Daily check-in: read first, then claim only when the status allows it. */
export const DAILY_REWARD_STATUS_PATH = "/api/user/daily-reward/status";
export const DAILY_REWARD_CLAIM_PATH = "/api/user/daily-reward/claim";

/** Route serving the read-only status document to the plugin card. */
export const STATUS_PATH = `/plugins/${PLUGIN_NAME}/status`;

/** Route the card posts to when it wants something done rather than read. */
export const ACTION_PATH = `/plugins/${PLUGIN_NAME}/action`;

/** How often the model directory may be re-read. */
export const CATALOG_TTL_MS = 5 * 60 * 1000;

/** How often the balance may be re-read. */
export const BALANCE_TTL_MS = 60 * 1000;

/**
 * Models the QuWork client itself offers for chat.
 *
 * The gateway advertises 62 entries, but most are image, video, speech and
 * embedding endpoints that cannot hold a conversation. This is the catalogue
 * from the client's own model configuration, which is the set a QuWork user
 * actually picks from.
 */
export const FALLBACK_MODELS = [
	{
		id: "deepseek-flash",
		name: "DeepSeek-V4.1-Flash",
		contextWindow: 1000000,
		maxTokens: 384000,
		reasoning: true,
		multimodal: true,
		compat: {
			supportsStore: false,
			supportsDeveloperRole: false,
			supportsReasoningEffort: true,
			maxTokensField: "max_tokens",
			requiresReasoningContentOnAssistantMessages: true,
			thinkingFormat: "deepseek",
			supportsStrictMode: true
		}
	},
	{
		id: "deepseek-v4-pro",
		name: "DeepSeek-V4-Pro",
		contextWindow: 1000000,
		maxTokens: 384000,
		reasoning: true,
		multimodal: false,
		compat: {
			supportsStore: false,
			supportsDeveloperRole: false,
			supportsReasoningEffort: true,
			maxTokensField: "max_tokens",
			requiresReasoningContentOnAssistantMessages: true,
			thinkingFormat: "deepseek",
			supportsStrictMode: true
		}
	},
	{ id: "glm-5.4", name: "GLM-5.4", contextWindow: 1000000, maxTokens: 128000, reasoning: true, multimodal: true },
	{ id: "glm-5.3", name: "GLM-5.3", contextWindow: 1000000, maxTokens: 128000, reasoning: true, multimodal: false },
	{ id: "glm-5.3-flash", name: "GLM-5.3 Flash", contextWindow: 1000000, maxTokens: 128000, reasoning: false, multimodal: true },
	{ id: "qwen4-max", name: "Qwen4-Max", contextWindow: 1000000, maxTokens: 128000, reasoning: true, multimodal: false },
	{ id: "qwen3.8-max", name: "Qwen3.8-Max", contextWindow: 1000000, maxTokens: 128000, reasoning: true, multimodal: false },
	{ id: "qwen3.8-flash", name: "Qwen3.8-Flash", contextWindow: 1000000, maxTokens: 128000, reasoning: false, multimodal: true },
	{ id: "qwen3.7-plus", name: "Qwen3.7-Plus", contextWindow: 1000000, maxTokens: 128000, reasoning: false, multimodal: true },
	{ id: "kimi-k2.7-code", name: "Kimi-K2.7-Code", contextWindow: 1000000, maxTokens: 128000, reasoning: false, multimodal: false },
	{ id: "kimi-k2.6", name: "Kimi-K2.6", contextWindow: 1000000, maxTokens: 262144, reasoning: true, multimodal: true },
	{ id: "MiniMax-M4", name: "MiniMax-M4", contextWindow: 1000000, maxTokens: 32768, reasoning: true, multimodal: true },
	{ id: "MiniMax-M2.5", name: "MiniMax-M2.5", contextWindow: 1000000, maxTokens: 32768, reasoning: false, multimodal: false }
];

/** Header the gateway uses to report the quota currency. */
export const HEADER_REQUEST_ID = "x-request-id";

/** Stream idle timeout handed to the host adapter. */
export const STREAM_IDLE_TIMEOUT_MS = 120_000;
