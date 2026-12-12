# dsh-connect-quwork 安装与验证记录

## 0.1 数据来源

QuWork 桌面客户端把登录态保存在 `%APPDATA%\qurwork-desktop\qurwork-desktop.sqlite` 的 `auth_session` 表（`id = 1`）里，`session_json` 是明文 JSON，其中 `llmToken` 直接可用于网关：

| 字段 | 说明 |
| --- | --- |
| `llmToken` | `sk-…` 形式，OpenAI 兼容网关的 Bearer |
| `accessToken` / `expiresAt` | QuWork 自身会话，插件不用 |
| `user` | `id` / `username`（手机号）/ `points_entitlement.total_points` 等 |

注意：读取时不要 `select *`，`updated_at` 一类时间戳超出 JS 安全整数会抛 `RangeError`，只选需要的列。

网关地址按优先级解析：

1. `qurwork-model-config-cache.json` 中 `providers[id=qurwork].baseURL`（实测 `https://llm.quwork.cn/v1`）
2. `quwork-api-endpoint-config-cache.json` 的 `apiBaseUrl`（实测 `https://llm.rrzu.com`，对部分模型报「无可用渠道」，故排在后面）
3. 内置默认值

## 0.2 界面

- 设置页「QuWork」：总览（账号与积分两张可折叠卡）/ 模型 / 设置
- 插件介绍页：余额、今日签到、打开设置页
- 输入框右侧积分胶囊：仅在当前会话选中 `quwork` 模型时出现

## 0.3 验证

| 项 | 结果 |
| --- | --- |
| `test/backend-check.mjs` | 凭据、目录、简单与 agent 形状请求全通 |
| `test/ui-smoke.mjs` | 57 项 PASS |
| 活体 `/plugins/dsh-connect-quwork/status` | ok=true、loggedIn=true、models=13、points=1106.97 |
| `action=self-test&complex=1` | reply「通了」 |

## 0.4 安装

```
dsh plugin install file:D:/data/Claws/Deepseek-Harness/插件/dsh-connect-quwork
```

或在 profile 的 `package.json` 加依赖并在 `dsh.profile.bundles` 里登记 `dsh-connect-quwork`。

## 0.5 修复：界面整体不显示（2026-11-11）

现象：插件在 DSH Desktop 里既没有插件介绍页，也没有设置页与输入框积分胶囊，但后端 `/plugins/dsh-connect-quwork/status` 一切正常。

根因：宿主对 `dsh.client.immediately: true` 的动态包使用受守卫的 ctx（`dsh-cordis-client-runner` 的 `dynamicCordisContext`）：`ctx.<service>` 的**直接读取**只有在插件返回对象的 `inject` 中声明过才放行，否则 `rejectGuard` 抛出

```
service "slots" is not declared by your plugin. Declare it on the plugin you return:
{ inject: ['slots', …], apply(ctx) { … } } — a plain `function` has no declaration site
```

本插件 client bundle 原先只返回 `{ apply }`，没有 `inject`，于是 `apply()` 里第一次 `context.slots.inject(...)` 就抛错，整包挂载失败 —— 三个界面一起消失。`dsh-connect-lobsterai` 一直写作 `{ inject: ["slots","locale"], apply }`，所以它没受影响。

修复：factory 返回 `{ inject: ["slots", "locale"], apply }`。两处服务正是本插件用到的（`context.slots` 与 `context.locale`）。

验证：
- 以宿主同构的严格守卫 ctx 运行 bundle，`apply OK (inject=[slots,locale])`；
- `test/ui-smoke.mjs` 57 项 PASS；
- 同步安装副本 + 热重载后，`/plugins/dsh-connect-quwork/status` 返回 ok=true、loggedIn=true、models=13、points=1106.97。

## 0.6 收口：签到、配置上限、席位门控（2026-11-12）

三处改动都来自真实使用反馈，改动后均已活体验证：

1. **签到（此前完全没有实现）**。QuWork 的每日签到走的是账号 API，不是 chat 网关：账号基址 `https://llm.rrzu.com`（来自客户端 `config/app.config.js` 的 `api.baseUrl.prod`），`GET /api/user/daily-reward/status`、`POST /api/user/daily-reward/claim`，Bearer 用 `auth_session.session_json` 里的**平台** `accessToken`（229 字符），与 `llmToken` 不是一个东西。`claim` 在已领取时返回 `success:false`，插件把它当幂等而不是错误。实测：status 返回 `can_claim:false / claimed:true / points:100 / consecutive_days:2`，action 返回 `alreadyClaimed:true`。

2. **输出预留**。`buildProfiles` 的 `configuredMaxTokens` 由空 Map 改为按目录发布每个模型的 `maxTokens`，宿主才不会把输出预留算成 0。

3. **`catalog is not defined`**。上一处改动写成 `catalog.current()`，而工厂里只有 `options.catalog`，修正后热重载不再报 `1 entry did not activate`。

界面：设置页积分卡片与插件页都加了「每日签到」按钮与状态行（`data-lobster-signin`），已领取时按钮禁用。

验证：`test/ui-smoke.mjs` 63 项 PASS；`test/signin-check.mjs` 返回真实签到状态；活体 status 显示 `signin.canClaim=false / claimed=true`，`action=claim-checkin` 返回「今日已签到，无需重复领取」52ms。
