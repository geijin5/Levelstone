/**
 * Sample books for development and screenshots. Everything goes through the same services the
 * screens use, so seed data is posted by the real engine. Fictional business and customers.
 *
 *   npm run db:reset && npm run seed
 */
import path from "node:path";
import fs from "node:fs";
import { randomBytes } from "node:crypto";
import { openDb, userDb } from "../src/lib/db/core";
import { hashPassword } from "../src/lib/auth/password";
import { companyToday, createCompany, systemAccountId } from "../src/lib/services/company";
import { createContact, createItem } from "../src/lib/services/lists";
import { createInvoice, createPayment } from "../src/lib/services/transactions";
import { createBill, createExpense, createVendorCredit, payBills, saveVendor } from "../src/lib/services/purchases";

const addDays = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

async function main() {
  let base;
  if (process.env.DATABASE_URL) {
    if (process.env.ALLOW_SEED !== "1") throw new Error("Refusing to seed DATABASE_URL. Set ALLOW_SEED=1 if this really is a scratch database.");
    base = await openDb();
  } else {
    const dir = process.env.PGLITE_DIR ?? path.join(process.cwd(), ".data", "pglite");
    fs.mkdirSync(dir, { recursive: true });
    base = await openDb(dir);
  }
  const email = process.env.SEED_EMAIL ?? "demo@example.test";
  if ((await base.query(`select 1 from app_auth.users where email = $1`, [email])).rows.length) {
    console.log(`${email} already exists. Run \`npm run db:reset\` first for a clean sample.`);
    await base.close();
    return;
  }
  // a fictional demo login; the password is printed once and only its hash is stored
  const password = process.env.SEED_PASSWORD ?? randomBytes(9).toString("base64url");
  const userId = (await base.query<{ id: string }>(
    `insert into app_auth.users (email, password_hash, email_verified_at) values ($1, $2, now()) returning id`,
    [email, await hashPassword(password)],
  )).rows[0].id;
  if (process.env.SEED_EMPTY === "1") {
    console.log(`Created ${email} with no company (setup screen). Password: ${password}`);
    await base.close();
    return;
  }
  const db = userDb(base, userId);
  const co = await createCompany(db, { name: process.env.SEED_COMPANY ?? "Juniper Lane Design Co.", timezone: "America/Chicago", industry: "Design studio" });
  const today = companyToday({ timezone: "America/Chicago" });
  const acct = async (name: string) => (await db.query<{ id: string }>(`select id from accounts where company_id = $1 and name = $2`, [co, name])).rows[0].id;
  const services = await acct("Service income");
  const products = await acct("Product sales");
  const checking = await acct("Checking");
  const holding = await systemAccountId(db, co, "undeposited_funds");
  const net30 = (await db.query<{ id: string }>(`select id from terms where company_id = $1 and name = 'Net 30'`, [co])).rows[0].id;

  const c = {
    harbor: await createContact(db, co, { kind: "customer", displayName: "Harbor Dental", email: "office@harbordental.example" }),
    birch: await createContact(db, co, { kind: "customer", displayName: "Birch & Pine Studio", companyName: "Birch & Pine LLC", email: "hello@birchpine.example" }),
    north: await createContact(db, co, { kind: "customer", displayName: "Northwind Supply", email: "accounts@northwind.example" }),
    river: await createContact(db, co, { kind: "customer", displayName: "Riverside Community Arts & Education Foundation of Greater Ohio", email: "finance@riverside-arts.example" }),
    oak: await createContact(db, co, { kind: "customer", displayName: "Oak Street Bakery", email: "orders@oakstreet.example" }),
    lumen: await createContact(db, co, { kind: "customer", displayName: "Lumen Physical Therapy" }),
  };
  const i = {
    workshop: await createItem(db, co, { name: "Brand strategy workshop", type: "service", salesDescription: "Half-day workshop with your team", unitPriceCents: 180000, incomeAccountId: services }),
    hours: await createItem(db, co, { name: "Design hours", type: "service", salesDescription: "Design and revisions, billed hourly", unitPriceCents: 12500, incomeAccountId: services }),
    care: await createItem(db, co, { name: "Website care plan", type: "service", salesDescription: "Monthly updates, backups and fixes", unitPriceCents: 45000, incomeAccountId: services }),
    print: await createItem(db, co, { name: "Print production", type: "non_inventory", salesDescription: "Printing, at cost plus handling", incomeAccountId: products }),
  };

  const inv = async (customer: string, daysAgo: number, lines: { itemId: string; qty: string; rate: string; description?: string }[], memo?: string) =>
    createInvoice(db, co, {
      customerId: customer, txnDate: addDays(today, -daysAgo), dueDate: addDays(today, -daysAgo + 30), termsId: net30,
      customerMemo: memo ?? "Thank you. Payment by bank transfer is easiest for us.",
      lines: lines.map((l) => ({ itemId: l.itemId, qty: l.qty, rateCents: l.rate, description: l.description })),
    });
  const pay = (customer: string, daysAgo: number, amount: number, apps: [string, number][], toBank = true) =>
    createPayment(db, co, { customerId: customer, txnDate: addDays(today, -daysAgo), depositToAccountId: toBank ? checking : holding, amountCents: amount, applications: apps.map(([invoiceId, amountCents]) => ({ invoiceId, amountCents })) });

  // paid in full, a while ago
  const a = await inv(c.harbor, 80, [{ itemId: i.workshop, qty: "1", rate: "180000" }, { itemId: i.hours, qty: "12", rate: "12500" }]);
  await pay(c.harbor, 60, 330000, [[a, 330000]]);
  // overdue
  await inv(c.north, 55, [{ itemId: i.hours, qty: "18.5", rate: "12500", description: "Catalog layout, 3 rounds of revisions" }]);
  await inv(c.river, 45, [{ itemId: i.hours, qty: "6", rate: "12500" }, { itemId: i.print, qty: "250", rate: "185", description: "Event programs, 8 pages" }]);
  // partly paid, overdue
  const b = await inv(c.birch, 40, [{ itemId: i.workshop, qty: "1", rate: "180000" }]);
  await pay(c.birch, 20, 100000, [[b, 100000]], false);
  // monthly care plans
  for (const [cust, days] of [[c.oak, 32], [c.oak, 1], [c.lumen, 15]] as const) {
    const id = await inv(cust, days, [{ itemId: i.care, qty: "1", rate: "45000" }]);
    if (days === 32) await pay(cust, 5, 45000, [[id, 45000]]);
  }
  // not due yet
  await inv(c.north, 1, [{ itemId: i.hours, qty: "10", rate: "12500" }, { itemId: i.hours, qty: "0.25", rate: "12500", description: "Quick fix to the order form" }]);

  // money out: vendors, bills (one overdue, one partly paid), everyday expenses and a credit
  const card = await acct("Business credit card");
  const rent = await acct("Rent");
  const supplies = await acct("Office supplies");
  const software = await acct("Software and subscriptions");
  const contract = await acct("Contract labor");
  const v = {
    landlord: await saveVendor(db, co, null, { displayName: "Maple Row Properties", emails: "rent@maplerow.example", accountNo: "UNIT-4B" }),
    paper: await saveVendor(db, co, null, { displayName: "Ćurić Paper & Print Supply", companyName: "Ćurić Supply LLC", emails: "ap@curicsupply.example", termsId: net30 }),
    cloud: await saveVendor(db, co, null, { displayName: "Stackhouse Cloud Tools" }),
    dev: await saveVendor(db, co, null, { displayName: "Ada Okafor (contract developer)", givenName: "Ada", familyName: "Okafor", track1099: true, taxId: "123-45-6789" }),
  };
  const cat = (accountId: string, cents: number, description?: string) => ({ kind: "category" as const, accountId, amountCents: cents, description });
  const bill = (vendorId: string, daysAgo: number, due: number, docNumber: string, lines: ReturnType<typeof cat>[]) =>
    createBill(db, co, { vendorId, txnDate: addDays(today, -daysAgo), dueDate: addDays(today, -daysAgo + due), docNumber, lines });
  const rentOld = await bill(v.landlord, 33, 5, "R-1101", [cat(rent, 210000, "Studio rent")]);
  await payBills(db, co, { paymentAccountId: checking, txnDate: addDays(today, -29), startingCheckNo: "1041", bills: [{ billId: rentOld, payCents: 210000 }] });
  await bill(v.landlord, 3, 5, "R-1201", [cat(rent, 210000, "Studio rent")]);
  await bill(v.paper, 48, 30, "INV-88213", [cat(supplies, 38450, "Card stock and envelopes"), cat(supplies, 9200, "Delivery")]);
  const devBill = await bill(v.dev, 20, 15, "AO-17", [cat(contract, 240000, "Booking page build, 32 hours")]);
  await payBills(db, co, { paymentAccountId: checking, txnDate: addDays(today, -6), bills: [{ billId: devBill, payCents: 120000 }] });
  await createVendorCredit(db, co, { vendorId: v.paper, txnDate: addDays(today, -10), docNumber: "CR-311", lines: [cat(supplies, 6000, "Damaged box returned")] });
  await createExpense(db, co, { payeeId: v.cloud, paymentAccountId: card, txnDate: addDays(today, -12), lines: [cat(software, 4900, "Design suite, monthly")] });
  await createExpense(db, co, { payeeId: v.cloud, paymentAccountId: card, txnDate: addDays(today, -42), lines: [cat(software, 4900, "Design suite, monthly")] });
  await createExpense(db, co, { payeeId: null, paymentAccountId: checking, txnDate: addDays(today, -8), refNo: "Parking", lines: [cat(supplies, 1800, "Parking for client meeting")] });
  await createExpense(db, co, { payeeId: v.paper, paymentAccountId: checking, txnDate: addDays(today, -15), asCheck: true, refNo: "1042", lines: [cat(supplies, 12500, "Rush proof prints")] });

  console.log(`Seeded "${process.env.SEED_COMPANY ?? "Juniper Lane Design Co."}" (today is ${today} in America/Chicago).`);
  console.log(`Sign in as ${email} with password: ${password}`);
  await base.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
