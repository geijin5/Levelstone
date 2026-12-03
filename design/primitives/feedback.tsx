"use client";
import * as React from "react";
import * as ToastPrimitive from "@radix-ui/react-toast";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { cn, focusRing } from "./cn";

type Tone = "info" | "success" | "warning" | "danger";
const icon = { info: Info, success: CheckCircle2, warning: AlertTriangle, danger: XCircle };
const tones = {
  info: "border-info/30 bg-info-subtle text-info",
  success: "border-success/30 bg-success-subtle text-success",
  warning: "border-warning/30 bg-warning-subtle text-warning",
  danger: "border-danger/30 bg-danger-subtle text-danger",
};

/**
 * Inline banner: closed-period notice on a form, bank connection broken, voided transaction.
 * danger/warning use role=alert (announced at once); info/success use role=status.
 */
export function Banner({
  tone = "info",
  title,
  children,
  action,
  onDismiss,
  className,
}: {
  tone?: Tone;
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
  onDismiss?: () => void;
  className?: string;
}) {
  const Icon = icon[tone];
  return (
    <div role={tone === "danger" || tone === "warning" ? "alert" : "status"} className={cn("flex gap-3 rounded-md border px-4 py-3 text-sm", tones[tone], className)}>
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="flex-1">
        <p className="font-semibold">{title}</p>
        {children && <div className="mt-0.5 text-fg">{children}</div>}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
      {onDismiss && (
        <button type="button" aria-label="Dismiss" onClick={onDismiss} className={cn("grid size-6 place-items-center rounded-sm", focusRing)}>
          <X aria-hidden className="size-4" />
        </button>
      )}
    </div>
  );
}

/** the visual card, used by Toaster and the gallery */
export function ToastCard({ tone = "success", title, description, action }: { tone?: Tone; title: string; description?: string; action?: React.ReactNode }) {
  const Icon = icon[tone];
  return (
    <div className="flex w-[360px] items-start gap-3 rounded-md border border-border bg-bg p-3 text-sm shadow-pop">
      <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", { info: "text-info", success: "text-success", warning: "text-warning", danger: "text-danger" }[tone])} />
      <div className="flex-1">
        <p className="font-semibold text-fg">{title}</p>
        {description && <p className="text-muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}

type ToastItem = { id: number; tone?: Tone; title: string; description?: string; undo?: () => void };
const ToastCtx = React.createContext<(t: Omit<ToastItem, "id">) => void>(() => {});
export const useToast = () => React.useContext(ToastCtx);

/**
 * Radix toasts: announced politely, F8 jumps to the region, swipe/Esc dismiss, pause on hover/focus.
 * Success toasts auto-dismiss after 5s; a toast with Undo stays 8s (time to read and act: WCAG 2.2.1).
 */
export function Toaster({ children }: { children: React.ReactNode }) {
  const [items, setItems] = React.useState<ToastItem[]>([]);
  const push = React.useCallback((t: Omit<ToastItem, "id">) => setItems((xs) => [...xs, { ...t, id: Date.now() + Math.random() }]), []);
  return (
    <ToastCtx.Provider value={push}>
      <ToastPrimitive.Provider swipeDirection="right">
        {children}
        {items.map((t) => (
          <ToastPrimitive.Root
            key={t.id}
            duration={t.undo ? 8000 : 5000}
            type={t.tone === "danger" ? "foreground" : "background"}
            onOpenChange={(o) => !o && setItems((xs) => xs.filter((x) => x.id !== t.id))}
          >
            <ToastCard
              tone={t.tone}
              title={t.title}
              description={t.description}
              action={
                t.undo && (
                  <ToastPrimitive.Action altText="Undo" asChild>
                    <button type="button" onClick={t.undo} className={cn("rounded-sm font-semibold text-accent hover:underline", focusRing)}>Undo</button>
                  </ToastPrimitive.Action>
                )
              }
            />
          </ToastPrimitive.Root>
        ))}
        <ToastPrimitive.Viewport className="fixed right-4 bottom-4 z-(--ds-z-toast) flex flex-col gap-2 outline-none" />
      </ToastPrimitive.Provider>
    </ToastCtx.Provider>
  );
}
