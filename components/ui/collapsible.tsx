"use client";

import { Collapsible as CollapsiblePrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export type CollapsibleProps = ComponentProps<typeof CollapsiblePrimitive.Root>;

export function Collapsible(props: CollapsibleProps) {
  return <CollapsiblePrimitive.Root data-slot="collapsible" {...props} />;
}

export type CollapsibleTriggerProps = ComponentProps<typeof CollapsiblePrimitive.Trigger>;

/** With `asChild`, the look comes from the child, for example a `Button`. */
export function CollapsibleTrigger({ className, asChild, ...props }: CollapsibleTriggerProps) {
  return (
    <CollapsiblePrimitive.Trigger
      data-slot="collapsible-trigger"
      asChild={asChild}
      className={cn(
        !asChild && [
          "inline-flex min-h-(--density-control-xs) items-center gap-1.5 rounded-md text-start text-sm font-medium text-foreground",
          "not-disabled:hover:underline underline-offset-4 disabled:cursor-not-allowed disabled:opacity-50",
        ],
        className,
      )}
      {...props}
    />
  );
}

export type CollapsibleContentProps = ComponentProps<typeof CollapsiblePrimitive.Content>;

/** Fades in and never animates its height (design-system.md §5). Closed content is not rendered. */
export function CollapsibleContent({ className, ...props }: CollapsibleContentProps) {
  return (
    <CollapsiblePrimitive.Content
      data-slot="collapsible-content"
      className={cn(
        "duration-(--motion-duration-fast) ease-standard data-[state=open]:animate-in data-[state=open]:fade-in-0",
        className,
      )}
      {...props}
    />
  );
}
