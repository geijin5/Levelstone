/**
 * Receipts by email, through Gmail or Google Workspace: every five minutes, passes new emails sent to
 * your bills address to Levelstone, where they wait in Expenses → Inbox. Steps: SELF-HOSTING.md.
 *
 * 1. Change the two lines below to yours.
 * 2. In Project Settings → Script properties, add INBOUND_EMAIL_SECRET, with the value from your .env.
 * 3. Choose "setup" at the top and press Run, once.
 *
 * It only reads mail. It never deletes, moves, marks or sends anything in your mailbox.
 */
const LEVELSTONE_URL = "https://books.example.com"; // no slash at the end
const BILLS_ADDRESS = "you+b0123456789a@example.com"; // from Levelstone: Expenses → Inbox

const DAY = 24 * 60 * 60 * 1000;

/** Run this once. It checks everything works, then runs sendReceipts every five minutes. */
function setup() {
  sendReceipts();
  ScriptApp.getProjectTriggers().filter((t) => t.getHandlerFunction() === "sendReceipts").forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("sendReceipts").timeBased().everyMinutes(5).create();
  console.log("All set. New receipts will reach Levelstone within about five minutes.");
}

function sendReceipts() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // the last run is still going
  try {
    const props = PropertiesService.getScriptProperties();
    const secret = (props.getProperty("INBOUND_EMAIL_SECRET") || "").trim();
    if (!secret) throw new Error("Add INBOUND_EMAIL_SECRET in Project Settings → Script properties.");
    const done = props.getProperties();
    const address = BILLS_ADDRESS.trim().toLowerCase();
    const problems = [];

    // Two weeks back, so nothing is missed if Levelstone or this script is off for a while.
    const threads = GmailApp.search(`{to:"${address}" deliveredto:"${address}"} newer_than:14d`, 0, 200);
    for (const message of threads.flatMap((t) => t.getMessages())) {
      const key = `sent:${message.getId()}`;
      // the rest of the conversation (often the email you forwarded) isn't a receipt of its own
      if (done[key] || message.isDraft() || message.isInTrash() || !isFor(message, address)) continue;
      const res = UrlFetchApp.fetch(`${LEVELSTONE_URL}/api/webhooks/inbound-email`, {
        method: "post",
        contentType: "message/rfc822",
        headers: { "X-Inbound-Secret": secret, "X-Envelope-To": address },
        payload: message.getRawContent(),
        muteHttpExceptions: true,
      });
      const code = res.getResponseCode();
      if (code === 401) throw new Error("Levelstone didn't accept the secret. INBOUND_EMAIL_SECRET here must match the one in .env.");
      if (code !== 200) { problems.push(`"${message.getSubject()}": Levelstone answered ${code}`); continue; }
      const status = JSON.parse(res.getContentText()).status;
      if (status === "unknown_address") throw new Error("Levelstone doesn't know this bills address. Copy it again from Expenses → Inbox.");
      if (status === "over_cap") { problems.push("Levelstone has taken all the emails it will today. The rest will go tomorrow."); break; }
      props.setProperty(key, String(Date.now()));
      console.log(`"${message.getSubject()}": ${status}`);
    }

    for (const key of Object.keys(done)) {
      if (key.startsWith("sent:") && Date.now() - Number(done[key]) > 30 * DAY) props.deleteProperty(key);
    }
    // Google emails you about a failed run. Anything that didn't go is tried again next time.
    if (problems.length) throw new Error(problems.join("\n"));
  } finally {
    lock.releaseLock();
  }
}

function isFor(message, address) {
  return [message.getTo(), message.getCc(), message.getBcc(), message.getHeader("Delivered-To")].some((v) => (v || "").toLowerCase().includes(address));
}
