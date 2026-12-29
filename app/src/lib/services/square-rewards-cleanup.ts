import "server-only";
import type { BaseDb } from "@/lib/db/core";
import { SquareError, squareStock, squareRewardsUndo, type SquareRewardsUndoApi } from "@/lib/banking/square";
import { liveToken } from "./square-feed";

/**
 * The rewards club was taken out (migration 0044). This takes back out of Square what it wrote there:
 * the "Rewards:" line in customers' notes (the rest of each note stays), the "Rewards: treat ready"
 * group and the hidden Rewards profile field. Each item is done once; a customer or group that's
 * already gone counts as done. An item that keeps failing is given up after 20 tries.
 */
export async function cleanUpSquareRewards(base: BaseDb, api: SquareRewardsUndoApi = squareRewardsUndo): Promise<{ done: number; failures: number }> {
  const rows = (await base.query<{ id: string; connection_id: string; kind: "note" | "group" | "field"; ref: string; access_token_enc: string | null }>(
    `select r.id::text, r.connection_id, r.kind, r.ref, s.access_token_enc from square_rewards_cleanup r
       join bank_connections c on c.id = r.connection_id and c.status <> 'disconnected'
       left join bank_connection_secrets s on s.connection_id = r.connection_id
      order by r.id limit 100`)).rows;
  let done = 0, failures = 0;
  const tokens = new Map<string, string>();
  for (const r of rows) {
    try {
      let token = tokens.get(r.connection_id);
      if (!token) { token = await liveToken(base, r.connection_id, r.access_token_enc, { refresh: (t) => (api.refresh ?? squareStock.refresh)(t) }); tokens.set(r.connection_id, token); }
      if (r.kind === "note") await api.removeNoteLine(token, r.ref);
      else if (r.kind === "group") await api.deleteGroup(token, r.ref);
      else await api.deleteField(token, r.ref);
      await base.query(`delete from square_rewards_cleanup where id = $1`, [r.id]);
      done++;
    } catch (e) {
      if (e instanceof SquareError && e.status === 404) { await base.query(`delete from square_rewards_cleanup where id = $1`, [r.id]); done++; continue; }
      failures++;
      console.error(`square rewards clean-up ${r.kind} ${r.ref}: ${(e as Error).message}`);
      await base.query(`delete from square_rewards_cleanup where id = $1 and tries >= 19`, [r.id]);
      await base.query(`update square_rewards_cleanup set tries = tries + 1 where id = $1`, [r.id]);
    }
  }
  // the connections that were disconnected can't be cleaned: nothing to do with them
  await base.query(`delete from square_rewards_cleanup r using bank_connections c where c.id = r.connection_id and c.status = 'disconnected'`);
  return { done, failures };
}
