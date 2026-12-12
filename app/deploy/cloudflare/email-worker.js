/**
 * Receipts by email, through Cloudflare: passes each email sent to your bills address to Levelstone,
 * where it waits in Expenses → Inbox. Paste this into a Cloudflare Worker. Steps: SELF-HOSTING.md.
 *
 * 1. Change the address below to yours, with no slash at the end.
 * 2. In the Worker's settings, add a secret named INBOUND_EMAIL_SECRET, with the value from your .env.
 */
const LEVELSTONE_URL = "https://books.example.com";

const worker = {
  async email(message, env) {
    const res = await fetch(`${LEVELSTONE_URL}/api/webhooks/inbound-email`, {
      method: "POST",
      headers: {
        "Content-Type": "message/rfc822",
        "X-Inbound-Secret": env.INBOUND_EMAIL_SECRET,
        "X-Envelope-To": message.to,
      },
      body: message.raw,
    });
    // An error here tells the sender's mail server to try again later, so nothing is lost while Levelstone is down.
    if (!res.ok) throw new Error(`Levelstone answered ${res.status}`);
    const { status } = await res.json();
    console.log(`Levelstone: ${status}`);
    if (status === "over_cap") throw new Error("Too many emails today");
    if (status === "unknown_address") message.setReject("No such address");
  },
};

export default worker;
