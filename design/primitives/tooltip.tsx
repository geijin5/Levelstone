"use client";
import * as React from "react";
import * as T from "@radix-ui/react-tooltip";

/** Tooltip for supplementary text only (never the only label). Opens on hover and keyboard focus. */
export function Tooltip({ content, children }: { content: React.ReactNode; children: React.ReactElement }) {
  return (
    <T.Provider delayDuration={300}>
      <T.Root>
        <T.Trigger asChild>{children}</T.Trigger>
        <T.Portal>
          <T.Content sideOffset={4} className="z-(--ds-z-popover) max-w-64 rounded-sm bg-fg px-2 py-1 text-xs text-bg shadow-pop">
            {content}
          </T.Content>
        </T.Portal>
      </T.Root>
    </T.Provider>
  );
}
