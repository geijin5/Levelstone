/**
 * Clean up bank lines on a self-hosted server: move a statement uploaded into the wrong account,
 * remove duplicates, record transfers. See src/lib/maintenance/square-cleanup.ts for what it does.
 * A dry run unless --apply is given. Built into the Docker image as scripts/bank-cleanup.js:
 *
 *   docker compose exec app node scripts/bank-cleanup.js --account "Square" --move-file "all-activity.csv" --to "Square Checking"
 *   docker compose exec app node scripts/bank-cleanup.js ... --apply
 *
 * Square sales paid straight into another account, filed there as sales the Square feed already has:
 *   docker compose exec app node scripts/bank-cleanup.js --payouts-in "Square Checking" --from "Square" [--apply]
 *
 * Splitting a second statement out of the feed's account, renaming first, and turning Square payouts
 * everywhere into transfers from the feed's account:
 *   ... --account "Square" --move-file "all-activity (1).csv" --to "Downtown" --restore-excluded
 *       --rename "Square Checking=Food Truck" --payouts-from "Square" [--apply]
 *
 * Matching an account's balance to its statement (restores lines wrongly excluded as copies of an
 * earlier upload of the same file, and enters the opening balance from its Balance column):
 *   ... --fix-balance "Downtown" --from-file "all-activity (1).csv" [--apply]
 *
 * Square Loans (deposits filed as borrowed money; what Square kept from sales recorded as repayments
 * and the loan's fee):
 *   ... --square-loans "Square" [--apply]
 *
 * Re-filing money in (owner's own Venmo transfers as Owner investment, with a rule for new ones):
 *   ... --refile "Downtown" --matching "Venmo" --to "Owner investment" [--apply]
 *
 * Options: --company "<name>" when the server has more than one business; --closing-password "<pw>"
 * when the books are closed for some of these dates.
 */
import pg from "pg";
import type { Db, Queryable } from "@/lib/db/core";
import { runBalanceFix, runCleanup, runPayoutTransfers, runRefile, runSquareLoans } from "@/lib/maintenance/square-cleanup";

function args(name: string): string[] {
  return process.argv.flatMap((a, i) => (a === `--${name}` && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? [process.argv[i + 1]] : []));
}
function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : null;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL isn't set. Run this inside the app container: docker compose exec app node scripts/bank-cleanup.js ...");
  const account = arg("account"), moveFile = arg("move-file"), to = arg("to"), payoutsIn = arg("payouts-in"), from = arg("from");
  const fixBalance = arg("fix-balance"), fromFile = arg("from-file"), squareLoans = arg("square-loans"), refile = arg("refile"), matching = arg("matching");
  if (!(account && moveFile && to) && !(payoutsIn && from) && !(fixBalance && fromFile) && !squareLoans && !(refile && matching && to)) {
    throw new Error('Usage: node scripts/bank-cleanup.js --account "Square" --move-file "all-activity.csv" --to "Square Checking" [--apply]\n   or: node scripts/bank-cleanup.js --payouts-in "Square Checking" --from "Square" [--apply]\n   or: node scripts/bank-cleanup.js --fix-balance "Downtown" --from-file "all-activity (1).csv" [--apply]\n   or: node scripts/bank-cleanup.js --square-loans "Square" [--apply]\n   or: node scripts/bank-cleanup.js --refile "Downtown" --matching "Venmo" --to "Owner investment" [--apply]');
  }

  // the same type handling as the app (src/lib/db/core.ts): dates stay "YYYY-MM-DD", bigints are numbers
  const parsers = new Map<number, (v: string) => unknown>([[1082, (v) => v], [20, (v) => Number(v)]]);
  const pool = new pg.Pool({
    connectionString: url, max: 2,
    types: { getTypeParser: ((oid: number, format?: "text" | "binary") => parsers.get(oid) ?? pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser },
  });
  const wrap = (c: { query: (s: string, p?: unknown[]) => Promise<{ rows: unknown[] }> }): Queryable => ({
    query: async <T,>(sql: string, params?: unknown[]) => ({ rows: (await c.query(sql, params)).rows as T[] }),
  });
  const db: Db = {
    ...wrap(pool),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const out = await fn(wrap(client));
        await client.query("commit");
        return out;
      } catch (e) {
        await client.query("rollback").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
  };
  try {
    const common = { companyName: arg("company"), apply: process.argv.includes("--apply"), closingPassword: arg("closing-password") };
    if (refile && matching && to) await runRefile(db, { ...common, account: refile, matching, to });
    else if (squareLoans) await runSquareLoans(db, { ...common, feed: squareLoans });
    else if (fixBalance && fromFile) await runBalanceFix(db, { ...common, account: fixBalance, file: fromFile });
    else if (payoutsIn && from) await runPayoutTransfers(db, { ...common, payoutsIn, from });
    else {
      const renames = args("rename").map((r) => {
        const [from, to] = r.split("=").map((x) => x.trim());
        if (!from || !to) throw new Error(`--rename takes "Old name=New name", not "${r}"`);
        return { from, to };
      });
      await runCleanup(db, { ...common, account: account!, moveFile: moveFile!, to: to!, renames, restoreExcluded: process.argv.includes("--restore-excluded"), payoutsFrom: arg("payouts-from") });
    }
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(`\nStopped, nothing was changed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
