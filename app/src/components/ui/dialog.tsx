"use client";
import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn, focusRing } from "./cn";
import { Button } from "./button";

/**
 * Radix dialog: focus trapped and returned to the trigger, Esc closes, aria-modal, title and
 * description wired. Panels are exported on their own so they can render statically (gallery).
 */
export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

const overlay = "fixed inset-0 z-(--ds-z-modal) bg-overlay";

export function DialogPanel({
  title,
  description,
  size = "md",
  footer,
  children,
  className,
  closeSlot,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  size?: "sm" | "md" | "lg";
  footer?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  closeSlot?: React.ReactNode;
}) {
  const w = { sm: "max-w-modal-sm", md: "max-w-modal-md", lg: "max-w-modal-lg" }[size];
  return (
    <div className={cn("flex w-full flex-col rounded-lg bg-bg text-fg shadow-overlay", w, className)}>
      <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-3">
        <div>
          <h2 className="text-lg">{title}</h2>
          {description && <p className="mt-1 text-sm text-muted">{description}</p>}
        </div>
        {closeSlot}
      </div>
      {children && <div data-dialog-body className="px-6 pb-4 text-sm">{children}</div>}
      {footer && <div className="flex justify-end gap-2 border-t border-border px-6 py-3">{footer}</div>}
    </div>
  );
}

const CloseX = () => (
  <DialogPrimitive.Close aria-label="Close" className={cn("grid size-8 place-items-center rounded-sm text-muted hover:bg-surface-sunken", focusRing)}>
    <X aria-hidden className="size-4" />
  </DialogPrimitive.Close>
);

export function DialogContent({
  title,
  description,
  size,
  footer,
  children,
}: Omit<React.ComponentProps<typeof DialogPanel>, "closeSlot">) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={overlay} />
      <DialogPrimitive.Content
        // focus the first field in the body (not the close button) so typing and Enter work at once
        onOpenAutoFocus={(e) => {
          const el = (e.currentTarget as HTMLElement).querySelector<HTMLElement>("[data-autofocus], [data-dialog-body] input, [data-dialog-body] select, [data-dialog-body] textarea");
          if (el) { e.preventDefault(); el.focus(); }
        }}
        className="fixed top-1/2 left-1/2 z-(--ds-z-modal) w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 outline-none"
        {...(!description && { "aria-describedby": undefined })}
      >
        <DialogPanel
          size={size}
          footer={footer}
          closeSlot={<CloseX />}
          title={<DialogPrimitive.Title asChild><span>{title}</span></DialogPrimitive.Title>}
          description={description && <DialogPrimitive.Description asChild><span>{description}</span></DialogPrimitive.Description>}
        >
          {children}
        </DialogPanel>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/**
 * Confirm / destructive confirm. Focus starts on Cancel for destructive actions so Enter doesn't
 * delete by accident. Used for: void, delete, finish reconciliation with a difference, edit a reconciled txn.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  body,
  confirmLabel,
  destructive,
  loading,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  body: React.ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
}) {
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={overlay} />
        <DialogPrimitive.Content
          role="alertdialog"
          onOpenAutoFocus={(e) => {
            if (destructive) {
              e.preventDefault();
              cancelRef.current?.focus();
            }
          }}
          className="fixed top-1/2 left-1/2 z-(--ds-z-modal) w-[calc(100vw-32px)] max-w-modal-sm -translate-x-1/2 -translate-y-1/2 outline-none"
        >
          <DialogPanel
            size="sm"
            title={<DialogPrimitive.Title asChild><span>{title}</span></DialogPrimitive.Title>}
            footer={
              <>
                <DialogPrimitive.Close asChild>
                  <Button ref={cancelRef} variant="secondary">Cancel</Button>
                </DialogPrimitive.Close>
                <Button variant={destructive ? "danger" : "primary"} loading={loading} onClick={onConfirm}>
                  {confirmLabel}
                </Button>
              </>
            }
          >
            <DialogPrimitive.Description asChild>
              <div className="text-muted">{body}</div>
            </DialogPrimitive.Description>
          </DialogPanel>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </Dialog>
  );
}

/** right-hand drawer: customer form (S18), report customize (S40). Same a11y as Dialog. */
export function SlideOverPanel({
  title,
  footer,
  children,
  closeSlot,
  className,
}: {
  title: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  closeSlot?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex h-full w-full max-w-slideover flex-col bg-bg text-fg shadow-overlay", className)}>
      <div className="flex h-form-header items-center justify-between border-b border-border px-6">
        <h2 className="text-lg">{title}</h2>
        {closeSlot}
      </div>
      <div className="flex-1 overflow-y-auto px-6 py-4">{children}</div>
      {footer && <div className="flex justify-end gap-2 border-t border-border px-6 py-3">{footer}</div>}
    </div>
  );
}

export function SlideOverContent({ title, footer, children }: { title: string; footer?: React.ReactNode; children: React.ReactNode }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={overlay} />
      <DialogPrimitive.Content aria-describedby={undefined} className="fixed inset-y-0 right-0 z-(--ds-z-modal) flex w-full max-w-slideover outline-none">
        <SlideOverPanel title={<DialogPrimitive.Title asChild><span>{title}</span></DialogPrimitive.Title>} footer={footer} closeSlot={<CloseX />}>
          {children}
        </SlideOverPanel>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
