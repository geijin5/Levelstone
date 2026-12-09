import type { Queryable } from "@/lib/db/core";
import { betaCap } from "@/lib/beta";

/**
 * The self-hosting checklist (deploy/SELF-HOSTING.md as live checks), shown to the server's owner
 * on Home and in Settings, Server setup. Only when SELF_HOSTED=1, which the Docker setup sets.
 */
export const selfHosted = () => process.env.SELF_HOSTED === "1";

export type StatusKey = "cron" | "backup" | "email_test" | "email_error" | "key_saved" | "offsite_backups" | "vm_backups" | "dismissed";
const TICKS = ["key_saved", "offsite_backups", "vm_backups", "dismissed"] as const;
export type Tick = (typeof TICKS)[number];
export const isTick = (k: string): k is Tick => (TICKS as readonly string[]).includes(k);

export async function readStatus(base: Queryable): Promise<Partial<Record<StatusKey, { at: Date; detail: string | null }>>> {
  const r = await base.query<{ key: StatusKey; at: Date; detail: string | null }>(`select key, at, detail from server_status`);
  return Object.fromEntries(r.rows.map((x) => [x.key, { at: new Date(x.at), detail: x.detail }]));
}

export async function setStatus(base: Queryable, key: StatusKey, detail: string | null = null): Promise<void> {
  await base.query(
    `insert into server_status (key, at, detail) values ($1, now(), $2) on conflict (key) do update set at = now(), detail = excluded.detail`,
    [key, detail?.slice(0, 500) ?? null],
  );
}

export async function clearStatus(base: Queryable, key: StatusKey): Promise<void> {
  await base.query(`delete from server_status where key = $1`, [key]);
}

/**
 * The server's owner: whoever is in SERVER_ADMIN_EMAILS, or else the first account that confirmed
 * its email (with SIGNUPS=invite-only, that's the person who set the server up).
 */
export async function isServerAdmin(base: Queryable, user: { id: string; email: string }): Promise<boolean> {
  const list = (process.env.SERVER_ADMIN_EMAILS ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (list.length) return list.includes(user.email.toLowerCase());
  const r = await base.query<{ id: string }>(`select id from app_auth.users where email_verified_at is not null order by created_at, id limit 1`);
  return r.rows[0]?.id === user.id;
}

/** what this request looks like from inside the app: which host the browser used, and whether it came through Cloudflare */
export type RequestInfo = { host: string | null; https: boolean; viaCloudflare: boolean };

export type StepState = "done" | "todo" | "warning" | "optional";
export type Step = {
  key: string;
  title: string;
  state: StepState;
  /** what we found, in a sentence */
  found: string;
  /** what to do about it, one line each; `code` lines are shown as commands */
  how: { text?: string; code?: string }[];
  required: boolean;
  /** the owner confirms it themselves: a "Done" button */
  tick?: Tick;
  /** a button that runs a check */
  action?: "test_email";
};

const DAY = 24 * 3600 * 1000;
const ago = (d: Date, now: Date) => {
  const h = Math.round((now.getTime() - d.getTime()) / 3600_000);
  return h < 1 ? "less than an hour ago" : h < 48 ? `${h} hour${h === 1 ? "" : "s"} ago` : `${Math.round(h / 24)} days ago`;
};

function keyOk(): boolean {
  const k = process.env.DATA_ENCRYPTION_KEY;
  return !!k && Buffer.from(k, "base64").length === 32;
}

export function serverSteps(status: Awaited<ReturnType<typeof readStatus>>, req: RequestInfo, now = new Date()): Step[] {
  const env = process.env;
  const appUrl = env.APP_URL ?? "";
  let appHost: string | null = null, appHttps = false;
  try { const u = new URL(appUrl); appHost = u.host; appHttps = u.protocol === "https:"; } catch { /* not a URL */ }
  const editEnv = { code: "cd /opt/levelstone/deploy && nano .env" };
  const apply = { code: "docker compose up -d" };
  const steps: Step[] = [];

  // 1. the address
  const addrOk = !!appHost && appHttps && (!req.host || req.host === appHost);
  steps.push({
    key: "address", title: "Your web address", required: true,
    state: addrOk ? "done" : "todo",
    found: !appHost ? "APP_URL isn't set, so links in emails won't work."
      : !appHttps ? `APP_URL is ${appUrl}, which isn't https.`
      : req.host && req.host !== appHost ? `APP_URL says ${appHost}, but you're using ${req.host}. Links in emails will point to the wrong place.`
      : `Links in emails point to ${appUrl}.`,
    how: [{ text: "Set APP_URL to the address in your browser's address bar, like https://books.yourdomain.com, with no slash at the end." }, editEnv, apply],
  });

  // 2. Cloudflare
  const cfOk = req.viaCloudflare && req.https;
  steps.push({
    key: "cloudflare", title: "Cloudflare Tunnel and HTTPS", required: true,
    state: cfOk ? (env.TRUST_PROXY === "cloudflare" ? "done" : "warning") : "todo",
    found: cfOk
      ? env.TRUST_PROXY === "cloudflare" ? "This page reached the server through Cloudflare, over HTTPS." : "You're coming through Cloudflare, but TRUST_PROXY isn't set to cloudflare, so sign-in limits count everyone as one visitor."
      : "This page didn't come through Cloudflare. That's expected if you opened it by the server's IP address; use your domain once the tunnel is set up.",
    how: [
      { text: "Cloudflare dashboard: Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared." },
      { text: "Copy the token into CLOUDFLARE_TUNNEL_TOKEN, and add a Public hostname: your subdomain and domain, service HTTP, URL app:3000." },
      { text: "In Cloudflare, under SSL/TLS → Edge Certificates, switch on Always Use HTTPS." },
      editEnv, apply,
    ],
  });

  // 3. email
  const mailer = env.POSTMARK_SERVER_TOKEN ? "Postmark" : env.SMTP_URL ? "SMTP" : null;
  const test = status.email_test, err = status.email_error;
  const lastFailed = !!err && (!test || err.at > test.at);
  steps.push({
    key: "email", title: "Sending email", required: true, action: mailer ? "test_email" : undefined,
    state: !mailer || !env.EMAIL_FROM ? "todo" : lastFailed ? "warning" : test ? "done" : "todo",
    found: !mailer ? "No email service is set up. Emails, including invitations, are written to the server's log instead of being sent."
      : !env.EMAIL_FROM ? "EMAIL_FROM isn't set."
      : lastFailed ? `The last test email failed: ${err!.detail ?? "no reason given"}`
      : test ? `A test email went out through ${mailer} ${ago(test.at, now)}.`
      : `${mailer} is set up. Send a test email to check it works.`,
    how: [
      { text: "Set EMAIL_FROM (e.g. \"Your Business <books@yourdomain.com>\") and SMTP_URL (smtp://user:password@smtp.provider.com:587, or smtps://...:465)." },
      { text: "In the password, @ becomes %40, : becomes %3A and / becomes %2F. Gmail and Microsoft 365 need an app password." },
      { text: "Add your mail provider's SPF and DKIM records in Cloudflare DNS, so your emails don't land in spam." },
      editEnv, apply,
      { text: "Until then, to read an email (an invitation link, say):" }, { code: "docker compose logs app | grep -A20 'EMAIL to'" },
    ],
  });

  // 4. encryption key
  steps.push({
    key: "key", title: "Save your encryption key", required: true, tick: keyOk() ? "key_saved" : undefined,
    state: !keyOk() ? "todo" : status.key_saved ? "done" : "todo",
    found: !keyOk() ? "DATA_ENCRYPTION_KEY isn't set (or isn't 32 bytes), so tax IDs can't be saved."
      : status.key_saved ? `You confirmed you saved a copy ${ago(status.key_saved.at, now)}.`
      : "The key is set. Keep a copy somewhere other than this server: without it, saved tax IDs can't be read, even from a backup.",
    how: [{ text: "Show it, then put it in your password manager:" }, { code: "grep DATA_ENCRYPTION_KEY /opt/levelstone/deploy/.env" },
      { text: "If it's empty, fill in the secrets:" }, { code: "cd /opt/levelstone/deploy && ./scripts/make-secrets.sh && docker compose up -d" }],
  });

  // 5. the daily job
  const cron = status.cron;
  const cronFresh = !!cron && now.getTime() - cron.at.getTime() < 2 * DAY;
  steps.push({
    key: "cron", title: "Daily job", required: true,
    state: !env.CRON_SECRET ? "todo" : cronFresh ? "done" : cron ? "warning" : "todo",
    found: !env.CRON_SECRET ? "CRON_SECRET isn't set, so reminders, recurring transactions and bank syncs won't run."
      : cron ? `Last ran ${ago(cron.at, now)}${cronFresh ? "." : ". It should run every day."}`
      : `It hasn't run yet. It runs at ${env.CRON_SCHEDULE || "17 9 * * *"} (UTC), or run it now:`,
    how: [{ code: "cd /opt/levelstone/deploy && docker compose exec cron sh /run-job.sh" }, { text: "If it fails, see what happened:" }, { code: "docker compose logs cron" }],
  });

  // 6. backups
  const bk = status.backup;
  const bkFresh = !!bk && now.getTime() - bk.at.getTime() < 2 * DAY;
  steps.push({
    key: "backup", title: "Nightly backups", required: true,
    state: bkFresh ? "done" : bk ? "warning" : "todo",
    found: bk ? `Last backup ${ago(bk.at, now)}${bk.detail ? ` (${bk.detail})` : ""}.${bkFresh ? "" : " It should run every night."}`
      : "No backup yet. They run every night; make the first one now:",
    how: [{ code: "cd /opt/levelstone/deploy && docker compose exec backup sh /backup.sh" }, { text: "Backups are kept in /opt/levelstone/deploy/backups." }],
  });

  // 7. backups that survive the server: a NAS the backup copies to (nas-*.yml), or the owner's own arrangement
  const nasOk = bkFresh && !!bk!.detail?.includes("copied to NAS");
  const nasFailed = !!bk?.detail?.includes("NAS copy failed");
  steps.push({
    key: "offsite", title: "Copy backups off the server", required: true, tick: nasOk ? undefined : "offsite_backups",
    state: nasOk ? "done" : nasFailed ? "warning" : status.offsite_backups ? "done" : "todo",
    found: nasOk ? `Each backup is copied to your NAS. The last one got there ${ago(bk!.at, now)}.`
      : nasFailed ? `The last backup couldn't be copied to your NAS (${ago(bk!.at, now)}). Is the NAS on, and the share writable?`
      : status.offsite_backups ? `You confirmed this ${ago(status.offsite_backups.at, now)}.`
      : "If the server's disk fails, backups on it go too. Connect a NAS and each night's backup is copied there.",
    how: [
      { text: "On the NAS, make a shared folder (e.g. backups) and a user that can write to it. Then on the server:" },
      editEnv,
      { text: "For an SMB share (Synology, QNAP, TrueNAS, Unraid, Windows), set:" },
      { code: ["COMPOSE_FILE=docker-compose.yml:nas-smb.yml", "NAS_ADDRESS=192.168.1.20", "NAS_SHARE=backups/levelstone", "NAS_USER=levelstone", "NAS_PASSWORD=the-nas-password"].join("\n") },
      { text: "For NFS instead: COMPOSE_FILE=docker-compose.yml:nas-nfs.yml, NAS_ADDRESS, and NAS_SHARE set to the export path (e.g. /volume1/backups). Allow this server's IP on the export." },
      { text: "In a Proxmox LXC: mount the share on the Proxmox host, pass it into the LXC as a mount point, then use COMPOSE_FILE=docker-compose.yml:nas-path.yml with NAS_PATH set to that folder." },
      { text: "Then connect and test it (this makes a backup and lists what's on the NAS):" },
      { code: "cd /opt/levelstone/deploy && ./scripts/nas-check.sh" },
      { text: "Rather not use a NAS? Back up the whole VM in Proxmox (Datacenter → Backup → Add) to other storage every night, and tick this when it's set up." },
    ],
  });

  // 8. sign-ups
  const open = (env.SIGNUPS ?? "open").trim().toLowerCase() !== "invite-only";
  steps.push({
    key: "signups", title: "Who can sign up", required: true,
    state: open ? "warning" : "done",
    found: open ? "Anyone who finds your site can make an account." : `Only people you invite (Settings → Users)${env.SIGNUP_ALLOWED_EMAILS ? " and SIGNUP_ALLOWED_EMAILS" : ""} can sign up.`,
    how: [{ text: "Set SIGNUPS=invite-only." }, editEnv, apply],
  });

  // optional
  const cap = betaCap();
  if (cap !== null) steps.push({
    key: "cap", title: "Number of businesses", required: false, state: "optional",
    found: `This server allows ${cap} set${cap === 1 ? "" : "s"} of books in total.`,
    how: [{ text: "For no limit, set BETA_MAX_COMPANIES=none." }, editEnv, apply],
  });
  steps.push({
    key: "stripe", title: "Card payments on invoices (Stripe)", required: false, state: env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET ? "done" : "optional",
    found: env.STRIPE_SECRET_KEY ? (env.STRIPE_WEBHOOK_SECRET ? "Set up." : "STRIPE_WEBHOOK_SECRET is missing, so payments won't be recorded.") : "Not set up. Customers can still pay you other ways.",
    how: [{ text: "Set STRIPE_SECRET_KEY. In Stripe, add a webhook to this address and put its signing secret in STRIPE_WEBHOOK_SECRET:" }, { code: `${appUrl || "https://books.yourdomain.com"}/api/webhooks/stripe` }, editEnv, apply],
  });
  steps.push({
    key: "plaid", title: "Bank feeds (Plaid)", required: false, state: env.PLAID_CLIENT_ID && env.PLAID_SECRET ? "done" : "optional",
    found: env.PLAID_CLIENT_ID ? `Set up (${env.PLAID_ENV || "sandbox"}).` : "Not set up. You can still import bank statements as CSV files.",
    how: [{ text: "Set PLAID_CLIENT_ID, PLAID_SECRET and PLAID_ENV, and in Plaid set the webhook to:" }, { code: `${appUrl || "https://books.yourdomain.com"}/api/webhooks/plaid` }, editEnv, apply],
  });
  steps.push({
    key: "square", title: "Square sales feed", required: false, state: env.SQUARE_APPLICATION_ID && env.SQUARE_APPLICATION_SECRET ? "done" : "optional",
    found: env.SQUARE_APPLICATION_ID ? `Set up (${env.SQUARE_ENV || "production"}). Connect it in Banking, Connections.` : "Not set up. Connects your Square account directly, without Plaid.",
    how: [{ text: "Create an application at developer.squareup.com, set SQUARE_APPLICATION_ID and SQUARE_APPLICATION_SECRET, and in its OAuth settings set the Redirect URL to:" }, { code: `${appUrl || "https://books.yourdomain.com"}/api/square/callback` }, editEnv, apply],
  });
  steps.push({
    key: "inbound", title: "Email in (receipts by email)", required: false, state: env.INBOUND_EMAIL_DOMAIN && env.INBOUND_EMAIL_SECRET ? "done" : "optional",
    found: env.INBOUND_EMAIL_DOMAIN ? `Receipts sent to @${env.INBOUND_EMAIL_DOMAIN} land in Expenses, Inbox.` : "Not set up. You can still upload receipts.",
    how: [{ text: "Make a Postmark inbound server, point an MX record (e.g. for in.yourdomain.com) at it, and set its webhook to:" },
      { code: `https://inbound:<INBOUND_EMAIL_SECRET>@${appHost ?? "books.yourdomain.com"}/api/webhooks/inbound-email` },
      { text: "Then set INBOUND_EMAIL_DOMAIN." }, editEnv, apply],
  });
  return steps;
}

export const progress = (steps: Step[]) => {
  const req = steps.filter((s) => s.required);
  return { done: req.filter((s) => s.state === "done").length, total: req.length, left: req.filter((s) => s.state !== "done") };
};
