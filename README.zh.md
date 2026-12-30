# dsh-connect-quwork

把本机已登录的 **QuWork 客户端**的模型接进 DeepSeek Harness：零配置读取本地登录态、直连 QuWork 网关、动态模型目录，并在输入框旁显示积分余额。

**不需要配置，也不需要启动 QuWork。** 插件直接读 `%APPDATA%\qurwork-desktop` 里客户端自己保存的登录态，用其中的 `llmToken` 调 QuWork 的 OpenAI 兼容网关。

## 它做什么

| 能力 | 说明 |
| --- | --- |
| 模型目录 | 从客户端缓存读 13 个对话模型，再用网关 `/v1/models` 校正可用性；网关不可达时回退本地目录，插件照常可用 |
| 模型接入 | 以 provider id `quwork` 注册，走标准 `openai-completions`，支持推理模型与 tools |
| 图片输入 | 模型按 `multimodal` 声明 `input: ["text","image"]`；宿主附件服务经 `resolveAttachments` / `resolveImageAccess`（惰性读取）透传给 PiAiAdapter，图片经标准 OpenAI 多模态内容发给 QuWork 网关 |
| 积分余额 | 显示 `points_entitlement.total_points`、额度与请求次数 |
| 每日签到 | 走 QuWork 账号接口领取每日积分，已有的签到会被识别成幂等而不是报错 |
| 输入框积分 | 当前会话选中 QuWork 模型时，输入框右侧出现积分胶囊，点开是账号与余额卡片 |
| 设置页 | DSH 设置窗口里一个「QuWork」页签：总览 / 模型 / 设置 |
| 模型勾选 | 逐行勾选、搜索、只看已启用、全开全关；保存后宿主的模型选择器立即刷新 |

## 安装

插件尚未发布到 npm 时，用本地路径安装：

```bash
dsh plugin install file:D:/path/to/dsh-connect-quwork
```

或在 profile 的 `package.json` 里把依赖指到本地目录：

```json
npx dsh plugin add @zjk01/dsh-connect-quwork
```

装好后在插件管理器里启用 `include:llm-quwork`，然后刷新页面（浏览器按一次 `Ctrl+R`）。

## 使用

1. 先在 QuWork 客户端登录一次。插件只读取它保存的登录态，不会替你登录。
2. 打开 DSH 设置 → **QuWork**：
   - **总览**：账号信息与积分余额，两块都可折叠；按钮有立即签到、连通自检、打开设置页。
   - **模型**：勾选要在模型选择器里出现的模型，搜索、只看已启用、全开全关；改完点**保存**（失败会保留草稿）。
   - **设置**：启用开关、输入框积分开关、刷新间隔。
3. 在模型选择器里选一个 QuWork 模型即可对话。

## 数据来源

| 数据 | 位置 |
| --- | --- |
| 登录态（`llmToken`、账号、积分） | `%APPDATA%\qurwork-desktop\qurwork-desktop.sqlite` 的 `auth_session.session_json` |
| 签到用的平台令牌（`accessToken`） | 同上，与 `llmToken` 不是同一个：签到走账号接口，对话走网关 |
| 模型目录（含 `compat`） | `%APPDATA%\qurwork-desktop\qurwork-model-config-cache.json` |
| 网关地址 | 同上文件的 `baseURL`，其次 `quwork-api-endpoint-config-cache.json`，最后内置默认值 |
| 账号接口基址 | `https://llm.rrzu.com`（客户端 `config/app.config.js` 的 `api.baseUrl.prod`） |

签到请求：`GET /api/user/daily-reward/status` 读状态、`POST /api/user/daily-reward/claim` 领取；已领取时后者返回 `success:false`，插件据此显示「今日已签到」，不会当成失败。

插件只读这些文件，不写回、不修改 QuWork 的任何数据。

## 限制

- 只读取本机已登录的会话；登录过期后需要在 QuWork 客户端重新登录。
- QuWork 的网关地址以客户端缓存为准；缓存缺失时用内置默认值。
- 网关不可达时目录回退到本地缓存，插件仍可显示账号与积分。

## 许可

MIT
