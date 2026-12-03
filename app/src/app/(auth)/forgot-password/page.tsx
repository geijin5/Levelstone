import type { Metadata } from "next";
import { AuthCard } from "../card";
import { ForgotPasswordForm } from "../forms";

export const metadata: Metadata = { title: "Reset your password" };

export default function ForgotPasswordPage() {
  return (
    <AuthCard title="Reset your password" intro="Enter the email you signed up with and we'll send a link to choose a new password.">
      <ForgotPasswordForm />
    </AuthCard>
  );
}
