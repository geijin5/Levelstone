"use client";
import { useActionState } from "react";
import Link from "next/link";
import { Banner, Button, Field, Input } from "@/components/ui";
import {
  changePasswordAction, confirmLinkAction, deleteAccountAction, forgotPasswordAction, resetPasswordAction,
  signInAction, signInLinkAction, signUpAction, twoStepAction, type FormState,
} from "./actions";

const err = (s: FormState, field: string) => (s.field === field ? s.error : undefined);
const topError = (s: FormState, fields: string[]) => (s.error && !fields.includes(s.field ?? "") ? s.error : null);

export function SignUpForm() {
  const [s, act, pending] = useActionState(signUpAction, {});
  return (
    <form action={act} className="flex flex-col gap-4" noValidate>
      {topError(s, ["email", "password"]) && <Banner tone="danger" title={topError(s, ["email", "password"])!} />}
      <Field label="Email" required>
        <Input name="email" type="email" autoComplete="email" defaultValue={s.email} autoFocus required maxLength={254} />
      </Field>
      <Field label="Password" required help="At least 10 characters. A few unrelated words works well.">
        <Input name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={200} />
      </Field>
      <Button type="submit" loading={pending}>Create account</Button>
      <p className="text-sm text-muted">Already have one? <Link className="text-accent underline underline-offset-2" href="/sign-in">Sign in</Link></p>
    </form>
  );
}

export function SignInForm({ next }: { next?: string }) {
  const [s, act, pending] = useActionState(signInAction, {});
  return (
    <form action={act} className="flex flex-col gap-4" noValidate>
      {s.error && <Banner tone="danger" title={s.error} />}
      <input type="hidden" name="next" value={next ?? "/"} />
      <Field label="Email" required>
        <Input name="email" type="email" autoComplete="username" defaultValue={s.email} autoFocus required />
      </Field>
      <Field label="Password" required>
        <Input name="password" type="password" autoComplete="current-password" required />
      </Field>
      <Button type="submit" loading={pending}>Sign in</Button>
      <div className="flex flex-col gap-1 text-sm">
        <Link className="text-accent hover:underline" href="/sign-in/link">Email me a sign-in link instead</Link>
        <Link className="text-accent hover:underline" href="/forgot-password">Forgot your password?</Link>
      </div>
      <p className="text-sm text-muted">New here? <Link className="text-accent underline underline-offset-2" href="/sign-up">Create an account</Link></p>
    </form>
  );
}

/** the second step of signing in */
export function TwoStepForm({ next }: { next: string }) {
  const [s, act, pending] = useActionState(twoStepAction, {});
  if (s.field === "ticket") {
    return (
      <div className="flex flex-col gap-4">
        <Banner tone="warning" title={s.error!} />
        <Link className="text-sm text-accent hover:underline" href="/sign-in">Back to sign in</Link>
      </div>
    );
  }
  return (
    <form action={act} className="flex flex-col gap-4" noValidate>
      {topError(s, ["code"]) && <Banner tone="danger" title={topError(s, ["code"])!} />}
      <input type="hidden" name="next" value={next} />
      <Field label="Code" required error={err(s, "code")} help="Lost your phone? Enter one of your backup codes instead.">
        <Input name="code" autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} autoFocus required maxLength={20} className="num text-lg tracking-widest" />
      </Field>
      <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
        <input type="checkbox" name="remember" className="size-4 accent-(--ds-color-accent)" />Don’t ask again on this device for 30 days
      </label>
      <Button type="submit" loading={pending}>Continue</Button>
      <Link className="text-sm text-accent hover:underline" href="/sign-in">Back to sign in</Link>
    </form>
  );
}

function EmailOnlyForm({ action, button }: { action: typeof signInLinkAction; button: string }) {
  const [s, act, pending] = useActionState(action, {});
  return (
    <form action={act} className="flex flex-col gap-4" noValidate>
      {s.error && <Banner tone="danger" title={s.error} />}
      <Field label="Email" required>
        <Input name="email" type="email" autoComplete="email" defaultValue={s.email} autoFocus required />
      </Field>
      <Button type="submit" loading={pending}>{button}</Button>
      <Link className="text-sm text-accent hover:underline" href="/sign-in">Back to sign in</Link>
    </form>
  );
}
export const SignInLinkForm = () => <EmailOnlyForm action={signInLinkAction} button="Send me a link" />;
export const ForgotPasswordForm = () => <EmailOnlyForm action={forgotPasswordAction} button="Send reset link" />;

export function ConfirmLinkForm({ token, kind }: { token: string; kind: "verify_email" | "sign_in" }) {
  const [s, act, pending] = useActionState(confirmLinkAction, {});
  if (s.error) {
    return (
      <div className="flex flex-col gap-4">
        <Banner tone="warning" title={s.error}>Links work once, for a limited time.</Banner>
        <Link className="text-sm text-accent hover:underline" href={kind === "sign_in" ? "/sign-in/link" : "/sign-in"}>
          {kind === "sign_in" ? "Send a new sign-in link" : "Sign in to get a new confirmation link"}
        </Link>
      </div>
    );
  }
  return (
    <form action={act} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="kind" value={kind} />
      <Button type="submit" loading={pending} autoFocus>{kind === "sign_in" ? "Sign in" : "Confirm and continue"}</Button>
    </form>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const [s, act, pending] = useActionState(resetPasswordAction, {});
  return (
    <form action={act} className="flex flex-col gap-4" noValidate>
      {topError(s, ["confirm"]) && (
        <Banner tone="danger" title={topError(s, ["confirm"])!}>
          <Link className="text-accent hover:underline" href="/forgot-password">Send a new reset link</Link>
        </Banner>
      )}
      <input type="hidden" name="token" value={token} />
      <Field label="New password" required help="At least 10 characters">
        <Input name="password" type="password" autoComplete="new-password" autoFocus required minLength={10} />
      </Field>
      <Field label="Type it again" required error={err(s, "confirm")}>
        <Input name="confirm" type="password" autoComplete="new-password" required />
      </Field>
      <Button type="submit" loading={pending}>Save and sign in</Button>
    </form>
  );
}

export function ChangePasswordForm() {
  const [s, act, pending] = useActionState(changePasswordAction, {});
  return (
    <form action={act} className="flex max-w-sm flex-col gap-4" noValidate>
      {s.done && <Banner tone="success" title="Password changed">Other devices were signed out.</Banner>}
      {topError(s, ["current", "confirm"]) && <Banner tone="danger" title={topError(s, ["current", "confirm"])!} />}
      <Field label="Current password" required error={err(s, "current")}>
        <Input name="current" type="password" autoComplete="current-password" required />
      </Field>
      <Field label="New password" required help="At least 10 characters">
        <Input name="next" type="password" autoComplete="new-password" required minLength={10} />
      </Field>
      <Field label="New password again" required error={err(s, "confirm")}>
        <Input name="confirm" type="password" autoComplete="new-password" required />
      </Field>
      <div><Button type="submit" variant="secondary" loading={pending}>Change password</Button></div>
    </form>
  );
}

export function DeleteAccountForm({ disabled }: { disabled: boolean }) {
  const [s, act, pending] = useActionState(deleteAccountAction, {});
  return (
    <form action={act} className="flex max-w-sm flex-col gap-4" noValidate>
      {topError(s, ["password", "confirm"]) && <Banner tone="danger" title={topError(s, ["password", "confirm"])!} />}
      <Field label="Your password" required error={err(s, "password")}>
        <Input name="password" type="password" autoComplete="current-password" required disabled={disabled} />
      </Field>
      <Field label="Type DELETE to confirm" required error={err(s, "confirm")}>
        <Input name="confirm" autoComplete="off" required disabled={disabled} />
      </Field>
      <div><Button type="submit" variant="danger" loading={pending} disabled={disabled}>Delete my account</Button></div>
    </form>
  );
}
