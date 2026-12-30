"use client";

import { Tooltip as TooltipPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** design-system.md §7. Focus shows a tooltip at once. */
const HOVER_DELAY_MS = 300;

export type TooltipProps = Pick<
  ComponentProps<typeof TooltipPrimitive.Root>,
  "children" | "open" | "defaultOpen" | "onOpenChange"
>;

/**
 * Repeats the name of an icon button or a rail item. Never the only place of information, because
 * touch does not show it, and never with a link or a button inside.
 */
export function Tooltip(props: TooltipProps) {
  return (
    <TooltipPrimitive.Provider delayDuration={HOVER_DELAY_MS}>
      <TooltipPrimitive.Root {...props} />
    </TooltipPrimitive.Provider>
  );
}

export type TooltipTriggerProps = ComponentProps<typeof TooltipPrimitive.Trigger>;

/** The control keeps its own accessible name; the tooltip only describes it. */
export function TooltipTrigger(props: TooltipTriggerProps) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

export type TooltipContentProps = ComponentProps<typeof TooltipPrimitive.Content>;

/** Text, and a `Kbd` if the control has a key. */
export function TooltipContent({ className, ...props }: TooltipContentProps) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={4}
        collisionPadding={8}
        className={cn(
          "z-(--z-dropdown) flex max-w-[min(--spacing(80),var(--radix-tooltip-content-available-width))] items-center gap-2 rounded-lg border bg-popover px-2 py-1 text-xs wrap-anywhere text-popover-foreground shadow-2",
          "animate-in duration-(--motion-duration-fast) ease-out-expo fade-in-0",
          "data-[state=closed]:animate-out data-[state=closed]:ease-in data-[state=closed]:fade-out-0",
          "motion-safe:data-[side=bottom]:slide-in-from-top-1 motion-safe:data-[side=top]:slide-in-from-bottom-1",
          "motion-safe:data-[side=left]:slide-in-from-right-1 motion-safe:data-[side=right]:slide-in-from-left-1",
          className,
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  );
}
