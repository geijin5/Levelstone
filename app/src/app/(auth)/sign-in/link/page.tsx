import type { Metadata } from "next";
import { AuthCard } from "../../card";
import { SignInLinkForm } from "../../forms";

export const metadata: Metadata = { title: "Sign in with an email link" };

export default function SignInLinkPage() {
  return (
    <AuthCard title="Sign in with a link" intro="We'll email you a link that signs you in once. No password needed.">
      <SignInLinkForm />
    </AuthCard>
  );
}
