import * as React from "react";
import { cn } from "./cn";

export type Status =
  | "draft" | "sent" | "viewed" | "overdue" | "paid" | "partial" | "deposited" | "voided"
  | "pending" | "accepted" | "rejected" | "closed" | "open" | "filed" | "for_review" | "excluded" | "reconciled" | "cleared";

const tone: Record<Status, "neutral" | "info" | "success" | "warning" | "danger"> = {
  draft: "neutral", voided: "neutral", closed: "neutral", excluded: "neutral",
  sent: "info", viewed: "info", open: "info", pending: "info", for_review: "info", cleared: "info",
  paid: "success", deposited: "success", accepted: "success", filed: "success", reconciled: "success",
  partial: "warning",
  overdue: "danger", rejected: "danger",
};
const styles = {
  neutral: "bg-neutral-subtle text-muted",
  info: "bg-info-subtle text-info",
  success: "bg-success-subtle text-success",
  warning: "bg-warning-subtle text-warning",
  danger: "bg-danger-subtle text-danger",
};
const labels: Partial<Record<Status, string>> = { partial: "Partly paid", for_review: "To review" };

/** status as text + colour (never colour alone). Optional detail, e.g. "Overdue · 12 days". */
export function StatusPill({ status, label: custom, detail, className }: { status: Status; label?: string; detail?: string; className?: string }) {
  const label = custom ?? labels[status] ?? status.charAt(0).toUpperCase() + status.slice(1);
  return (
    <span className={cn("inline-flex h-6 items-center gap-1 rounded-pill px-2 text-xs whitespace-nowrap", styles[tone[status]], className)}>
      <span aria-hidden className="size-1.5 rounded-pill bg-current" />
      {label}
      {detail && <span className="font-normal">· {detail}</span>}
    </span>
  );
}
