import type { z } from "zod";
import type { Queryable } from "@/lib/db/core";
import { applyMapping, detectKind, normalizeText, parseCsv, parseOfx, type CsvMapping } from "@/lib/banking/parse";
import { statementFacts } from "@/lib/banking/facts";
import { importInput } from "./banking";

/**
 * Before a statement goes in: does this file belong to the account that was picked? A statement in
 * the wrong account, or beside a feed that already brings the same money in, counts it twice.
 *   stop  the person has to confirm before importing
 *   info  worth a look; nothing to confirm
 */
export type StatementWarning = {
  key: "connected" | "number" | "balance" | "overlap" | "gap";
  tone: "stop" | "info";
  title: string;
  detail: string;
  /** the account the file looks like it's from */
  suggested?: { id: string; name: string };
};

type Acct = { id: string; name: string; account_type: string; bank_id: string | null; mask: string | null; feed: string | null; feed_from: string | null; last_line: string | null };

const money = (c: number) => (c < 0 ? "-" : "") + (Math.abs(c) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const day = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const addDays = (s: string, n: number) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const GAP_DAYS = 8;

/** the account's last four: what its bank said, else four digits in its name that aren't a year */
const last4Of = (a: Acct) => a.mask ?? [...a.name.matchAll(/(?<!\d)\d{4}(?!\d)/g)].map((m) => m[0]).find((d) => !/^(19|20)/.test(d)) ?? null;

export async function checkStatement(db: Queryable, companyId: string, raw: z.input<typeof importInput>): Promise<StatementWarning[]> {
  const input = importInput.parse(raw);
  const isCsv = detectKind(input.text, input.fileName) === "csv";
  if (isCsv && !input.mapping) return [];
  const rows = isCsv ? parseCsv(input.text) : null;
  const mapping = (input.mapping ?? null) as CsvMapping | null;
  const parsed = rows ? applyMapping(rows, mapping!) : parseOfx(input.text);
  if (!parsed.lines.length || parsed.lines.length > 5000) return []; // the import itself explains these
  const facts = statementFacts(input.text, rows, mapping, parsed);

  const accounts = (await db.query<Acct>(
    `select a.id, a.name, a.account_type, b.id as bank_id, b.mask, c.institution_name as feed,
            (select min(f.posted_date)::text from bank_feed_txns f where f.bank_account_id = b.id and f.import_job_id is null) as feed_from,
            (select max(f.posted_date)::text from bank_feed_txns f where f.bank_account_id = b.id) as last_line
       from accounts a left join bank_accounts b on b.account_id = a.id left join bank_connections c on c.id = b.connection_id
      where a.company_id = $1 and a.is_active and a.account_type in ('bank','credit_card')`,
    [companyId],
  )).rows;
  const picked = accounts.find((a) => a.id === input.accountId);
  if (!picked) return [];
  const others = accounts.filter((a) => a.id !== picked.id);
  const out: StatementWarning[] = [];

  // the account fills itself. A file that ends before its feed begins is older history, and welcome.
  if (picked.feed && picked.feed_from && facts.lastDate >= picked.feed_from) {
    out.push({
      key: "connected", tone: "stop", title: `${picked.name} already fills itself from ${picked.feed}`,
      detail: `Its feed covers these dates, so a file here can count the same money twice. If this statement is for the bank account the money is paid into, choose that account instead.`,
    });
  }

  // the number printed in the file
  const mine = last4Of(picked);
  const byNumber = facts.last4 ? others.filter((a) => last4Of(a) === facts.last4) : [];
  if (facts.last4 && mine !== facts.last4 && (mine || byNumber.length === 1)) {
    const s = byNumber.length === 1 ? byNumber[0] : null;
    out.push({
      key: "number", tone: "stop", title: s ? `This file looks like it’s for ${s.name}` : `This file is for a different account number`,
      detail: `The file is for the account ending ${facts.last4}. ${mine ? `${picked.name} ends ${mine}.` : `That’s ${s!.name}.`}`,
      ...(s ? { suggested: { id: s.id, name: s.name } } : {}),
    });
  }

  // lines another account already has
  const keys = [...new Set(parsed.lines.map((l) => `${l.date}|${l.amountCents}|${normalizeText(l.description)}`))];
  const have = (await db.query<{ account_id: string; n: number }>(
    `select b.account_id, count(distinct f.posted_date::text || '|' || f.amount_cents || '|' || upper(regexp_replace(trim(f.description), '\\s+', ' ', 'g')))::int as n
       from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id
      where f.company_id = $1 and f.status <> 'excluded' and f.posted_date between $2::date and $3::date
        and f.posted_date::text || '|' || f.amount_cents || '|' || upper(regexp_replace(trim(f.description), '\\s+', ' ', 'g')) = any($4::text[])
      group by b.account_id`,
    [companyId, facts.firstDate, facts.lastDate, keys],
  )).rows;
  const here = have.find((h) => h.account_id === picked.id)?.n ?? 0;
  const best = have.filter((h) => h.account_id !== picked.id).sort((a, b) => b.n - a.n)[0];
  const bestAcct = best && others.find((a) => a.id === best.account_id);
  if (bestAcct && best.n >= 3 && best.n >= keys.length / 2 && best.n > here) {
    out.push({
      key: "overlap", tone: "stop", title: `${bestAcct.name} already has these lines`,
      detail: `${best.n} of the ${keys.length} different lines in this file are already in ${bestAcct.name}, so importing them into ${picked.name} would count them twice.`,
      suggested: { id: bestAcct.id, name: bestAcct.name },
    });
  }

  // the running balance: which account stood at the file's opening balance the day before it starts?
  let continues = false;
  if (facts.openingCents && picked.account_type === "bank") {
    const banks = accounts.filter((a) => a.account_type === "bank");
    const stood = new Map((await db.query<{ id: string; cents: string }>(
      `select a.id, (coalesce((select sum(l.debit_cents - l.credit_cents) from ledger_entries l where l.account_id = a.id and l.txn_date < $2::date), 0)
                   + coalesce((select sum(f.amount_cents) from bank_feed_txns f join bank_accounts b on b.id = f.bank_account_id
                                where b.account_id = a.id and f.status = 'for_review' and f.posted_date < $2::date), 0))::bigint as cents
         from accounts a where a.id = any($1::uuid[])`,
      [banks.map((a) => a.id), facts.firstDate],
    )).rows.map((r) => [r.id, Number(r.cents)]));
    continues = stood.get(picked.id) === facts.openingCents;
    const match = banks.filter((a) => a.id !== picked.id && stood.get(a.id) === facts.openingCents);
    if (!continues && match.length === 1) {
      out.push({
        key: "balance", tone: "stop", title: `This file picks up where ${match[0].name} left off`,
        detail: `It starts from a balance of ${money(facts.openingCents)}. On ${day(addDays(facts.firstDate, -1))} your books have ${money(facts.openingCents)} in ${match[0].name}, and ${money(stood.get(picked.id) ?? 0)} in ${picked.name}.`,
        suggested: { id: match[0].id, name: match[0].name },
      });
    }
  }

  if (!out.length && !continues && picked.last_line && addDays(picked.last_line, GAP_DAYS) < facts.firstDate) {
    out.push({
      key: "gap", tone: "info", title: "There may be days missing",
      detail: `The last line in ${picked.name} is ${day(picked.last_line)}, and this file starts ${day(facts.firstDate)}. If there was anything in between, download a longer date range.`,
    });
  }
  return out;
}
