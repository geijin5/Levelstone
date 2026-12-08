import { beforeAll, describe, expect, it } from "vitest";
import type { BaseDb, Db } from "@/lib/db/core";
import { asUser, freshDb, makeUser } from "./helpers";
import { createCompany } from "@/lib/services/company";
import { createContact } from "@/lib/services/lists";
import { createInvoice } from "@/lib/services/transactions";
import { createExpense } from "@/lib/services/purchases";
import { saveItem } from "@/lib/services/sales";
import { voidTransaction } from "@/lib/services/accounting";
import { createJob, deleteJob, getJob, jobChoices, jobTransactions, listJobs, setJobStatus, setTransactionJob, updateJob } from "@/lib/services/jobs";

// Jobs: tag transactions, and see income less costs from the ledger.

let base: BaseDb, me: Db, co: string, pat: string;
const acct = async (name: string) => (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;

beforeAll(async () => {
  base = await freshDb();
  me = asUser(base, await makeUser(base));
  co = await createCompany(me, { name: "Job Books", timezone: "America/New_York" });
  pat = await createContact(me, co, { kind: "customer", displayName: "Pat Smith" });
});

describe("jobs", () => {
  it("adds up what a job earned and cost", async () => {
    const job = await createJob(me, co, { name: "Smith kitchen", customerId: pat });
    await expect(createJob(me, co, { name: "smith KITCHEN" })).rejects.toThrow(/already a job/);
    const income = (await me.query<{ id: string }>(`select id from accounts where company_id = $1 and account_type = 'income' limit 1`, [co])).rows[0].id;
    const item = await saveItem(me, co, null, { itemType: "service", name: "Cabinets", incomeAccountId: income });
    const inv = await createInvoice(me, co, { customerId: pat, txnDate: "2026-05-01", dueDate: "2026-05-31", lines: [{ itemId: item, qty: "1", rateCents: "500000" }] });
    const exp = await createExpense(me, co, { txnDate: "2026-05-02", paymentAccountId: await acct("Checking"), lines: [{ kind: "category", accountId: await acct("Office supplies"), amountCents: 120000 }] });
    const other = await createExpense(me, co, { txnDate: "2026-05-03", paymentAccountId: await acct("Checking"), lines: [{ kind: "category", accountId: await acct("Office supplies"), amountCents: 9999 }] });
    await setTransactionJob(me, co, inv, job);
    await setTransactionJob(me, co, exp, job);
    await setTransactionJob(me, co, other, job);
    expect(await getJob(me, co, job)).toMatchObject({ customer: "Pat Smith", income_cents: 500000, cost_cents: 129999, profit_cents: 370001, txns: 3 });
    await voidTransaction(me, co, other);
    expect(await getJob(me, co, job)).toMatchObject({ cost_cents: 120000, profit_cents: 380000, txns: 2 });
    expect((await jobTransactions(me, co, job)).map((t) => [t.txn_type, t.income_cents, t.cost_cents])).toEqual([["expense", 0, 120000], ["invoice", 500000, 0]]);
    await setTransactionJob(me, co, exp, null);
    expect((await getJob(me, co, job))!.cost_cents).toBe(0);
    await expect(setTransactionJob(me, co, other, job)).rejects.toThrow(/can't be changed/);
  });

  it("finishes, renames and deletes, keeping the transactions", async () => {
    const [j] = await listJobs(me, co);
    await updateJob(me, co, j.id, { name: "Smith kitchen remodel", customerId: pat, notes: "Phase 1" });
    await setJobStatus(me, co, j.id, "done");
    expect(await listJobs(me, co)).toEqual([]);
    expect((await listJobs(me, co, { status: "done" }))[0]).toMatchObject({ name: "Smith kitchen remodel", notes: "Phase 1" });
    const inv = (await jobTransactions(me, co, j.id))[0].id;
    expect((await jobChoices(me, co, inv)).jobs.map((x) => x.name)).toEqual(["Smith kitchen remodel"]); // its own, though done
    await deleteJob(me, co, j.id);
    expect((await me.query(`select job_id from transactions where id = $1`, [inv])).rows[0]).toEqual({ job_id: null });
  });

  it("is per company: another company's job can't be used", async () => {
    const other = asUser(base, await makeUser(base));
    const co2 = await createCompany(other, { name: "Elsewhere", timezone: "America/New_York" });
    const theirs = await createJob(other, co2, { name: "Theirs" });
    const exp = await createExpense(me, co, { txnDate: "2026-05-04", paymentAccountId: await acct("Checking"), lines: [{ kind: "category", accountId: await acct("Office supplies"), amountCents: 100 }] });
    await expect(setTransactionJob(me, co, exp, theirs)).rejects.toThrow(/Choose a job/);
  });
});
