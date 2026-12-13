import { APP_NAME, BRAND_COLORS as C } from "@/lib/brand";
/**
 * Account emails. Plain words, one action each, text + simple HTML. Written for this app.
 * No tracking pixels in account mail.
 */
export type AuthTemplate = "verify_email" | "sign_in" | "reset_password" | "account_exists" | "password_changed" | "account_deleted" | "two_step_on" | "two_step_off";

export type Rendered = { subject: string; text: string; html: string };

const appName = () => APP_NAME;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function layout(lines: string[], action?: { label: string; url: string }, after: string[] = []): { text: string; html: string } {
  const text = [...lines, ...(action ? ["", `${action.label}: ${action.url}`] : []), ...(after.length ? ["", ...after] : []), "", `— ${appName()}`].join("\n");
  const p = (s: string) => `<p style="margin:0 0 16px">${esc(s)}</p>`;
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:${C.surface};font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.5;color:${C.ink}">
<div style="max-width:480px;margin:0 auto;background:${C.bg};border:1px solid ${C.border};border-radius:8px;padding:28px">
${lines.map(p).join("\n")}
${action ? `<p style="margin:24px 0"><a href="${esc(action.url)}" style="display:inline-block;background:${C.accent};color:${C.onAccent};text-decoration:none;font-weight:600;padding:10px 18px;border-radius:6px">${esc(action.label)}</a></p>
<p style="margin:0 0 16px;font-size:13px;color:${C.muted}">Or paste this link into your browser:<br><span style="word-break:break-all">${esc(action.url)}</span></p>` : ""}
${after.map(p).join("\n")}
<p style="margin:24px 0 0;font-size:13px;color:${C.muted}">— ${esc(appName())}</p>
</div></body></html>`;
  return { text, html };
}
// Email clients ignore CSS variables and stylesheets, so these few inline colours are the one place
// raw values are allowed. They mirror the placeholder tokens; replica-brand updates both together.

export function render(t: AuthTemplate, v: { url?: string; resetUrl?: string }): Rendered {
  const name = appName();
  switch (t) {
    case "verify_email":
      return { subject: `Confirm your email for ${name}`, ...layout(
        ["Thanks for signing up. Confirm this is your email address and you can start on your books.", "The link works for 24 hours."],
        { label: "Confirm my email", url: v.url! },
        ["Didn't sign up? Ignore this email and nothing happens."]) };
    case "sign_in":
      return { subject: `Your ${name} sign-in link`, ...layout(
        ["Here's the link you asked for. It signs you in once and stops working after 15 minutes."],
        { label: "Sign in", url: v.url! },
        ["Didn't ask for this? Ignore it. Nobody can use it without access to this inbox."]) };
    case "reset_password":
      return { subject: `Reset your ${name} password`, ...layout(
        ["Someone, hopefully you, asked to reset your password. The link works for 30 minutes.", "Resetting signs you out on every device."],
        { label: "Choose a new password", url: v.url! },
        ["If this wasn't you, ignore this email. Your password stays the same."]) };
    case "account_exists":
      return { subject: `You already have a ${name} account`, ...layout(
        ["Someone tried to sign up with this email address, but it already has an account.", "If that was you, sign in instead."],
        { label: "Sign in", url: v.url! },
        [`Forgot your password? Reset it here: ${v.resetUrl}`, "If it wasn't you, you can ignore this email."]) };
    case "password_changed":
      return { subject: `Your ${name} password was changed`, ...layout(
        ["Your password was just changed, and every other device was signed out.", "If you didn't do this, reset your password now and check who has access to your email."],
        v.url ? { label: "Reset my password", url: v.url } : undefined) };
    case "two_step_on":
      return { subject: `Two-step sign-in is on for ${name}`, ...layout(
        ["Signing in now takes your password and a code from your authenticator app. Every other device was signed out.", "Keep your backup codes somewhere safe: they get you in if you lose your phone.", "If you didn't do this, reset your password now and tell whoever runs the server."],
        v.url ? { label: "Reset my password", url: v.url } : undefined) };
    case "two_step_off":
      return { subject: `Two-step sign-in is off for ${name}`, ...layout(
        ["Signing in now takes only your password.", "If you didn't do this, reset your password now, then turn two-step sign-in back on from your account page."],
        v.url ? { label: "Reset my password", url: v.url } : undefined) };
    case "account_deleted":
      return { subject: `Your ${name} account is deleted`, ...layout(
        ["Your account has been deleted, along with any books only you had access to. This can't be undone.", "Thanks for trying it."]) };
  }
}
