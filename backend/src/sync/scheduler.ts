import { listSyncState } from "../data/sync";
import { getSettings } from "../data/settings";
import { purgeExpiredSessions } from "../data/sessions";
import { buildConnectors } from "./mock";
import { syncChannel, type SyncOutcome } from "./engine";

const connectors = buildConnectors();

export const connectorFor = (channel: string) =>
  connectors.find((c) => c.channel === channel);

export const allConnectors = () => connectors;

/** Runs every enabled channel once. Channels held by another instance skip. */
export async function syncAll(
  trigger: "manual" | "scheduled" | "startup",
  only?: string,
): Promise<SyncOutcome[]> {
  const state = await listSyncState();
  const results: SyncOutcome[] = [];

  for (const channel of state) {
    if (only && channel.channel !== only) continue;
    const connector = connectorFor(channel.channel);
    if (!connector) continue;
    if (!channel.enabled) {
      results.push({ channel: channel.channel, status: "skipped", created: 0, updated: 0,
                     skipped: 0, pages: 0, reason: "Channel sync is turned off." });
      continue;
    }
    results.push(await syncChannel(connector, trigger, channel.cursor));
  }
  return results;
}

let timer: NodeJS.Timeout | undefined;

/**
 * Re-reads the interval from settings on every tick, so changing it in the
 * admin panel takes effect without a restart. The per-channel lease means
 * running this on several instances is safe.
 */
export function startScheduler(log = console.log): void {
  const tick = async () => {
    try {
      const { syncIntervalMinutes } = await getSettings();
      if (syncIntervalMinutes > 0) {
        const results = await syncAll("scheduled");
        const worked = results.filter((r) => r.status === "ok");
        if (worked.some((r) => r.created || r.updated)) {
          log(`[sync] ${worked.map((r) => `${r.channel}:+${r.created}/~${r.updated}`).join(" ")}`);
        }
      }
      await purgeExpiredSessions();
    } catch (error) {
      console.error("[sync] scheduled pass failed:", (error as Error).message);
    } finally {
      const { syncIntervalMinutes } = await getSettings().catch(() => ({ syncIntervalMinutes: 15 }));
      const delay = Math.max(syncIntervalMinutes, 1) * 60_000;
      timer = setTimeout(tick, delay);
      timer.unref();
    }
  };
  timer = setTimeout(tick, 10_000);
  timer.unref();
}

export const stopScheduler = () => { if (timer) clearTimeout(timer); };
