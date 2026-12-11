"use client";
import * as React from "react";
import { cn } from "./cn";
import { inputStyles } from "./styles";
import { amountText, evalAmount } from "./format";


type FieldCtx = { id: string; describedBy?: string; invalid: boolean };
const Ctx = React.createContext<FieldCtx | null>(null);
export const useField = () => React.useContext(Ctx);

/**
 * Label + control + help/error, wired with ids. The child control reads the context, so
 * `<Field label="Due date" error={...}><Input /></Field>` is fully labelled and described.
 */
export function Field({
  label,
  help,
  error,
  required,
  hideLabel,
  className,
  children,
}: {
  label: string;
  help?: React.ReactNode;
  error?: string;
  required?: boolean;
  hideLabel?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const id = React.useId();
  const helpId = help ? `${id}-help` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const describedBy = [errId, helpId].filter(Boolean).join(" ") || undefined;
  return (
    <Ctx.Provider value={{ id, describedBy, invalid: !!error }}>
      <div className={cn("flex flex-col gap-1", className)}>
        <label htmlFor={id} className={cn("text-xs text-muted", hideLabel && "sr-only")}>
          {label}
          {required && <span aria-hidden className="text-danger"> *</span>}
        </label>
        {children}
        {error && (
          <p id={errId} className="text-xs text-danger">
            {error}
          </p>
        )}
        {help && !error && (
          <p id={helpId} className="text-xs text-muted">
            {help}
          </p>
        )}
      </div>
    </Ctx.Provider>
  );
}

function useFieldProps(props: { id?: string; "aria-describedby"?: string; "aria-invalid"?: unknown }) {
  const f = useField();
  return {
    id: props.id ?? f?.id,
    "aria-describedby": props["aria-describedby"] ?? f?.describedBy,
    "aria-invalid": (props["aria-invalid"] as boolean | undefined) ?? (f?.invalid || undefined),
  };
}

/**
 * Puts text in a controlled input the way typing would, so the form's own onChange sees it.
 * React tracks the value it set, so the native setter is used and an input event is sent.
 */
export function setInputText(el: HTMLInputElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Number fields (inputMode="decimal") work out sums on leaving the field: "12.50*3" becomes 37.50. */
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, onBlur, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(inputStyles, "h-control-md", className)}
      {...props}
      {...useFieldProps(props)}
      onBlur={(e) => {
        if (props.inputMode === "decimal" && !props.readOnly) {
          const v = evalAmount(e.currentTarget.value);
          if (v != null) setInputText(e.currentTarget, amountText(v));
        }
        onBlur?.(e);
      }}
    />
  ),
);
Input.displayName = "Input";

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, rows = 3, ...props }, ref) => (
    <textarea ref={ref} rows={rows} className={cn(inputStyles, "py-2", className)} {...props} {...useFieldProps(props)} />
  ),
);
Textarea.displayName = "Textarea";

/** native select: right for short fixed lists (terms, account type). Long lists use Combobox. */
export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        inputStyles,
        "h-control-md appearance-none bg-[length:16px] bg-[right_8px_center] bg-no-repeat pr-8",
        "bg-[url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2359626f' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")]",
        className,
      )}
      {...props}
      {...useFieldProps(props)}
    >
      {children}
    </select>
  ),
);
Select.displayName = "Select";
