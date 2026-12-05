import { Banner } from "@/components/ui/feedback";
import { LEGAL } from "@/lib/brand";

/**
 * Shared bits for /privacy and /terms. REVIEWED stays false until a lawyer has read both pages;
 * while it is, each page says it's a draft. replica/deploy.md checks it before launch.
 */
export const REVIEWED = false;
export const UPDATED = "December 5, 2026";

/** a value from LEGAL, or a marker nobody can miss */
export function Fill({ value, what }: { value: string; what: string }) {
  return value ? <>{value}</> : <mark className="rounded-sm bg-warning-subtle px-1 text-fg">[to fill in: {what}]</mark>;
}

export const Entity = () => <Fill value={LEGAL.entity} what="the business that runs Levelstone (LEGAL_ENTITY)" />;
export const Contact = () =>
  LEGAL.contactEmail ? <a href={`mailto:${LEGAL.contactEmail}`} className="text-accent underline underline-offset-4">{LEGAL.contactEmail}</a> : <Fill value="" what="a contact email (SUPPORT_EMAIL)" />;
export const Jurisdiction = () => <Fill value={LEGAL.jurisdiction} what="governing law (LEGAL_JURISDICTION)" />;

export function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <article className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-display">{title}</h1>
        <p className="text-sm text-muted">Last updated {UPDATED}</p>
      </header>
      {!REVIEWED && (
        <Banner tone="warning" title="Draft for legal review">
          This page hasn’t been checked by a lawyer yet. It describes how the app works today, accurately, but the legal wording may change before launch.
        </Banner>
      )}
      <div className="flex flex-col gap-4 [&_h2]:mt-4 [&_h2]:text-xl [&_li]:ml-5 [&_li]:list-disc [&_p]:leading-relaxed [&_table]:text-sm [&_td]:border-t [&_td]:border-border [&_td]:py-2 [&_td]:pr-4 [&_td]:align-top [&_th]:pb-2 [&_th]:pr-4 [&_th]:text-left">
        {children}
      </div>
    </article>
  );
}
