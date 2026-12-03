export function AuthCard({ title, intro, children }: { title: string; intro?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-bg p-6 shadow-sm sm:p-8" aria-labelledby="auth-title">
      <h1 id="auth-title" className="text-xl font-semibold">{title}</h1>
      {intro && <p className="mt-1 text-sm text-muted">{intro}</p>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

/** placeholder while a page that reads the URL or cookie streams in */
export const CardSkeleton = () => <div role="status" aria-busy="true" aria-label="Loading" className="h-80 animate-pulse rounded-lg bg-surface-sunken" />;
