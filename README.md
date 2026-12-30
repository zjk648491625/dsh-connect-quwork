# dsh-connect-quwork

Bring the models of the **locally signed-in QuWork client** into DeepSeek Harness: zero configuration, a direct connection to the QuWork gateway, a dynamic model catalog, and the points balance beside the composer.

**Nothing to configure, and QuWork does not have to be running.** The plugin reads the sign-in the client already stored under `%APPDATA%\qurwork-desktop` and calls QuWork's OpenAI-compatible gateway with its `llmToken`.

## What it does

| Capability | Detail |
| --- | --- |
| Model catalog | The 13 chat models from the client cache, reconciled against the gateway's `/v1/models`; when the gateway is unreachable it falls back to the local catalog and the plugin still works |
| Model access | Registered as provider `quwork` over standard `openai-completions`, with reasoning models and tools |
| Image input | Models with `multimodal` declare `input: ["text","image"]`; the host attachment service is passed to PiAiAdapter lazily via `resolveAttachments` / `resolveImageAccess`, and images travel to the QuWork gateway as standard OpenAI multimodal content |
| Points balance | `points_entitlement.total_points`, the quota, and the request count |
| Daily check-in | Claims the daily points through the QuWork account API; an already-claimed day is treated as idempotent, not as a failure |
| Composer points | When the session is on a QuWork model, a points pill appears beside the composer; it opens a card with the account and the balance |
| Settings page | A **QuWork** tab in the DSH settings window: Overview / Models / Settings |
| Model picker | Per-row checkboxes, search, enabled-only, enable-all/disable-all; saving refreshes the host's model picker immediately |

## Install

While the plugin is not on npm, install it from a local path:

```bash
dsh plugin install file:D:/path/to/dsh-connect-quwork
```

Or point a profile's `package.json` at the directory:

```json
npx dsh plugin add @zjk01/dsh-connect-quwork
```

Then enable `include:llm-quwork` in the plugin manager and refresh the page (press `Ctrl+R` once).

## Use

1. Sign in to the QuWork client once. The plugin reads the stored sign-in; it never signs in for you.
2. Open DSH settings → **QuWork**:
   - **Overview**: the account and the points balance, both foldable; the buttons are check in, connectivity self-test, and open settings.
   - **Models**: check the models the picker should offer, with search, enabled-only and enable/disable all; press **Save** (a failed save keeps the draft).
   - **Settings**: the enable switch, the composer-points switch, and the refresh interval.
3. Pick a QuWork model in the model picker and chat.

## Where the data comes from

| Data | Location |
| --- | --- |
| Sign-in (`llmToken`, account, points) | `%APPDATA%\qurwork-desktop\qurwork-desktop.sqlite`, table `auth_session`, column `session_json` |
| Platform token for check-in (`accessToken`) | The same row. It is **not** `llmToken`: check-in goes to the account API, chat goes to the gateway |
| Model catalog (including `compat`) | `%APPDATA%\qurwork-desktop\qurwork-model-config-cache.json` |
| Gateway address | `baseURL` from the same file, then `quwork-api-endpoint-config-cache.json`, then a built-in default |
| Account API origin | `https://llm.rrzu.com` (the client's `config/app.config.js`, `api.baseUrl.prod`) |

Check-in calls `GET /api/user/daily-reward/status` and `POST /api/user/daily-reward/claim`. Once the day is claimed the latter answers `success: false`, which the plugin renders as "checked in today" rather than an error.

The plugin only reads these files: it never writes back and never modifies QuWork's own data.

## Limits

- It reads the locally signed-in session only; when that session expires, sign in again in the QuWork client.
- The gateway address follows the client cache, with a built-in default when the cache is missing.
- When the gateway is unreachable the catalog falls back to the local cache; the account and points still render.

## License

MIT
