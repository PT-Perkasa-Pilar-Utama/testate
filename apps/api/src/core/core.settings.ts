/**
 * The settings `testate-core.toml` owns: Monitor's interval and retention, and Netguard's deny
 * list (decision log Q2). The file is the only source, so a key it leaves out means the product's
 * default: removing `deny = []` puts loopback back on the deny list. Only values the store holds
 * differently are written, so a second boot with the same file writes nothing. Run before the adapters sync: a database on the
 * same host is refused by the default deny list until the file's list replaces it.
 */
import type { Settings } from "@testate/shared";

import type { RequestMeta } from "../lib/http/auth.ts";
import { SETTINGS_DEFAULTS } from "../modules/settings/settings.service.ts";
import type { SettingsService } from "../modules/settings/settings.service.ts";
import type { CoreConfig } from "./core.config.ts";

type SettingsPatch = Parameters<SettingsService["update"]>[1];

const META: RequestMeta = { ip: null, user_agent: "testate-core", request_id: null };

/** What the file changes, and the keys it changes, for the audit row and the boot log. */
type SettingsChange = { patch: SettingsPatch; keys: string[] };

function patchOf(current: Settings, config: CoreConfig): SettingsChange {
  const patch: SettingsPatch = {};
  const keys: string[] = [];
  const interval =
    config.monitor.interval_seconds ?? SETTINGS_DEFAULTS.limits.monitor_interval_seconds;
  if (interval !== current.limits.monitor_interval_seconds) {
    patch.limits = { monitor_interval_seconds: interval };
    keys.push("limits.monitor_interval_seconds");
  }
  const days = config.monitor.samples_days ?? SETTINGS_DEFAULTS.retention.monitor_days;
  if (days !== current.retention.monitor_days) {
    patch.retention = { monitor_days: days };
    keys.push("retention.monitor_days");
  }
  const deny = config.network.deny ?? SETTINGS_DEFAULTS.netguard.deny;
  if (!Bun.deepEquals(deny, current.netguard.deny)) {
    patch.netguard = { deny };
    keys.push("netguard.deny");
  }
  return { patch, keys };
}

/** Returns the keys it wrote; none when the store already says what the file says. */
export async function syncCoreSettings(
  settings: Pick<SettingsService, "get" | "update">,
  config: CoreConfig
): Promise<string[]> {
  const { patch, keys } = patchOf(await settings.get(), config);
  if (keys.length > 0) await settings.update(null, patch, META);
  return keys;
}
