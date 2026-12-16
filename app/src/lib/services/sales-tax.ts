import { z } from "zod";
import type { Db, Queryable } from "@/lib/db/core";
import { toScaled } from "@/lib/ledger/post";
import { pct, taxBase, taxOn } from "@/lib/tax-math";
import { createJournalEntry, type Override } from "./accounting";
import { UserError } from "./lists";

/**
 * Sales tax (S41, S42). Off until a company turns it on in Settings, Sales tax.
 *
 * Setup: an agency is who you file with (a state's revenue department, a city); each has its own
 * liability account, "<agency> sales tax payable". An agency has one or more rates. What a sale is
 * charged at is a "tax rate" on the form: one agency rate on its own, or a combined rate (state plus
 * county, say) made of several. Every rate made gets a matching choice of the same name, so a
 * one-agency business never has to think about combined rates.
 *
 * Charging: the lines marked taxable, less their share of any discount (and shipping, if the
 * company taxes it), times each rate in the choice, each rounded to the cent. Each part is credited
 * to its agency's liability account with ledger_entries.tax_rate_id set, so the report can say
 * what was collected for each agency and each rate. An exempt customer pays none.
 *
 * Paying: a journal entry from the bank account to the agency's liability account, marked with the
 * agency and period. Money taken off the liability any other way (a bank line filed to it) counts
 * as paid too, because what's owed is read from the account.
 */

export { pct, taxBase, taxOn };
const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");

// ---------------------------------------------------------------------------
// settings
// ---------------------------------------------------------------------------

export const salesTaxSettingsInput = z.object({
  enabled: z.boolean(),
  /** the rate a new sale starts with, unless the customer has their own */
  defaultCodeId: uuid.nullable().default(null),
  /** some states tax shipping charged to customers; most don't when it's stated separately */
  taxShipping: z.boolean().default(false),
});
export type SalesTaxSettings = z.output<typeof salesTaxSettingsInput>;
const OFF: SalesTaxSettings = { enabled: false, defaultCodeId: null, taxShipping: false };

export function salesTaxOf(settings: Record<string, unknown> | null | undefined): SalesTaxSettings {
  const r = salesTaxSettingsInput.safeParse(settings?.sales_tax);
  return r.success ? r.data : OFF;
}

export async function getSalesTaxSettings(db: Queryable, companyId: string): Promise<SalesTaxSettings> {
  const r = await db.query<{ settings: Record<string, unknown> }>(`select settings from companies where id = $1`, [companyId]);
  return salesTaxOf(r.rows[0]?.settings);
}

/** admins only: the companies row is admin-only to change */
export async function setSalesTaxSettings(db: Queryable, companyId: string, raw: z.input<typeof salesTaxSettingsInput>): Promise<SalesTaxSettings> {
  const s = salesTaxSettingsInput.parse(raw);
  if (s.defaultCodeId) {
    const ok = await db.query(`select 1 from tax_codes where id = $1 and company_id = $2 and is_active`, [s.defaultCodeId, companyId]);
    if (!ok.rows.length) throw new UserError("Choose a rate from your list", "defaultCodeId");
  }
  if (s.enabled) {
    const any = await db.query(`select 1 from tax_codes where company_id = $1 and is_active limit 1`, [companyId]);
    if (!any.rows.length) throw new UserError("Add an agency and its rate first, then turn sales tax on.", "enabled");
  }
  const r = await db.query(`update companies set settings = settings || jsonb_build_object('sales_tax', $2::jsonb) where id = $1 returning id`, [companyId, JSON.stringify(s)]);
  if (!r.rows.length) throw new UserError("Only an admin can turn sales tax on or off.");
  return s;
}

// ---------------------------------------------------------------------------
// setup: agencies, rates, combined rates
// ---------------------------------------------------------------------------

export const FREQUENCIES = { monthly: "Monthly", quarterly: "Quarterly", semiannual: "Twice a year", annual: "Yearly" } as const;
export type Frequency = keyof typeof FREQUENCIES;

export type TaxRateRow = { id: string; name: string; percent: string; active: boolean };
export type AgencyRow = { id: string; name: string; frequency: Frequency; startDate: string; accountId: string; account: string; active: boolean; rates: TaxRateRow[] };
export type TaxCodeRow = { id: string; name: string; active: boolean; percent: string; parts: { rateId: string; name: string; agency: string; percent: string }[] };
export type TaxSetup = { agencies: AgencyRow[]; codes: TaxCodeRow[] };


export async function taxSetup(db: Queryable, companyId: string): Promise<TaxSetup> {
  const [ag, rates, parts, codes] = await Promise.all([
    db.query<{ id: string; name: string; filing_frequency: Frequency; start_date: string; liability_account_id: string; account: string; is_active: boolean }>(
      `select g.id, g.name, g.filing_frequency, g.start_date::text, g.liability_account_id, a.name as account, g.is_active
         from tax_agencies g join accounts a on a.id = g.liability_account_id where g.company_id = $1 order by g.is_active desc, lower(g.name)`, [companyId]),
    db.query<{ id: string; agency_id: string; name: string; rate_percent: string; is_active: boolean }>(
      `select id, agency_id, name, rate_percent::text, is_active from tax_rates where company_id = $1 order by is_active desc, lower(name)`, [companyId]),
    db.query<{ tax_code_id: string; tax_rate_id: string; name: string; agency: string; rate_percent: string }>(
      `select cr.tax_code_id, cr.tax_rate_id, r.name, g.name as agency, r.rate_percent::text
         from tax_code_rates cr join tax_rates r on r.id = cr.tax_rate_id join tax_agencies g on g.id = r.agency_id
        where cr.company_id = $1 order by lower(g.name), lower(r.name)`, [companyId]),
    db.query<{ id: string; name: string; is_active: boolean }>(`select id, name, is_active from tax_codes where company_id = $1 order by is_active desc, lower(name)`, [companyId]),
  ]);
  return {
    agencies: ag.rows.map((g) => ({
      id: g.id, name: g.name, frequency: g.filing_frequency, startDate: g.start_date, accountId: g.liability_account_id, account: g.account, active: g.is_active,
      rates: rates.rows.filter((r) => r.agency_id === g.id).map((r) => ({ id: r.id, name: r.name, percent: pct(r.rate_percent), active: r.is_active })),
    })),
    codes: codes.rows.map((c) => {
      const mine = parts.rows.filter((p) => p.tax_code_id === c.id);
      return {
        id: c.id, name: c.name, active: c.is_active,
        percent: pct(mine.reduce((s, p) => s + Number(toScaled(Number(p.rate_percent).toFixed(4))), 0) / 10_000),
        parts: mine.map((p) => ({ rateId: p.tax_rate_id, name: p.name, agency: p.agency, percent: pct(p.rate_percent) })),
      };
    }),
  };
}

export type TaxChoice = { id: string; name: string; percent: string; parts: string[] };
/** the choices on a sales form: active rates, their total percent, and each part's percent (for the preview's rounding) */
export async function taxChoices(db: Queryable, companyId: string): Promise<TaxChoice[]> {
  return (await taxSetup(db, companyId)).codes.filter((c) => c.active && c.parts.length).map((c) => ({ id: c.id, name: c.name, percent: c.percent, parts: c.parts.map((p) => p.percent) }));
}

const name = (what: string) => z.string().trim().min(1, `Enter a name for the ${what}`).max(100, "Keep it under 100 characters");
export const agencyInput = z.object({
  name: name("agency"),
  frequency: z.enum(Object.keys(FREQUENCIES) as [Frequency], { message: "Choose how often you file" }),
  startDate: isoDate,
});
const percentText = z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(/%$/, "").trim())
  .refine((v) => /^\d{1,2}(\.\d{1,4})?$/.test(v), "Enter a percent like 6 or 7.25, up to 4 decimals");
export const rateInput = z.object({ agencyId: uuid, name: name("rate"), percent: percentText });
export const codeInput = z.object({ name: name("combined rate"), rateIds: z.array(uuid).min(1, "Choose at least one rate").max(10) });

/** a new agency gets its own liability account; renaming it renames the account */
export async function saveAgency(db: Pick<Db, "transaction">, companyId: string, id: string | null, raw: z.input<typeof agencyInput>): Promise<string> {
  const i = agencyInput.parse(raw);
  const account = `${i.name} sales tax payable`.slice(0, 100);
  return db.transaction(async (tx) => {
    try {
      const taken = await tx.query(`select 1 from tax_agencies where company_id = $1 and name = $2 and id is distinct from $3`, [companyId, i.name, id]);
      if (taken.rows.length) throw new UserError("You already have an agency with that name", "name");
      if (id) {
        const r = await tx.query<{ liability_account_id: string }>(
          `update tax_agencies set name = $3, filing_frequency = $4, start_date = $5 where id = $1 and company_id = $2 returning liability_account_id`,
          [id, companyId, i.name, i.frequency, i.startDate],
        );
        if (!r.rows[0]) throw new UserError("That agency no longer exists");
        await tx.query(`update accounts set name = $2 where id = $1 and not exists (select 1 from accounts o where o.company_id = $3 and o.parent_id is null and o.name = $2 and o.id <> $1)`,
          [r.rows[0].liability_account_id, account, companyId]);
        return id;
      }
      const a = await tx.query<{ id: string }>(
        `insert into accounts (company_id, name, account_type, detail_type, system_role, description)
         values ($1,$2,'other_current_liability','Sales tax payable','sales_tax_payable',$3) returning id`,
        [companyId, account, `Sales tax collected for ${i.name} and not paid yet`.slice(0, 500)],
      );
      const g = await tx.query<{ id: string }>(
        `insert into tax_agencies (company_id, name, liability_account_id, filing_frequency, start_date) values ($1,$2,$3,$4,$5) returning id`,
        [companyId, i.name, a.rows[0].id, i.frequency, i.startDate],
      );
      return g.rows[0].id;
    } catch (e) {
      const m = String((e as Error)?.message);
      if (m.includes("tax_agencies_company_id_name_key")) throw new UserError("You already have an agency with that name", "name");
      if (m.includes("accounts_company_id_parent_id_name_key")) throw new UserError(`An account called “${account}” already exists. Give the agency another name, or rename that account.`, "name");
      throw e;
    }
  });
}

/**
 * A rate under an agency. A new one also becomes a choice on sales forms, under the same name,
 * unless a choice by that name exists. Changing a percent changes it for sales saved from now on;
 * sales already saved keep the tax they were charged until they're edited.
 */
export async function saveRate(db: Pick<Db, "transaction">, companyId: string, id: string | null, raw: z.input<typeof rateInput>): Promise<string> {
  const i = rateInput.parse(raw);
  return db.transaction(async (tx) => {
    try {
      const ag = await tx.query(`select 1 from tax_agencies where id = $1 and company_id = $2`, [i.agencyId, companyId]);
      if (!ag.rows.length) throw new UserError("That agency no longer exists");
      if (id) {
        const r = await tx.query(`update tax_rates set name = $3, rate_percent = $4 where id = $1 and company_id = $2 and agency_id = $5 returning id`, [id, companyId, i.name, i.percent, i.agencyId]);
        if (!r.rows.length) throw new UserError("That rate no longer exists");
        return id;
      }
      const r = await tx.query<{ id: string }>(`insert into tax_rates (company_id, agency_id, name, rate_percent) values ($1,$2,$3,$4) returning id`, [companyId, i.agencyId, i.name, i.percent]);
      const code = await tx.query<{ id: string }>(`insert into tax_codes (company_id, name) values ($1,$2) on conflict (company_id, name) do nothing returning id`, [companyId, i.name]);
      if (code.rows[0]) await tx.query(`insert into tax_code_rates (company_id, tax_code_id, tax_rate_id) values ($1,$2,$3)`, [companyId, code.rows[0].id, r.rows[0].id]);
      return r.rows[0].id;
    } catch (e) {
      if (String((e as Error)?.message).includes("tax_rates_agency_name")) throw new UserError("This agency already has a rate with that name", "name");
      throw e;
    }
  });
}

/** a combined rate: several agencies' rates charged together, such as state plus county */
export async function saveCode(db: Pick<Db, "transaction">, companyId: string, id: string | null, raw: z.input<typeof codeInput>): Promise<string> {
  const i = codeInput.parse(raw);
  const ids = [...new Set(i.rateIds)];
  return db.transaction(async (tx) => {
    try {
      const found = await tx.query(`select 1 from tax_rates where company_id = $1 and id = any($2::uuid[]) and is_active`, [companyId, ids]);
      if (found.rows.length !== ids.length) throw new UserError("Choose rates from your list", "rateIds");
      let codeId = id;
      if (codeId) {
        const r = await tx.query(`update tax_codes set name = $3 where id = $1 and company_id = $2 returning id`, [codeId, companyId, i.name]);
        if (!r.rows.length) throw new UserError("That rate no longer exists");
        await tx.query(`delete from tax_code_rates where tax_code_id = $1 and not tax_rate_id = any($2::uuid[])`, [codeId, ids]);
      } else {
        codeId = (await tx.query<{ id: string }>(`insert into tax_codes (company_id, name) values ($1,$2) returning id`, [companyId, i.name])).rows[0].id;
      }
      for (const r of ids) await tx.query(`insert into tax_code_rates (company_id, tax_code_id, tax_rate_id) values ($1,$2,$3) on conflict do nothing`, [companyId, codeId, r]);
      return codeId;
    } catch (e) {
      if (String((e as Error)?.message).includes("tax_codes_company_id_name_key")) throw new UserError("You already have a rate with that name", "name");
      throw e;
    }
  });
}

/** setup rows are never deleted once sales use them; they're turned off and stay in the reports */
export async function setTaxActive(db: Queryable, companyId: string, kind: "agency" | "rate" | "code", id: string, active: boolean) {
  const table = { agency: "tax_agencies", rate: "tax_rates", code: "tax_codes" }[kind];
  const r = await db.query(`update ${table} set is_active = $3 where id = $1 and company_id = $2 returning id`, [id, companyId, active]);
  if (!r.rows.length) throw new UserError("That's no longer in your list");
  if (kind === "agency" && !active) await db.query(`update tax_rates set is_active = false where agency_id = $1 and company_id = $2`, [id, companyId]);
}

// ---------------------------------------------------------------------------
// charging tax on a sale
// ---------------------------------------------------------------------------

export type TaxPart = { rateId: string; rate: string; agency: string; percent: string; accountId: string; cents: number };
export type SaleTax = { codeId: string | null; baseCents: number; cents: number; parts: TaxPart[]; exempt: boolean };
export const NO_TAX: SaleTax = { codeId: null, baseCents: 0, cents: 0, parts: [], exempt: false };

/**
 * The tax on a sale. `codeId` undefined means "the usual": the customer's own rate, else the
 * company's default; null means no tax. Nothing is charged with sales tax off, or for an exempt customer.
 */
export async function saleTax(tx: Queryable, companyId: string, a: {
  customerId: string; codeId: string | null | undefined; lines: { amountCents: number; taxable: boolean }[]; discountCents?: number; shippingCents?: number;
}): Promise<SaleTax> {
  const s = await getSalesTaxSettings(tx, companyId);
  if (!s.enabled) return NO_TAX;
  const c = (await tx.query<{ taxable: boolean; default_tax_code_id: string | null }>(`select taxable, default_tax_code_id from contacts where id = $1 and company_id = $2`, [a.customerId, companyId])).rows[0];
  if (c && !c.taxable) return { ...NO_TAX, exempt: true };
  const codeId = a.codeId === undefined ? c?.default_tax_code_id ?? s.defaultCodeId : a.codeId;
  if (!codeId) return NO_TAX;
  const rates = await tx.query<{ id: string; name: string; rate_percent: string; agency: string; liability_account_id: string }>(
    `select r.id, r.name, r.rate_percent::text, g.name as agency, g.liability_account_id
       from tax_codes c join tax_code_rates cr on cr.tax_code_id = c.id join tax_rates r on r.id = cr.tax_rate_id join tax_agencies g on g.id = r.agency_id
      where c.id = $1 and c.company_id = $2 order by lower(g.name), lower(r.name)`,
    [codeId, companyId],
  );
  if (!rates.rows.length) throw new UserError("That sales tax rate no longer exists. Choose another.", "taxCodeId");
  const baseCents = taxBase(a.lines, a.discountCents, a.shippingCents, s.taxShipping);
  const parts = rates.rows.map((r) => ({ rateId: r.id, rate: r.name, agency: r.agency, percent: pct(r.rate_percent), accountId: r.liability_account_id, cents: taxOn(baseCents, r.rate_percent) }));
  return { codeId, baseCents, cents: parts.reduce((x, p) => x + p.cents, 0), parts, exempt: false };
}

/** the tax as posting lines for postInvoice: each part credits its agency's liability account */
export const taxPostingLines = (t: SaleTax) =>
  t.parts.filter((p) => p.cents !== 0).map((p) => ({ lineNo: 0, incomeAccountId: p.accountId, amountCents: p.cents, description: `${p.rate} sales tax (${p.percent}%)`, taxRateId: p.rateId }));

/** saved with the document (details.sales_tax), for the report's taxable sales and the PDF */
export const taxDetails = (t: SaleTax) => (t.codeId ? { sales_tax: { base_cents: t.baseCents, parts: t.parts.map((p) => ({ rate_id: p.rateId, name: p.rate, percent: p.percent, cents: p.cents })) } } : {});

/** what a form needs: on or off, the choices, the default, and each customer's own rate */
export async function taxFormData(db: Queryable, companyId: string): Promise<TaxFormData> {
  const s = await getSalesTaxSettings(db, companyId);
  if (!s.enabled) return { enabled: false, choices: [] as TaxChoice[], defaultCodeId: null as string | null, customerCodes: {} as Record<string, string>, taxShipping: false };
  const [choices, cust] = await Promise.all([
    taxChoices(db, companyId),
    db.query<{ id: string; default_tax_code_id: string }>(`select id, default_tax_code_id from contacts where company_id = $1 and kind = 'customer' and default_tax_code_id is not null`, [companyId]),
  ]);
  return { enabled: true, choices, defaultCodeId: s.defaultCodeId, customerCodes: Object.fromEntries(cust.rows.map((r) => [r.id, r.default_tax_code_id])), taxShipping: s.taxShipping };
}
export type TaxFormData = { enabled: boolean; choices: TaxChoice[]; defaultCodeId: string | null; customerCodes: Record<string, string>; taxShipping: boolean };

// ---------------------------------------------------------------------------
// what's owed (S41)
// ---------------------------------------------------------------------------

/** the filing periods an agency's start date and frequency make, oldest first, up to the one holding `today` */
export function filingPeriods(startDate: string, frequency: Frequency, today: string): { start: string; end: string }[] {
  const months = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 }[frequency];
  const [y, m] = startDate.split("-").map(Number);
  // periods line up with the calendar: quarters start in Jan, Apr, Jul, Oct
  let mi = y * 12 + (m - 1) - ((m - 1) % months);
  const out: { start: string; end: string }[] = [];
  const iso = (k: number, d = 1) => `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  while (iso(mi) <= today && out.length < 600) {
    const endK = mi + months - 1;
    const last = new Date(Date.UTC(Math.floor(endK / 12), (endK % 12) + 1, 0)).getUTCDate();
    out.push({ start: iso(mi), end: iso(endK, last) });
    mi += months;
  }
  return out;
}

export type PeriodRow = { start: string; end: string; taxableCents: number; collectedCents: number; paidCents: number; closed: boolean };
export type AgencyOwed = {
  id: string; name: string; frequency: Frequency; accountId: string; account: string; active: boolean;
  /** the liability account's balance: collected less paid, whichever way it was paid */
  owedCents: number;
  periods: PeriodRow[];
  rates: { id: string; name: string; percent: string; collectedCents: number }[];
  payments: { id: string; date: string; cents: number; periodStart: string | null; periodEnd: string | null; note: string | null }[];
};

export async function salesTaxOwed(db: Queryable, companyId: string, today: string): Promise<AgencyOwed[]> {
  const ag = await db.query<{ id: string; name: string; filing_frequency: Frequency; start_date: string; liability_account_id: string; account: string; is_active: boolean; owed: string }>(
    `select g.id, g.name, g.filing_frequency, g.start_date::text, g.liability_account_id, a.name as account, g.is_active,
            coalesce((select sum(e.credit_cents - e.debit_cents) from ledger_entries e where e.account_id = g.liability_account_id and e.txn_date <= $2::date), 0)::text as owed
       from tax_agencies g join accounts a on a.id = g.liability_account_id where g.company_id = $1 order by g.is_active desc, lower(g.name)`,
    [companyId, today],
  );
  const out: AgencyOwed[] = [];
  for (const g of ag.rows) {
    const periods = filingPeriods(g.start_date, g.filing_frequency, today).reverse().slice(0, 12);
    const from = periods.at(-1)?.start ?? g.start_date;
    const [byPeriod, rates, pays] = await Promise.all([
      // collected: what sales posted to this agency's rates; taxable sales: each document's base, once per document
      db.query<{ start: string; collected: string; taxable: string }>(
        `with p as (select (x->>'start')::date s, (x->>'end')::date e from jsonb_array_elements($3::jsonb) x),
              t as (select distinct e.transaction_id, e.txn_date, tr.txn_type, coalesce((tr.details->'sales_tax'->>'base_cents')::bigint, 0) base
                      from ledger_entries e join tax_rates r on r.id = e.tax_rate_id join transactions tr on tr.id = e.transaction_id
                     where r.agency_id = $1 and e.company_id = $2 and e.txn_date >= $4::date)
         select p.s::text as start,
                coalesce((select sum(e.credit_cents - e.debit_cents) from ledger_entries e join tax_rates r on r.id = e.tax_rate_id
                           where r.agency_id = $1 and e.company_id = $2 and e.txn_date between p.s and p.e), 0)::text as collected,
                coalesce((select sum(case when t.txn_type = 'credit_memo' then -t.base else t.base end) from t where t.txn_date between p.s and p.e), 0)::text as taxable
           from p`,
        [g.id, companyId, JSON.stringify(periods), from],
      ),
      db.query<{ id: string; name: string; rate_percent: string; collected: string }>(
        `select r.id, r.name, r.rate_percent::text,
                coalesce((select sum(e.credit_cents - e.debit_cents) from ledger_entries e where e.tax_rate_id = r.id and e.txn_date between $3::date and $4::date), 0)::text as collected
           from tax_rates r where r.agency_id = $1 and r.company_id = $2 order by r.is_active desc, lower(r.name)`,
        [g.id, companyId, periods[0]?.start ?? today, periods[0]?.end ?? today],
      ),
      db.query<{ id: string; txn_date: string; cents: string; period_start: string | null; period_end: string | null; note: string | null }>(
        `select t.id, t.txn_date::text, sum(e.debit_cents - e.credit_cents)::text as cents,
                t.details->'sales_tax_payment'->>'period_start' as period_start, t.details->'sales_tax_payment'->>'period_end' as period_end, t.private_note as note
           from ledger_entries e join transactions t on t.id = e.transaction_id
          where e.account_id = $1 and e.company_id = $2 and e.tax_rate_id is null and t.voided_at is null
          group by t.id having sum(e.debit_cents - e.credit_cents) > 0
          order by t.txn_date desc limit 50`,
        [g.liability_account_id, companyId],
      ),
    ]);
    const payments = pays.rows.map((p) => ({ id: p.id, date: p.txn_date, cents: Number(p.cents), periodStart: p.period_start, periodEnd: p.period_end, note: p.note }));
    out.push({
      id: g.id, name: g.name, frequency: g.filing_frequency, accountId: g.liability_account_id, account: g.account, active: g.is_active, owedCents: Number(g.owed),
      periods: periods.map((p) => {
        const r = byPeriod.rows.find((x) => x.start === p.start);
        return {
          ...p, taxableCents: Number(r?.taxable ?? 0), collectedCents: Number(r?.collected ?? 0), closed: p.end < today,
          paidCents: payments.filter((x) => x.periodStart === p.start).reduce((s, x) => s + x.cents, 0),
        };
      }),
      rates: rates.rows.map((r) => ({ id: r.id, name: r.name, percent: pct(r.rate_percent), collectedCents: Number(r.collected) })),
      payments,
    });
  }
  return out;
}

export const taxPaymentInput = z.object({
  agencyId: uuid,
  bankAccountId: uuid,
  txnDate: isoDate,
  amountCents: z.number().int().positive("Enter the amount you paid").max(99_999_999_999_99),
  periodStart: isoDate.nullable().default(null),
  periodEnd: isoDate.nullable().default(null),
  memo: z.string().trim().max(500).optional().transform((v) => v || null),
});

/** paying an agency: out of the bank, off its liability account */
export async function recordTaxPayment(db: Db, companyId: string, raw: z.input<typeof taxPaymentInput>, override?: Override): Promise<string> {
  const i = taxPaymentInput.parse(raw);
  const g = (await db.query<{ name: string; liability_account_id: string }>(`select name, liability_account_id from tax_agencies where id = $1 and company_id = $2`, [i.agencyId, companyId])).rows[0];
  if (!g) throw new UserError("That agency no longer exists");
  const bank = (await db.query<{ account_type: string }>(`select account_type from accounts where id = $1 and company_id = $2 and is_active`, [i.bankAccountId, companyId])).rows[0];
  if (!bank || !["bank", "credit_card"].includes(bank.account_type)) throw new UserError("Choose the bank account or card you paid from", "bankAccountId");
  const period = i.periodStart && i.periodEnd ? ` for ${i.periodStart} to ${i.periodEnd}` : "";
  const memo = i.memo ?? `Sales tax paid to ${g.name}${period}`;
  return db.transaction(async (tx) => {
    const within = { transaction: <T,>(fn: (t: Queryable) => Promise<T>) => fn(tx) } as Pick<Db, "transaction">;
    const id = await createJournalEntry(within, companyId, {
      txnDate: i.txnDate, memo,
      lines: [
        { accountId: g.liability_account_id, debitCents: i.amountCents, creditCents: 0, description: memo },
        { accountId: i.bankAccountId, debitCents: 0, creditCents: i.amountCents, description: memo },
      ],
    }, override);
    await tx.query(`update transactions set tax_agency_id = $2, details = details || $3::jsonb where id = $1`,
      [id, i.agencyId, JSON.stringify({ sales_tax_payment: { period_start: i.periodStart, period_end: i.periodEnd } })]);
    return id;
  });
}
