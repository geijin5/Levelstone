import * as React from "react";

export function PageHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border px-4 py-5 lg:px-8">
      <div className="min-w-0">
        <h1 className="text-lg wrap-anywhere">{title}</h1>
        {description && <p className="mt-0.5 text-sm text-muted wrap-anywhere">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function PageBody({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`px-4 py-6 lg:px-8 ${className}`}>{children}</div>;
}

/** skeleton used as the Suspense fallback for list pages */
export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className="flex flex-col gap-3">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex gap-4">
          <div className="h-5 w-24 animate-pulse rounded-sm bg-surface-sunken" />
          <div className="h-5 flex-1 animate-pulse rounded-sm bg-surface-sunken" />
          <div className="h-5 w-24 animate-pulse rounded-sm bg-surface-sunken" />
        </div>
      ))}
    </div>
  );
}
