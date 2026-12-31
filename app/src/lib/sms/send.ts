import "server-only";

/**
 * Text messages through Twilio's REST API. Set on the server (deploy/.env):
 *   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM (your Twilio number, +1...) or
 *   TWILIO_MESSAGING_SERVICE_SID (MG...), which is how a registered US number is used.
 * Without them, texting is off and the alerts page says so.
 */

export type SmsResult = "ok" | "bad_number" | "stopped" | "failed";
export type SmsSend = (to: string, body: string) => Promise<{ result: SmsResult; detail?: string }>;

export const smsConfigured = () => !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && (process.env.TWILIO_FROM || process.env.TWILIO_MESSAGING_SERVICE_SID));

/** a US number typed any way ((406) 555-0100, 406.555.0100, +1 406...), or any number with +country code */
export function normalizePhone(raw: string): string | null {
  const t = raw.trim();
  const digits = t.replace(/\D/g, "");
  if (t.startsWith("+")) return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
  if (digits.length === 10 && /^[2-9]/.test(digits)) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1") && /^[2-9]/.test(digits[1])) return `+${digits}`;
  return null;
}
export const maskPhone = (p: string) => `•••-•••-${p.slice(-4)}`;

export const twilioSend: SmsSend = async (to, body) => {
  const sid = process.env.TWILIO_ACCOUNT_SID!, token = process.env.TWILIO_AUTH_TOKEN!;
  const form = new URLSearchParams({ To: to, Body: body });
  if (process.env.TWILIO_MESSAGING_SERVICE_SID) form.set("MessagingServiceSid", process.env.TWILIO_MESSAGING_SERVICE_SID);
  else form.set("From", process.env.TWILIO_FROM!);
  try {
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: "POST", body: form, signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded" },
    });
    if (r.ok) return { result: "ok" };
    const e = (await r.json().catch(() => ({}))) as { code?: number; message?: string };
    // 21211/21614: not a number that can get texts; 21610: they replied STOP
    if (e.code === 21211 || e.code === 21614 || e.code === 21217) return { result: "bad_number", detail: e.message };
    if (e.code === 21610) return { result: "stopped", detail: e.message };
    return { result: "failed", detail: e.message ?? `Twilio answered ${r.status}` };
  } catch (err) {
    return { result: "failed", detail: (err as Error).message };
  }
};
