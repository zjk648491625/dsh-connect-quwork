/**
 * Filesystem locations the plugin reads.
 *
 * Everything resolves lazily so the plugin still mounts on a machine where the
 * QuWork client was never installed — the failure then surfaces as a status
 * message instead of a crash at load time.
 *
 * @module dsh-connect-quwork/paths
 */

import { homedir } from "node:os";
import { join } from "node:path";

/** Root of the QuWork client's roaming data. */
export function quworkHome() {
	const appData = process.env.APPDATA;
	if (appData) return join(appData, "qurwork-desktop");
	return join(homedir(), ".config", "qurwork-desktop");
}

/**
 * The client's SQLite database.
 *
 * Holds the signed-in session: the gateway token, the account identity and the
 * points balance. The token is stored in the clear, so no OS keychain call and
 * no password prompt is involved.
 */
export function quworkDatabasePath() {
	return join(quworkHome(), "qurwork-desktop.sqlite");
}

/** Cached model configuration written by the client. */
export function modelConfigPath() {
	return join(quworkHome(), "qurwork-model-config-cache.json");
}

/** Cached gateway endpoint configuration. */
export function endpointConfigPath() {
	return join(quworkHome(), "quwork-api-endpoint-config-cache.json");
}

/** Root of the DSH home directory. */
export function dshHome() {
	return process.env.DSH_HOME ?? join(homedir(), ".dsh");
}

/** Directory this plugin owns for its own state files. */
export function stateDir() {
	return join(dshHome(), "state", "dsh-connect-quwork");
}
