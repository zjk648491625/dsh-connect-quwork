"use strict";
/**
 * The browser half of dsh-connect-quwork.
 *
 * The host loads a client bundle as a classic script and calls
 * `window.__ModuleLoader__.load`, handing the factory a `require` that resolves
 * against the browser's own module table. React therefore comes from the host:
 * this file installs no React of its own, ships no bundler output, and depends
 * on no third-party package — only on the services the host injects.
 *
 * Three surfaces read the same data, through ONE store with ONE ticker:
 *
 *   - the settings page (`settings.section`), a tabbed panel,
 *   - the card on the plugin's own page (`plugins.bundle.config`), a summary,
 *   - the credits pill beside the composer (`conversation.input.right`), which
 *     opens a small card with the account and the balance.
 *
 * @module dsh-connect-quwork/client
 */
;(function bootstrapQuWorkClient() {
	/** The bundle id; also the key the plugin page dispatches to. */
	const BUNDLE_NAME = "dsh-connect-quwork";
	/**
	 * npm package name: the Loader entry id for the browser module and the
	 * value the host matches when it tags or evicts this plugin's styles.
	 * Distinct from BUNDLE_NAME, which backs the route and settings namespace.
	 */
	const PACKAGE_NAME = "@zjk01/dsh-connect-quwork";
	/** The locale namespace this plugin's copy is registered under. */
	const NAMESPACE = "dsh-connect-quwork";
	/** The read-only status document the card reads. */
	const STATUS_PATH = "/plugins/dsh-connect-quwork/status";
	/** The route the card posts to when it wants something done. */
	const ACTION_PATH = "/plugins/dsh-connect-quwork/action";
	/** The provider id the host side registers with `llm.registerAdapter`. */
	const PROVIDER_ID = "quwork";
	/** The settings section id, unique across plugins. */
	const SETTINGS_SECTION_ID = "dsh-connect-quwork";
	/** Fallback polling interval, used until the server says otherwise. */
	const DEFAULT_POLL_INTERVAL_MS = 60_000;
	/** The polling interval is clamped to this band, in milliseconds. */
	const MIN_POLL_INTERVAL_MS = 5_000;
	const MAX_POLL_INTERVAL_MS = 600_000;
	/** Every action the card may ask the host to perform. */
	const ACTIONS = {
		refreshModels: "refresh-models",
		refreshAll: "refresh-all",
		selfTest: "self-test",
		/** Daily check-in lives on the account API, not the chat gateway. */
		claimCheckin: "claim-checkin",
		updateSettings: "update-settings",
		openClient: "open-client"
	};

	/** The style element id this bundle owns. */
	const STYLE_ID = "dsh-connect-quwork/client.css";

	/**
	 * The stylesheet, injected once.
	 *
	 * Inline styles cannot express `:hover`, `:focus-visible` or a transition,
	 * and a settings page that never reacts to the pointer reads as broken. The
	 * rules use the host's own theme tokens so light and dark both work, with a
	 * plain fallback for a host that ships neither.
	 */
	const CARD_CSS = `
.lb-root { box-sizing: border-box; }
.lb-page { display: flex; flex-direction: column; gap: 8px; padding: 2px 0; }
.lb-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.lb-head-text { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.lb-title { font-size: 15px; font-weight: 600; line-height: 1.4; color: var(--dsw-alias-label-primary, CanvasText); }
.lb-sub { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary, #888); }
.lb-head-state { flex: none; }
.lb-tabs { display: flex; gap: 6px; padding: 3px; border-radius: var(--dsw-radius-lg, 12px); background: var(--dsw-alias-bg-layer-1, rgba(127,127,127,.08)); }
.lb-tab { flex: 1; padding: 5px 10px; border: 0; border-radius: calc(var(--dsw-radius-lg, 12px) - 3px); background: transparent; color: var(--dsw-alias-label-tertiary, #888); font-size: 13px; font-weight: 500; line-height: 1.3; cursor: pointer; transition: background-color .12s ease, color .12s ease; }
.lb-tab:hover { color: var(--dsw-alias-label-primary, CanvasText); }
.lb-tab:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #5686fe); outline-offset: 1px; }
.lb-tab[aria-selected="true"] { background: var(--dsw-alias-bg-layer-3, Canvas); color: var(--dsw-alias-label-primary, CanvasText); box-shadow: var(--dsw-elevation-soft, 0 1px 3px rgba(0,0,0,.14)); }
.lb-panel { display: flex; flex-direction: column; gap: 7px; }
.lb-card { display: flex; flex-direction: column; gap: 6px; padding: 9px 12px; border: 1px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l1, rgba(127,127,127,.22))); border-radius: var(--dsw-radius-lg, 12px); background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1, Canvas)); }
.lb-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer; text-align: left; }
.lb-card-head:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #5686fe); outline-offset: 2px; border-radius: 6px; }
.lb-card-title { font-size: 12px; font-weight: 600; line-height: 1.4; color: var(--dsw-alias-label-secondary, #666); }
.lb-fold-icon { flex: none; display: inline-flex; align-items: center; justify-content: center; color: var(--dsw-alias-label-tertiary, #888); transition: transform .16s ease; }
.lb-card-body { display: flex; flex-direction: column; gap: 8px; }
.lb-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; font-size: 12px; line-height: 1.4; }
.lb-row-label { flex: none; color: var(--dsw-alias-label-tertiary, #888); }
.lb-row-value { min-width: 0; color: var(--dsw-alias-label-primary, CanvasText); text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lb-muted { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary, #888); }
.lb-num { font-size: 17px; font-weight: 600; line-height: 1.1; color: var(--dsw-alias-label-primary, CanvasText); font-variant-numeric: tabular-nums; }
.lb-btn-row { display: flex; flex-wrap: wrap; gap: 8px; }
.lb-btn { padding: 5px 12px; border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3)); border-radius: 999px; background: transparent; color: var(--dsw-alias-label-primary, CanvasText); font-size: 12px; font-weight: 500; line-height: 1.5; cursor: pointer; transition: background-color .12s ease, border-color .12s ease; }
.lb-btn:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.1)); }
.lb-btn:active { background: var(--dsw-alias-interactive-bg-active, rgba(127,127,127,.16)); }
.lb-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #5686fe); outline-offset: 1px; }
.lb-btn:disabled { opacity: .55; cursor: default; }
.lb-btn-primary { border-color: var(--dsw-alias-label-primary, CanvasText); background: var(--dsw-alias-label-primary, CanvasText); color: var(--dsw-alias-bg-layer-3, Canvas); }
.lb-btn-primary:hover { background: var(--dsw-alias-label-primary-dimmed, CanvasText); border-color: var(--dsw-alias-label-primary-dimmed, CanvasText); }
.lb-input { box-sizing: border-box; padding: 5px 9px; border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3)); border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-layer-1, Canvas); color: var(--dsw-alias-label-primary, CanvasText); font-size: 12px; line-height: 1.5; }
.lb-input:focus { outline: none; border-color: var(--dsw-alias-brand-primary, #5686fe); box-shadow: 0 0 0 3px rgba(86,134,254,.16); }
.lb-search { flex: 1 1 160px; min-width: 0; }
.lb-check { display: flex; align-items: center; gap: 7px; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-primary, CanvasText); cursor: pointer; }
.lb-check input { flex: none; margin: 0; accent-color: var(--dsw-alias-brand-primary, #5686fe); }
.lb-models { display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none; max-height: clamp(132px, calc(100vh - 520px), 360px); overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--dsw-alias-border-l2, rgba(127,127,127,.3)) transparent; }
.lb-models::-webkit-scrollbar { width: 8px; }
.lb-models::-webkit-scrollbar-thumb { border-radius: 4px; background: var(--dsw-alias-border-l2, rgba(127,127,127,.3)); }
.lb-models::-webkit-scrollbar-track { background: transparent; }
.lb-credits { max-height: clamp(72px, 13vh, 168px); overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--dsw-alias-border-l2, rgba(127,127,127,.3)) transparent; }
.lb-credits::-webkit-scrollbar { width: 8px; }
.lb-credits::-webkit-scrollbar-thumb { border-radius: 4px; background: var(--dsw-alias-border-l2, rgba(127,127,127,.3)); }
.lb-model { display: flex; align-items: flex-start; gap: 9px; padding: 5px 8px; border-radius: var(--dsw-radius-md, 8px); transition: background-color .12s ease; }
.lb-model:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.08)); }
.lb-model[data-off="true"] { opacity: .55; }
.lb-model-main { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.lb-model-name { font-size: 12px; font-weight: 500; line-height: 1.45; color: var(--dsw-alias-label-primary, CanvasText); }
.lb-model-id { margin-left: 6px; font-size: 11px; font-weight: 400; color: var(--dsw-alias-label-tertiary, #888); }
.lb-model-meta { font-size: 11px; line-height: 1.45; color: var(--dsw-alias-label-tertiary, #888); }
.lb-banner { padding: 7px 10px; border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.1)); color: var(--dsw-alias-label-secondary, #666); font-size: 12px; line-height: 1.5; }
.lb-banner-error { background: rgba(214,64,64,.12); color: var(--dsw-alias-state-error-primary, #d64040); }
.lb-draft { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 10px; border-radius: var(--dsw-radius-md, 8px); background: rgba(86,134,254,.1); color: var(--dsw-alias-label-primary, CanvasText); font-size: 12px; line-height: 1.5; }
.lb-error { display: flex; flex-direction: column; gap: 3px; padding: 8px 10px; border-radius: var(--dsw-radius-md, 8px); background: rgba(214,64,64,.1); }
.lb-error-title { font-size: 12px; font-weight: 600; line-height: 1.4; color: var(--dsw-alias-state-error-primary, #d64040); }
.lb-pill { display: inline-flex; align-items: center; gap: 5px; padding: 1px 8px; border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.22)); border-radius: 999px; background: transparent; color: var(--dsw-alias-label-secondary, #666); font-size: 12px; line-height: 1.6; cursor: pointer; transition: background-color .12s ease, border-color .12s ease; }
.lb-pill:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.1)); }
.lb-pill:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #5686fe); outline-offset: 1px; }
.lb-pill-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-success-primary, #2ea44f); }
.lb-pop { position: fixed; z-index: 60; display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.28)); border-radius: var(--dsw-radius-lg, 14px); background: var(--dsw-specific-menu, Canvas); box-shadow: var(--dsw-elevation-prominent, 0 8px 32px rgba(0,0,0,.22)); backdrop-filter: var(--dsw-menu-backdrop-filter, none); font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary, #444); }
.lb-pop-head { display: flex; align-items: center; gap: 8px; }
.lb-pop-title { flex: none; white-space: nowrap; font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary, CanvasText); }
.lb-pop-actions { display: flex; align-items: center; gap: 6px; flex: none; margin-left: auto; }
.lb-mini { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px 3px 6px; border: 1px solid transparent; border-radius: 999px; background: transparent; color: var(--dsw-alias-label-secondary, #666); font-size: 11px; font-weight: 500; line-height: 16px; cursor: pointer; transition: background-color .12s ease, border-color .12s ease, color .12s ease; }
.lb-mini:hover { background: rgba(127,127,127,.10); border-color: var(--dsw-alias-border-l2, rgba(127,127,127,.3)); }
.lb-mini:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #5686fe); outline-offset: 1px; }
.lb-mini:disabled { opacity: .6; cursor: default; }
.lb-mini-brand { background: rgba(86,134,254,.10); color: var(--dsw-alias-brand-primary, #5686fe); }
.lb-mini-brand:hover { background: rgba(86,134,254,.18); border-color: rgba(86,134,254,.34); }
.lb-mini-icon { flex: none; }
.lb-pop-table { display: flex; flex-direction: column; gap: 2px; }
.lb-pop-tr { display: flex; align-items: center; gap: 8px; padding: 4px 0; }
.lb-pop-th { flex: 1 1 0; min-width: 0; font-size: 11px; font-weight: 500; color: var(--dsw-alias-label-tertiary, #888); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lb-pop-td { flex: none; font-size: 12px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-primary, CanvasText); }
.lb-pop-foot { font-size: 11px; line-height: 1.4; color: var(--dsw-alias-label-tertiary, #888); }
.lb-summary { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary, #666); }
.lb-spin { animation: lb-spin .9s linear infinite; }
@keyframes lb-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .lb-spin { animation: none; opacity: .55; } }
`;

	/** Install the stylesheet, replacing an earlier copy after a hot reload. */
	function installStyles() {
		try {
			const existing = document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`);
			if (existing !== null && existing !== undefined) {
				existing.textContent = CARD_CSS;
				return;
			}
			const style = document.createElement("style");
			style.dataset.plugin = PACKAGE_NAME;
			style.dataset.pluginCss = STYLE_ID;
			style.textContent = CARD_CSS;
			document.head.appendChild(style);
		} catch {
			// A host without a DOM still renders; it just loses the polish.
		}
	}

	installStyles();

	/**
	 * The bundle's factory.
	 *
	 * @param {(id: string) => any} require the host's module table
	 */
	function factory(require) {
		const React = require("react");
		const h = React.createElement;

		/** react-dom is optional: without it the card renders inline instead. */
		let ReactDOM;
		try {
			ReactDOM = require("react-dom");
		} catch {
			ReactDOM = undefined;
		}

		/** A clock time, for "last refreshed". */
		function clock(value) {
			if (typeof value !== "number" || !Number.isFinite(value)) return "—";
			const date = new Date(value);
			return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
		}

		/** A points figure, to two decimals. */
		function points(value) {
			if (typeof value !== "number" || !Number.isFinite(value)) return "—";
			return value.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
		}

		/** A token count, shortened. */
		function tokens(value) {
			if (typeof value !== "number" || !Number.isFinite(value)) return "—";
			if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1)}M`;
			if (value >= 1_000) return `${Math.round(value / 1_000)}K`;
			return String(value);
		}

		/** A timestamp, as a date. */
		function dateTime(value) {
			if (value === undefined || value === null) return "—";
			const date = typeof value === "number" ? new Date(value) : new Date(String(value));
			if (Number.isNaN(date.getTime())) return "—";
			return date.toLocaleString("zh-CN", { hour12: false });
		}

		/** The translator used when the host supplies none. */
		function fallbackTranslator(key, params) {
			const table = zh;
			const template = table[key] ?? key;
			if (params === undefined) return template;
			return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
		}

		// ---------------------------------------------------------------- copy

		/** Chinese copy. */
		const zh = {
			title: "QuWork",
			navPanel: "QuWork",
			loading: "读取中…",
			unavailable: "不可用",
			loggedIn: "已登录",
			loggedOut: "未登录",
			sectionOverviewTitle: "总览",
			sectionAccountTitle: "账号",
			sectionModelsTitle: "模型",
			sectionSettingsTitle: "设置",
			sectionActionsTitle: "操作",
			accountNickname: "昵称",
			accountUsername: "账号",
			accountUserId: "用户 ID",
			accountAffCode: "邀请码",
			accountWechat: "微信绑定",
			accountExpires: "登录有效期",
			balance: "{total} 积分",
			balanceTitle: "积分",
			balanceQuota: "额度",
			balanceRequests: "请求次数",
			signinTitle: "每日签到",
			signinClaimed: "今日已签到",
			signinClaimable: "今日可签到",
			signinDays: "连续 {days} 天",
			signinReward: "每次 {points} 积分",
			signinUnknown: "签到状态不可用",
			actionClaimCheckin: "立即签到",
			modelsTitle: "模型目录",
			modelsCount: "{count} 个模型",
			modelsVisibleCount: "已启用 {enabled} / {total}",
			modelsHint: "取消勾选即从模型选择器隐藏。",
			modelsEmpty: "模型目录为空。",
			modelSearchPlaceholder: "搜索模型名或 ID",
			modelOnlyEnabled: "只看已启用",
			modelToggleAll: "全部启用",
			modelToggleNone: "全部停用",
			modelContext: "上下文 {tokens}",
			modelMaxTokens: "上限 {tokens}",
			modelReasoning: "推理",
			modelMultimodal: "识图",
			modelBusy: "维护中",
			modelDraftHint: "有未保存的修改",
			modelSave: "保存",
			modelDiscard: "放弃",
			reloadModels: "从服务端刷新目录",
			catalogLive: "目录来自服务端",
			catalogFallback: "目录来自本地缓存",
			enabledToggle: "启用 QuWork 模型",
			enabledHint: "关闭后模型选择器里不再出现 QuWork。",
			showCredits: "在输入框显示积分",
			creditPositionLabel: "积分位置",
			creditPositionComposer: "输入框旁",
			refreshIntervalLabel: "刷新间隔（秒）",
			actionRefreshModels: "刷新模型",
			actionRefreshAll: "一键全部刷新",
			actionSelfTest: "连通自检",
			actionOpenClient: "数据目录",
			actionOpenSettings: "打开设置页",
			actionOpenSettingsFailed: "无法打开设置页",
			actionRefreshShort: "刷新",
			actionOpenSettingsShort: "设置",
			selfTestResult: "自检结果",
			selfTestNone: "尚未运行连通自检",
			clientPath: "数据目录",
			actionRunning: "正在执行…",
			actionSucceeded: "完成",
			actionSucceededElapsed: "完成，用时 {ms} 毫秒",
			actionFailed: "失败",
			actionNoMessage: "没有返回消息",
			signedOut: "尚未登录 QuWork",
			notSignedIn: "未登录",
			accountColumn: "账号",
			pointsColumn: "积分",
			currentAccount: "当前选用",
			lastRefresh: "最近刷新 {time}",
			refreshing: "刷新中…",
			errorTitle: "错误",
			cardHint: "模型与设置已统一到 DSH 设置页 →「QuWork」。",
			badge: "QuWork"
		};

		/** English copy. */
		const en = {
			title: "QuWork",
			navPanel: "QuWork",
			loading: "Loading…",
			unavailable: "Unavailable",
			loggedIn: "Signed in",
			loggedOut: "Signed out",
			sectionOverviewTitle: "Overview",
			sectionAccountTitle: "Account",
			sectionModelsTitle: "Models",
			sectionSettingsTitle: "Settings",
			sectionActionsTitle: "Actions",
			accountNickname: "Nickname",
			accountUsername: "Account",
			accountUserId: "User id",
			accountAffCode: "Affiliate code",
			accountWechat: "WeChat bound",
			accountExpires: "Sign-in valid until",
			balance: "{total} points",
			balanceTitle: "Points",
			balanceQuota: "Quota",
			balanceRequests: "Requests",
			signinTitle: "Daily check-in",
			signinClaimed: "Checked in today",
			signinClaimable: "Ready to claim",
			signinDays: "{days} days in a row",
			signinReward: "{points} points each time",
			signinUnknown: "Check-in unavailable",
			actionClaimCheckin: "Check in",
			modelsTitle: "Model catalog",
			modelsCount: "{count} models",
			modelsVisibleCount: "{enabled} of {total} enabled",
			modelsHint: "Unchecking a model hides it from the picker.",
			modelsEmpty: "The catalog is empty.",
			modelSearchPlaceholder: "Search name or id",
			modelOnlyEnabled: "Enabled only",
			modelToggleAll: "Enable all",
			modelToggleNone: "Disable all",
			modelContext: "{tokens} context",
			modelMaxTokens: "{tokens} max",
			modelReasoning: "Reasoning",
			modelMultimodal: "Images",
			modelBusy: "Busy",
			modelDraftHint: "Unsaved changes",
			modelSave: "Save",
			modelDiscard: "Discard",
			reloadModels: "Refresh from server",
			catalogLive: "Catalog from the server",
			catalogFallback: "Catalog from local cache",
			enabledToggle: "Offer QuWork models",
			enabledHint: "When off, QuWork disappears from the model picker.",
			showCredits: "Show points in the composer",
			creditPositionLabel: "Points position",
			creditPositionComposer: "Beside the composer",
			refreshIntervalLabel: "Refresh interval (seconds)",
			actionRefreshModels: "Refresh models",
			actionRefreshAll: "Refresh everything",
			actionSelfTest: "Connectivity self-test",
			actionOpenClient: "Data folder",
			actionOpenSettings: "Open settings",
			actionOpenSettingsFailed: "Could not open the settings page",
			actionRefreshShort: "Refresh",
			actionOpenSettingsShort: "Settings",
			selfTestResult: "Self-test",
			selfTestNone: "Self-test not run yet",
			clientPath: "Data folder",
			actionRunning: "Working…",
			actionSucceeded: "Done",
			actionSucceededElapsed: "Done in {ms} ms",
			actionFailed: "Failed",
			actionNoMessage: "No message returned",
			signedOut: "Not signed in to QuWork",
			notSignedIn: "Not signed in",
			accountColumn: "Account",
			pointsColumn: "Points",
			currentAccount: "Current",
			lastRefresh: "Refreshed {time}",
			refreshing: "Refreshing…",
			errorTitle: "Error",
			cardHint: "Models and settings live in the DSH settings page → QuWork.",
			badge: "QuWork"
		};

		// --------------------------------------------------------------- store

		const listeners = new Set();
		let snapshot;
		let fetchedAt;
		let transportError;
		let actionError;
		let selfTestResult;
		let actionState;
		let timer;
		let timerIntervalMs = DEFAULT_POLL_INTERVAL_MS;
		let pendingAction;

		/** The polling interval the server asked for, clamped. */
		function intervalMs() {
			const configured = snapshot?.settings?.refreshIntervalSeconds;
			if (typeof configured !== "number" || !Number.isFinite(configured)) return DEFAULT_POLL_INTERVAL_MS;
			return Math.min(MAX_POLL_INTERVAL_MS, Math.max(MIN_POLL_INTERVAL_MS, configured * 1000));
		}

		/** Keep the ticker in step with the interval the server reports. */
		function syncTimer() {
			const next = intervalMs();
			if (timer !== undefined && next === timerIntervalMs) return;
			if (timer !== undefined) clearInterval(timer);
			timerIntervalMs = next;
			timer = setInterval(() => {
				void load();
			}, next);
			// A browser tab that is not being looked at must not keep polling.
			if (typeof timer?.unref === "function") timer.unref();
		}

		/** The value every surface renders. */
		function view() {
			return { status: snapshot, fetchedAt, transportError, actionError, selfTestResult, actionState, pendingAction };
		}

		/** Push the current value to every subscriber. */
		function publish() {
			const value = view();
			for (const listener of listeners) listener(value);
		}

		/** Read the status document. */
		async function load() {
			try {
				const response = await fetch(STATUS_PATH, { headers: { accept: "application/json" } });
				if (!response.ok) {
					transportError = `HTTP ${response.status}`;
					publish();
					return;
				}
				const payload = await response.json();
				snapshot = payload;
				fetchedAt = Date.now();
				transportError = undefined;
				syncTimer();
				publish();
			} catch (error) {
				transportError = error instanceof Error ? error.message : String(error);
				publish();
			}
		}

		/** Subscribe to the store; the first subscriber starts the ticker. */
		function subscribe(listener) {
			// Hand the newcomer the value that is already known: a surface that
			// mounts late must not sit on "Loading…" until the next poll.
			listener(view());
			listeners.add(listener);
			if (listeners.size === 1) syncTimer();
			void load();
			return () => {
				listeners.delete(listener);
				if (listeners.size === 0 && timer !== undefined) {
					clearInterval(timer);
					timer = undefined;
				}
			};
		}

		/** The status hook every surface uses. */
		function useStatus() {
			const [state, setState] = React.useState(() => view());
			React.useEffect(() => subscribe(setState), []);
			return [state, () => { void load(); }];
		}

		/** Record a failed action, so the UI can say what went wrong. */
		function setActionFailure(action, message) {
			actionError = { action, message };
			actionState = { action, phase: "failed", message };
			publish();
		}

		/**
		 * Run one action against the host.
		 *
		 * @returns {Promise<boolean>} whether the host accepted it — the model
		 *   picker keeps its draft until the save actually landed.
		 */
		async function act(action, body) {
			pendingAction = action;
			actionState = { action, phase: "pending" };
			publish();
			let succeeded = false;
			try {
				const response = await fetch(`${ACTION_PATH}?action=${encodeURIComponent(action)}`, {
					method: "POST",
					headers: { "content-type": "application/json", accept: "application/json" },
					body: JSON.stringify(body ?? {})
				});
				const payload = await response.json().catch(() => undefined);
				if (!response.ok || payload?.ok === false) {
					const message = payload?.error ?? payload?.message ?? `HTTP ${response.status}`;
					actionState = { action, phase: "failed", message };
					actionError = { action, message };
				} else {
					succeeded = true;
					actionState = {
						action,
						phase: "ok",
						message: payload?.message ?? payload?.reply ?? payload?.path,
						elapsedMs: payload?.elapsedMs
					};
					if (action === ACTIONS.selfTest) selfTestResult = payload;
				}
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				actionState = { action, phase: "failed", message };
				actionError = { action, message };
			} finally {
				pendingAction = undefined;
				void load();
			}
			publish();
			return succeeded;
		}

		// ----------------------------------------------------------- primitives

		/** One label/value row. */
		function row(label, value) {
			return h(
				"div",
				{ className: "lb-row" },
				h("span", { className: "lb-row-label" }, label),
				h("span", { className: "lb-row-value", title: typeof value === "string" ? value : undefined }, value)
			);
		}

		/** A titled card. */
		function section(title, ...children) {
			return h("div", { className: "lb-card" }, h("div", { className: "lb-card-title" }, title), ...children);
		}

		/** A card with no title. */
		function block(...children) {
			return h("div", { className: "lb-card" }, ...children);
		}

		/** A chevron, rotated when the section is open. */
		function chevronIcon(open) {
			return h(
				"span",
				{ className: "lb-fold-icon", style: { transform: open ? "none" : "rotate(-90deg)" } },
				h(
					"svg",
					{ width: 12, height: 12, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
					h("path", {
						d: "M4 6l4 4 4-4",
						stroke: "currentColor",
						strokeWidth: 1.6,
						strokeLinecap: "round",
						strokeLinejoin: "round"
					})
				)
			);
		}

		/** A card that folds. */
		function FoldableSection(props) {
			const [open, setOpen] = React.useState(true);
			return h(
				"div",
				{ className: "lb-card", "data-lobster-fold": props.foldId },
				h(
					"button",
					{
						type: "button",
						className: "lb-card-head",
						"aria-expanded": open,
						"data-lobster-fold-toggle": props.foldId,
						onClick: () => setOpen((value) => !value)
					},
					h("span", { className: "lb-card-title" }, props.title),
					chevronIcon(open)
				),
				open === false
					? null
					: h("div", { className: "lb-card-body", "data-lobster-fold-body": props.foldId }, ...props.children)
			);
		}

		/** A foldable card, in function form. */
		function foldableSection(foldId, title, ...children) {
			return h(FoldableSection, { foldId, title }, ...children);
		}

		/** A button; `primary` inverts it. */
		function actionButton(label, onClick, disabled, variant) {
			return h(
				"button",
				{
					type: "button",
					className: variant === "primary" ? "lb-btn lb-btn-primary" : "lb-btn",
					disabled: disabled === true,
					onClick
				},
				label
			);
		}

		/** The outcome banner under the buttons. */
		function actionBanner(t, state, actionName) {
			if (state === undefined) return null;
			const failed = state.phase === "failed";
			let text;
			if (state.phase === "pending") {
				text = `${actionName(state.action)} · ${t("actionRunning")}`;
			} else if (failed) {
				text = `${actionName(state.action)} · ${t("actionFailed")}：${state.message ?? t("actionNoMessage")}`;
			} else if (typeof state.elapsedMs === "number") {
				text = `${actionName(state.action)} · ${t("actionSucceededElapsed", { ms: state.elapsedMs })}`;
			} else {
				text = `${actionName(state.action)} · ${t("actionSucceeded")}`;
			}
			return h(
				"div",
				{
					className: failed ? "lb-banner lb-banner-error" : "lb-banner",
					"data-lobster-action-state": state.phase,
					role: "status"
				},
				text
			);
		}

		/** A labelled checkbox. */
		function checkbox(label, checked, onChange, disabled) {
			return h(
				"label",
				{ className: "lb-check", style: disabled === true ? { opacity: 0.55 } : undefined },
				h("input", {
					type: "checkbox",
					checked: checked === true,
					disabled: disabled === true,
					onChange: (event) => onChange(event.target.checked)
				}),
				label
			);
		}

		/** The compact metadata line under a model name. */
		function modelDescription(t, model) {
			const parts = [];
			parts.push(t("modelContext", { tokens: tokens(model.contextWindow) }));
			parts.push(t("modelMaxTokens", { tokens: tokens(model.maxTokens) }));
			if (model.reasoning === true) parts.push(t("modelReasoning"));
			if (model.multimodal === true) parts.push(t("modelMultimodal"));
			if (model.busy === true) parts.push(t("modelBusy"));
			return parts.join(" · ");
		}

		// ------------------------------------------------------- model picker

		/**
		 * The checkable model list.
		 *
		 * The host stores a hidden list, so `enabled` is its complement. A draft
		 * keeps the user's clicks local until Save; a failed save keeps the draft
		 * so the work is not lost.
		 */
		function ModelConfigList(props) {
			const t = props.t;
			const models = props.models ?? [];
			const saved = props.hiddenModelIds ?? [];
			const [draft, setDraft] = React.useState(undefined);
			const [query, setQuery] = React.useState("");
			const [onlyEnabled, setOnlyEnabled] = React.useState(false);

			const hidden = draft ?? saved;
			const dirty = draft !== undefined;
			const keyOf = (id) => id;
			const isHidden = (id) => hidden.includes(keyOf(id));

			const toggleOne = (id, on) => {
				const base = new Set(draft ?? saved);
				if (on) base.delete(keyOf(id));
				else base.add(keyOf(id));
				setDraft([...base]);
			};

			const setAll = (hide) => {
				setDraft(hide ? models.map((model) => keyOf(model.id)) : []);
			};

			const save = async () => {
				const ok = await props.onSave(draft);
				if (ok === true) setDraft(undefined);
			};

			const discard = () => setDraft(undefined);

			const needle = query.trim().toLowerCase();
			const shown = models.filter((model) => {
				if (onlyEnabled && isHidden(model.id)) return false;
				if (needle.length === 0) return true;
				return (
					String(model.name ?? "").toLowerCase().includes(needle) ||
					String(model.id).toLowerCase().includes(needle)
				);
			});

			const enabledCount = models.length - hidden.length;

			return h(
				"div",
				{ className: "lb-root", "data-lobster-model-config": "" },
				h(
					"div",
					{ className: "lb-muted" },
					`${t("modelsVisibleCount", { enabled: enabledCount, total: models.length })} · ${
						props.catalogLive === true ? t("catalogLive") : t("catalogFallback")
					}`
				),
				h(
					"div",
					{ className: "lb-btn-row", style: { alignItems: "center" } },
					h("input", {
						type: "search",
						className: "lb-input lb-search",
						placeholder: t("modelSearchPlaceholder"),
						value: query,
						onChange: (event) => setQuery(event.target.value)
					}),
					actionButton(t("reloadModels"), () => props.onReload?.(), props.busy === true),
					actionButton(t("modelToggleAll"), () => setAll(false), false),
					actionButton(t("modelToggleNone"), () => setAll(true), false)
				),
				h(
					"div",
					{ className: "lb-check" },
					h("input", {
						type: "checkbox",
						checked: onlyEnabled,
						onChange: (event) => setOnlyEnabled(event.target.checked)
					}),
					t("modelOnlyEnabled")
				),
				dirty
					? h(
							"div",
							{ className: "lb-draft", "data-lobster-draft": "" },
							h("span", null, t("modelDraftHint")),
							h(
								"span",
								{ className: "lb-btn-row" },
								actionButton(t("modelSave"), () => { void save(); }, props.busy === true, "primary"),
								actionButton(t("modelDiscard"), discard, false)
							)
						)
					: null,
				shown.length === 0
					? h("div", { className: "lb-muted" }, t("modelsEmpty"))
					: h(
							"ul",
							{ className: "lb-models" },
							...shown.map((model) =>
								h(
									"li",
									{
										key: model.id,
										className: "lb-model",
										"data-off": isHidden(model.id) ? "true" : "false",
										title: model.id
									},
									h("input", {
										type: "checkbox",
										checked: !isHidden(model.id),
										"aria-label": model.name ?? model.id,
										onChange: (event) => toggleOne(model.id, event.target.checked)
									}),
									h(
										"div",
										{ className: "lb-model-main" },
										h(
											"div",
											{ className: "lb-model-name" },
											model.name ?? model.id,
											h("span", { className: "lb-model-id" }, model.id)
										),
										h("div", { className: "lb-model-meta" }, modelDescription(t, model))
									)
								)
							)
						),
				h("div", { className: "lb-muted" }, t("modelsHint"))
			);
		}

		// ---------------------------------------------------- composer credits

		const CREDITS_PANEL_WIDTH = 264;

		/** The layout effect, falling back to useEffect on the server. */
		const useIsomorphicLayoutEffect = React.useLayoutEffect ?? React.useEffect;

		/**
		 * Place the popover above its trigger, clamped to the viewport.
		 */
		function useAnchoredPosition(open, anchorRef, panelRef) {
			const [position, setPosition] = React.useState(undefined);

			useIsomorphicLayoutEffect(() => {
				if (!open) {
					setPosition(undefined);
					return;
				}
				const place = () => {
					const anchor = anchorRef.current;
					const panel = panelRef.current;
					if (!anchor || !panel) return;
					const rect = anchor.getBoundingClientRect();
					const width = panel.offsetWidth || CREDITS_PANEL_WIDTH;
					const height = panel.offsetHeight || 0;
					const margin = 12;
					const gap = 8;
					let left = rect.left;
					if (left + width > window.innerWidth - margin) left = window.innerWidth - width - margin;
					if (left < margin) left = margin;
					let top = rect.top - height - gap;
					if (top < margin) top = rect.bottom + gap;
					if (top + height > window.innerHeight - margin) top = Math.max(margin, window.innerHeight - height - margin);
					setPosition({ left, top });
				};
				place();
				window.addEventListener("resize", place);
				window.addEventListener("scroll", place, true);
				return () => {
					window.removeEventListener("resize", place);
					window.removeEventListener("scroll", place, true);
				};
			}, [open]);

			return position;
		}

		/** A refresh glyph, spinning while busy. */
		function refreshIcon(busy) {
			return h(
				"svg",
				{
					className: busy === true ? "lb-mini-icon lb-spin" : "lb-mini-icon",
					width: 12,
					height: 12,
					viewBox: "0 0 16 16",
					fill: "none",
					"aria-hidden": "true"
				},
				h("path", {
					d: "M13.3 8a5.3 5.3 0 1 1-1.55-3.75",
					stroke: "currentColor",
					strokeWidth: 1.5,
					strokeLinecap: "round"
				}),
				h("path", { d: "M13.4 2.2v2.9h-2.9", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" })
			);
		}

		/** A gear glyph. */
		function gearIcon() {
			return h(
				"svg",
				{ className: "lb-mini-icon", width: 12, height: 12, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
				h("path", {
					d: "M8 1.9l.9 1.5 1.7-.4.5 1.7 1.6.8-.8 1.6.8 1.6-1.6.8-.5 1.7-1.7-.4L8 14.1l-.9-1.5-1.7.4-.5-1.7-1.6-.8.8-1.6-.8-1.6 1.6-.8.5-1.7 1.7.4L8 1.9z",
					stroke: "currentColor",
					strokeWidth: 1.3,
					strokeLinejoin: "round"
				}),
				h("circle", { cx: 8, cy: 8, r: 2.1, stroke: "currentColor", strokeWidth: 1.3 })
			);
		}

		/** The credits pill and its popover. */
		function ComposerCredits(props) {
			const t = props.t;
			const [view] = useStatus();
			const [open, setOpen] = React.useState(false);
			const [localError, setLocalError] = React.useState(undefined);
			const anchorRef = React.useRef(null);
			const panelRef = React.useRef(null);
			const position = useAnchoredPosition(open, anchorRef, panelRef);

			const status = view?.status;
			const balance = status?.balance;
			const busy = view?.pendingAction === ACTIONS.refreshModels;

			React.useEffect(() => {
				if (!open) return;
				const onPointer = (event) => {
					const anchor = anchorRef.current;
					const panel = panelRef.current;
					if (anchor?.contains?.(event.target) || panel?.contains?.(event.target)) return;
					setOpen(false);
				};
				const onKey = (event) => {
					if (event.key === "Escape") setOpen(false);
				};
				document.addEventListener("pointerdown", onPointer, true);
				document.addEventListener("keydown", onKey);
				return () => {
					document.removeEventListener("pointerdown", onPointer, true);
					document.removeEventListener("keydown", onKey);
				};
			}, [open]);

			const signedIn = status?.loggedIn === true;
			const valueText = signedIn ? t("balance", { total: points(balance?.points) }) : t("unavailable");

			const panel =
				open === false
					? null
					: h(
							"div",
							{
								ref: panelRef,
								className: "lb-root lb-pop",
								style: {
									width: `${CREDITS_PANEL_WIDTH}px`,
									left: position?.left ?? 0,
									top: position?.top ?? 0,
									visibility: position === undefined ? "hidden" : "visible"
								},
								role: "dialog",
								"data-lobster-credits-panel": ""
							},
							h(
								"div",
								{ className: "lb-pop-head" },
								h("span", { className: "lb-pop-title" }, t("title")),
								h(
									"span",
									{ className: "lb-pop-actions" },
									h(
										"button",
										{
											type: "button",
											className: "lb-mini",
											style: { whiteSpace: "nowrap", flex: "none" },
											disabled: busy,
											"data-lobster-credits-refresh": true,
											onClick: () => {
												void act(ACTIONS.refreshModels);
											}
										},
										refreshIcon(busy),
										busy ? t("refreshing") : t("actionRefreshShort")
									),
									h(
										"button",
										{
											type: "button",
											className: "lb-mini lb-mini-brand",
											style: { whiteSpace: "nowrap", flex: "none" },
											"data-lobster-credits-settings": true,
											onClick: () => {
												if (!openSettingsSection()) setLocalError(t("actionOpenSettingsFailed"));
											}
										},
										gearIcon(),
										t("actionOpenSettingsShort")
									)
								)
							),
							signedIn === false
								? h("div", { className: "lb-muted" }, t("signedOut"))
								: h(
										"div",
										{ className: "lb-pop-table" },
										h(
											"div",
											{ className: "lb-pop-tr" },
											h("span", { className: "lb-pop-th" }, t("accountColumn")),
											h("span", { className: "lb-pop-th" }, t("pointsColumn"))
										),
										h(
											"div",
											{ className: "lb-pop-tr" },
											h(
												"span",
												{ className: "lb-pop-th", title: status?.account?.username },
												status?.account?.nickname ?? status?.account?.username ?? t("notSignedIn")
											),
											h("span", { className: "lb-pop-td" }, points(balance?.points))
										)
									),
							localError !== undefined
								? h("div", { className: "lb-error", "data-lobster-credits-error": "" }, h("div", { className: "lb-error-title" }, t("errorTitle")), h("div", null, localError))
								: null,
							h("div", { className: "lb-pop-foot" }, t("lastRefresh", { time: clock(view?.fetchedAt) }))
						);

			const trigger = h(
				"button",
				{
					type: "button",
					ref: anchorRef,
					className: "lb-pill",
					title: t("title"),
					"aria-haspopup": "dialog",
					"aria-expanded": open,
					"data-lobster-credits-trigger": "",
					onClick: () => setOpen((value) => !value)
				},
				h("span", { className: "lb-pill-dot", "aria-hidden": "true" }),
				`${t("title")} · ${valueText}`
			);

			const portalled =
				panel !== null && ReactDOM?.createPortal !== undefined && typeof document !== "undefined"
					? ReactDOM.createPortal(panel, document.body)
					: panel;

			return h("span", { className: "lb-root", style: { display: "inline-flex" } }, trigger, portalled);
		}

		/** Show the pill only for a QuWork session that has credits enabled. */
		function ComposerCreditsGate(props) {
			const [view] = useStatus();
			// Both hooks run on every render: an early return above the second one
			// would change the hook count as settings arrive, and React rejects
			// that with "rendered fewer hooks than expected".
			const selection = useModelSelection(props.sessionId);
			const settings = view?.status?.settings;
			if (settings?.showCreditsInMainUi !== true) return null;
			if (settings?.creditPosition !== "composer") return null;
			// Only when this session is actually talking to QuWork: a pill that
			// follows every session would report someone else's balance.
			if (selection !== undefined && selection.provider !== PROVIDER_ID) return null;
			return h(ComposerCredits, props);
		}

		// --------------------------------------------------- host model seating

		let hostModelDirectories;
		const selectionListeners = new Set();

		/** The model directory for one session, if the host has one. */
		function modelSelectionStore(sessionId) {
			if (hostModelDirectories === undefined) return undefined;
			if (typeof sessionId !== "string" || sessionId.length === 0) return undefined;
			try {
				return hostModelDirectories.directoryFor(sessionId)?.store;
			} catch {
				return undefined;
			}
		}

		/** The provider/model the session is bound to, or undefined when unknown. */
		function readModelSelection(sessionId) {
			const store = modelSelectionStore(sessionId);
			if (store === undefined) return undefined;
			const current = store.getSnapshot?.()?.current;
			if (current === null || current === undefined) return {};
			return { provider: current.provider, model: current.model };
		}

		/** Subscribe to the session's model seating. */
		function useModelSelection(sessionId) {
			const [selection, setSelection] = React.useState(() => readModelSelection(sessionId));
			React.useEffect(() => {
				const notify = () => setSelection(readModelSelection(sessionId));
				selectionListeners.add(notify);
				const store = modelSelectionStore(sessionId);
				const unsubscribe = store?.subscribe?.(notify);
				notify();
				return () => {
					selectionListeners.delete(notify);
					unsubscribe?.();
				};
			}, [sessionId]);
			return selection;
		}

		// ------------------------------------------------------------ surfaces

		/** Open the plugin's own section inside the settings window. */
		function openSettingsSection() {
			try {
				const api = globalThis.__DSH_SETTINGS__ ?? globalThis.__dshSettings;
				if (typeof api?.open === "function") {
					api.open(SETTINGS_SECTION_ID);
					return true;
				}
				const event = new CustomEvent("dsh:open-settings-section", { detail: { id: SETTINGS_SECTION_ID } });
				document.dispatchEvent(event);
				return true;
			} catch {
				return false;
			}
		}

		/** The card on the plugin's own page: a summary, not a second settings page. */
		function PluginPage(props) {
			const t = props.t;
			const [view] = useStatus();
			const [busy, setBusy] = React.useState(undefined);
			const [failures, setFailures] = React.useState([]);
			const status = view?.status;

			if (props.view === "summary") {
				if (status === undefined) return h("span", { className: "lb-root lb-summary" }, t("loading"));
				if (status.loggedIn !== true) return h("span", { className: "lb-root lb-summary" }, t("signedOut"));
				return h(
					"span",
					{ className: "lb-root lb-summary" },
					`${t("title")} · ${t("balance", { total: points(status.balance?.points) })}`
				);
			}

			const run = async (action, body) => {
				setBusy(action);
				const ok = await act(action, body);
				setBusy(undefined);
				if (!ok) {
					setFailures((previous) => [...previous, action]);
					return false;
				}
				setFailures([]);
				return true;
			};

			if (status === undefined) {
				return h("div", { className: "lb-root lb-page", "data-lobster-card": "" }, h("div", { className: "lb-muted" }, t("loading")));
			}

			const account = status.account;
			const balance = status.balance;

			return h(
				"div",
				{ className: "lb-root lb-page", "data-lobster-card": "" },
				h(
					"div",
					{ className: "lb-head" },
					h(
						"div",
						{ className: "lb-head-text" },
						h("div", { className: "lb-title" }, status.displayName ?? t("title")),
						h(
							"div",
							{ className: "lb-sub" },
							[
								status.loggedIn === true ? t("loggedIn") : t("loggedOut"),
								account?.nickname ?? account?.username,
								status.baseUrl
							]
								.filter(Boolean)
								.join(" · ")
						)
					)
				),
				section(
					t("sectionOverviewTitle"),
					row(t("accountNickname"), account?.nickname ?? "—"),
					row(t("balanceTitle"), points(balance?.points)),
					row(t("signinTitle"), signinText(t, status.signin)),
					h(
						"div",
						{ className: "lb-btn-row" },
						actionButton(
							busy === ACTIONS.claimCheckin ? `${t("actionClaimCheckin")}…` : t("actionClaimCheckin"),
							() => {
								void run(ACTIONS.claimCheckin);
							},
							busy !== undefined || status.signin?.canClaim === false,
							"primary"
						),
						actionButton(t("actionSelfTest"), () => { void run(ACTIONS.selfTest); }, busy !== undefined),
						actionButton(t("actionOpenSettings"), () => {
							if (!openSettingsSection()) setFailures((previous) => [...previous, "open-settings"]);
						}, false)
					)
				),
				view?.selfTestResult === undefined
					? h("div", { className: "lb-muted" }, t("selfTestNone"))
					: block(
							row(
								t("selfTestResult"),
								view.selfTestResult.ok === true
									? `${view.selfTestResult.reply ?? ""} (${view.selfTestResult.model ?? ""}, ${view.selfTestResult.elapsedMs ?? 0}ms)`
									: view.selfTestResult.error ?? t("actionFailed")
							)
						),
				h("div", { className: "lb-muted" }, t("cardHint")),
				actionBanner(t, view?.actionState, (action) => actionName(t, action)),
				failures.length === 0
					? null
					: h(
							"div",
							{ className: "lb-error", "data-lobster-error": "" },
							h("div", { className: "lb-error-title" }, t("errorTitle")),
							h("div", null, view?.transportError ?? view?.actionError?.message ?? t("actionNoMessage"))
						)
			);
		}

		/**
		 * The check-in row's value.
		 *
		 * Three states, because "unavailable" must not be dressed up as "already
		 * collected": a missing platform token and a collected day look the same
		 * only if the wording is careless.
		 */
		function signinText(t, signin) {
			if (signin === undefined || signin === null || signin.error !== undefined) return t("signinUnknown");
			if (signin.canClaim === true) {
				return signin.points === null || signin.points === undefined
					? t("signinClaimable")
					: `${t("signinClaimable")} · ${t("signinReward", { points: signin.points })}`;
			}
			return t("signinClaimed");
		}

		/** The action's display name. */
		function actionName(t, action) {
			switch (action) {
				case ACTIONS.refreshModels:
					return t("actionRefreshModels");
				case ACTIONS.refreshAll:
					return t("actionRefreshAll");
				case ACTIONS.selfTest:
					return t("actionSelfTest");
				case ACTIONS.claimCheckin:
					return t("actionClaimCheckin");
				case ACTIONS.updateSettings:
					return t("sectionSettingsTitle");
				case ACTIONS.openClient:
					return t("actionOpenClient");
				default:
					return action;
			}
		}

		/** The tabbed settings page. */
		function SettingsPanel(props) {
			const t = props.t;
			const [view] = useStatus();
			const [tab, setTab] = React.useState("overview");
			const status = view?.status;
			const settings = status?.settings;
			const models = status?.models ?? [];
			const hidden = Array.isArray(settings?.hiddenModelIds) ? settings.hiddenModelIds : [];
			const busy = view?.pendingAction;

			const run = (action, body) => {
				void act(action, body);
			};

			const pending = (action, label) => (busy === action ? `${label}…` : label);

			const failures = [
				view?.transportError !== undefined ? { title: t("errorTitle"), body: view.transportError } : undefined,
				status?.error !== undefined ? { title: t("errorTitle"), body: status.error } : undefined,
				status?.catalogError !== undefined ? { title: t("catalogFallback"), body: status.catalogError } : undefined
			].filter(Boolean);

			const banner = actionBanner(t, view?.actionState, (action) => actionName(t, action));

			if (status === undefined) {
				return h("div", { className: "lb-root lb-page" }, h("div", { className: "lb-muted" }, t("loading")));
			}

			const account = status.account;
			const balance = status.balance;

			const quick = (...buttons) => h("div", { className: "lb-btn-row" }, ...buttons);

			const accountSection = foldableSection(
				"account",
				t("sectionAccountTitle"),
				quick(
					actionButton(pending(ACTIONS.refreshModels, t("actionRefreshModels")), () => run(ACTIONS.refreshModels), busy !== undefined),
					actionButton(pending(ACTIONS.selfTest, t("actionSelfTest")), () => run(ACTIONS.selfTest), busy !== undefined),
					actionButton(t("actionOpenClient"), () => run(ACTIONS.openClient), busy !== undefined)
				),
				row(t("accountNickname"), account?.nickname ?? "—"),
				row(t("accountUsername"), account?.username ?? "—"),
				row(t("accountUserId"), account?.userId ?? "—"),
				row(t("accountAffCode"), account?.affCode ?? "—"),
				row(t("accountWechat"), account?.wechatBound === true ? "✓" : "—"),
				row(t("accountExpires"), dateTime(status.tokenExpiresAt))
			);

			const creditsSection = foldableSection(
				"credits",
				t("balanceTitle"),
				quick(
					actionButton(pending(ACTIONS.refreshAll, t("actionRefreshAll")), () => run(ACTIONS.refreshAll), busy !== undefined, "primary"),
					actionButton(
						pending(ACTIONS.claimCheckin, t("actionClaimCheckin")),
						() => run(ACTIONS.claimCheckin),
						// Nothing to claim once the day is collected: the server would
						// only answer "当前没有可领取的奖励".
						busy !== undefined || status.signin?.canClaim === false
					)
				),
				h("div", { className: "lb-num" }, points(balance?.points)),
				row(t("balanceQuota"), balance?.quota ?? "—"),
				row(t("balanceRequests"), balance?.requestCount ?? "—"),
				row(t("signinTitle"), signinText(t, status.signin)),
				status.signin?.consecutiveDays !== undefined && status.signin?.consecutiveDays !== null
					? h("div", { className: "lb-muted", "data-lobster-signin": true }, t("signinDays", { days: status.signin.consecutiveDays }))
					: null,
				row(t("clientPath"), status.baseUrl ?? "—")
			);

			const modelsBody = h(
				"div",
				{ className: "lb-panel" },
				section(
					t("sectionModelsTitle"),
					h(ModelConfigList, {
						t,
						models,
						hiddenModelIds: hidden,
						catalogLive: status.catalogLive,
						busy: busy !== undefined,
						onReload: () => run(ACTIONS.refreshModels),
						onSave: async (ids) => act(ACTIONS.updateSettings, { hiddenModelIds: ids })
					})
				)
			);

			const settingsBody = h(
				"div",
				{ className: "lb-panel" },
				section(
					t("sectionSettingsTitle"),
					checkbox(t("enabledToggle"), settings?.enabled !== false, (value) => run(ACTIONS.updateSettings, { enabled: value }), busy !== undefined),
					h("div", { className: "lb-muted" }, t("enabledHint")),
					checkbox(t("showCredits"), settings?.showCreditsInMainUi === true, (value) => run(ACTIONS.updateSettings, { showCreditsInMainUi: value }), busy !== undefined),
					h(
						"div",
						{ className: "lb-row", style: { alignItems: "center" } },
						h("span", { className: "lb-row-label" }, t("creditPositionLabel")),
						h(
							"select",
							{
								className: "lb-input",
								value: settings?.creditPosition ?? "composer",
								disabled: busy !== undefined,
								onChange: (event) => run(ACTIONS.updateSettings, { creditPosition: event.target.value })
							},
							h("option", { value: "composer" }, t("creditPositionComposer"))
						)
					),
					h(
						"div",
						{ className: "lb-row", style: { alignItems: "center" } },
						h("span", { className: "lb-row-label" }, t("refreshIntervalLabel")),
						h("input", {
							type: "number",
							className: "lb-input",
							style: { width: "88px" },
							min: 5,
							max: 600,
							step: 5,
							value: settings?.refreshIntervalSeconds ?? 60,
							disabled: busy !== undefined,
							onChange: (event) => {
								const value = Number.parseInt(event.target.value, 10);
								if (Number.isFinite(value)) run(ACTIONS.updateSettings, { refreshIntervalSeconds: value });
							}
						})
					)
				)
			);

			const bodies = { overview: [accountSection, creditsSection], models: modelsBody, settings: settingsBody };
			const tabs = [
				{ id: "overview", label: t("sectionOverviewTitle") },
				{ id: "models", label: t("sectionModelsTitle") },
				{ id: "settings", label: t("sectionSettingsTitle") }
			];
			const active = bodies[tab] ?? bodies.overview;

			return h(
				"div",
				{ className: "lb-root lb-page", "data-lobster-settings": "" },
				h(
					"div",
					{ className: "lb-head" },
					h(
						"div",
						{ className: "lb-head-text" },
						h("div", { className: "lb-title" }, status.displayName ?? t("title")),
						h(
							"div",
							{ className: "lb-sub" },
							[
								status.loggedIn === true ? t("loggedIn") : t("loggedOut"),
								account?.nickname ?? account?.username,
								status.baseUrl
							]
								.filter(Boolean)
								.join(" · ")
						)
					),
					h(
						"span",
						{ className: "lb-head-state" },
						h(
							"span",
							{ className: "lb-pill" },
							h("span", { className: "lb-pill-dot", "aria-hidden": "true" }),
							status.loggedIn === true ? t("loggedIn") : t("loggedOut")
						)
					)
				),
				h(
					"div",
					{ className: "lb-tabs", role: "tablist" },
					...tabs.map((entry) =>
						h(
							"button",
							{
								key: entry.id,
								type: "button",
								role: "tab",
								className: "lb-tab",
								"aria-selected": tab === entry.id,
								"data-lobster-tab": entry.id,
								onClick: () => setTab(entry.id)
							},
							entry.label
						)
					)
				),
				h("div", { className: "lb-panel", role: "tabpanel", "data-lobster-tab-panel": tab }, ...(Array.isArray(active) ? active : [active])),
				banner,
				failures.length === 0
					? null
					: h(
							"div",
							{ className: "lb-error", "data-lobster-error": "" },
							h("div", { className: "lb-error-title" }, t("errorTitle")),
							...failures.map((failure, index) => h("div", { key: index }, failure.body))
						)
			);
		}

		/** The settings section icon: this plugin's own brand mark, the same one
		 * the host draws on the plugin page from package.json "icon". The host
		 * passes { size, active }, so the size is read, never hard-coded. */
		const BRAND_ICON = "data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2264%22%20height%3D%2264%22%20viewBox%3D%220%200%2064%2064%22%20role%3D%22img%22%20aria-label%3D%22QuWork%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22qw%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%221%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%235686fe%22%2F%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%232ea44f%22%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Crect%20x%3D%222%22%20y%3D%222%22%20width%3D%2260%22%20height%3D%2260%22%20rx%3D%2216%22%20fill%3D%22url(%23qw)%22%2F%3E%3Ccircle%20cx%3D%2230%22%20cy%3D%2230%22%20r%3D%2214%22%20fill%3D%22none%22%20stroke%3D%22%23fff%22%20stroke-width%3D%224%22%2F%3E%3Cpath%20d%3D%22M38%2038l9%209%22%20stroke%3D%22%23fff%22%20stroke-width%3D%224%22%20stroke-linecap%3D%22round%22%2F%3E%3Cpath%20d%3D%22M18%2047h16%22%20stroke%3D%22%23fff%22%20stroke-width%3D%223%22%20stroke-linecap%3D%22round%22%20opacity%3D%22.65%22%2F%3E%3C%2Fsvg%3E";

		function SectionIcon(props) {
			const size = typeof props?.size === "number" && props.size > 0 ? props.size : 16;
			return h("img", {
				src: BRAND_ICON,
				alt: "",
				width: size,
				height: size,
				"aria-hidden": "true",
				style: {
					width: `${size}px`,
					height: `${size}px`,
					display: "block",
					borderRadius: "4px",
					objectFit: "contain",
					opacity: props?.active === false ? 0.75 : 1
				}
			});
		}

		/** The plugin's exported client API. */
		function apply(context) {
			const t = context.locale.bind(NAMESPACE);

			try {
				context.effect(
					() => context.locale.register(NAMESPACE, { zh, en }),
					"dsh-connect-quwork: locale"
				);
			} catch (error) {
				console.error("[dsh-connect-quwork] locale registration failed:", error);
			}

			try {
				context.slots.inject("settings.section", () => {
					context.slots.register(
						{
							name: "settings.section",
							id: SETTINGS_SECTION_ID,
							order: 45,
							label: () => t("navPanel"),
							locale: NAMESPACE,
							inject: () => ({ t })
						},
						SettingsPanel
					);
				});
			} catch (error) {
				console.error("[dsh-connect-quwork] settings section failed to register:", error);
			}

			try {
				context.slots.inject("settings.section.icon", () => {
					context.slots.register(
						{ name: "settings.section.icon", id: SETTINGS_SECTION_ID, order: 45, inject: () => ({}) },
						SectionIcon
					);
				});
			} catch (error) {
				console.error("[dsh-connect-quwork] settings icon failed to register:", error);
			}

			try {
				context.slots.inject("plugins.bundle.config", () => {
					context.slots.register(
						{
							name: "plugins.bundle.config",
							id: BUNDLE_NAME,
							key: BUNDLE_NAME,
							locale: NAMESPACE,
							inject: () => ({ t })
						},
						PluginPage
					);
				});
			} catch (error) {
				console.error("[dsh-connect-quwork] plugin page failed to register:", error);
			}

			try {
				context.slots.inject("conversation.input.right", () => {
					context.slots.register(
						{
							name: "conversation.input.right",
							id: "quwork-credits",
							order: 4,
							locale: NAMESPACE,
							inject: () => ({ t })
						},
						ComposerCreditsGate
					);
				});
			} catch (error) {
				console.error("[dsh-connect-quwork] the credits pill failed to register:", error);
			}

			try {
				context.inject(["modelDirectories"], (scope) => {
					hostModelDirectories = scope.modelDirectories;
					for (const notify of [...selectionListeners]) notify();
				});
			} catch {
				// An older shell without the service: the pill stays ungated.
			}
		}

		// A dynamic package's service access is gated by this declaration: the host
		// guard rejects `ctx.slots` / `ctx.locale` reads unless the returned plugin
		// declares them, and parks the package while a provider is unloaded.
		return { inject: ["slots", "locale"], apply };
	}

	const loader = globalThis.__ModuleLoader__;
	if (loader === undefined) return;
	loader.load({ id: PACKAGE_NAME, factory });
})();
