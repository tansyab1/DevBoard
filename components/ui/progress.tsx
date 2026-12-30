"use client";

import { cva, type VariantProps } from "class-variance-authority";
import { Progress as ProgressPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const progressVariants = cva(
  // The outer border only exists in forced-colours mode, where the track loses its colour.
  "relative w-full overflow-hidden rounded-sm bg-muted forced-colors:border",
  {
    variants: { size: { sm: "h-1 forced-colors:h-1.5", default: "h-2 forced-colors:h-2.5" } },
    defaultVariants: { size: "default" },
  },
);

/** A border and not a background, because forced-colours mode removes backgrounds. */
const indicatorVariants = cva("border-primary", {
  variants: {
    size: { sm: "border-b-4", default: "border-b-8" },
    variant: { default: "", budget: "", milestone: "data-[state=complete]:border-success" },
    isKnown: {
      true: "transition-transform duration-(--motion-duration-normal) ease-standard",
      // In the centre, so that it does not look like a value, also when the pulse stands still.
      false: "mx-auto w-1/3 animate-pulse",
    },
  },
  defaultVariants: { size: "default", variant: "default" },
});

type AccessibleName =
  | { "aria-label": string; "aria-labelledby"?: string }
  | { "aria-labelledby": string; "aria-label"?: string };

export type ProgressProps = Omit<
  ComponentProps<typeof ProgressPrimitive.Root>,
  "children" | "asChild" | "aria-label" | "aria-labelledby"
> &
  VariantProps<typeof progressVariants> &
  Pick<VariantProps<typeof indicatorVariants>, "variant"> &
  AccessibleName;

/**
 * Show the value as text next to the bar. Without a `value`, or with a `max` of 0, the progress is
 * unknown. Screen readers hear a percentage; `aria-valuetext` replaces it ("37 of 100"). `budget`
 * marks the cap at 50%.
 */
export function Progress({ className, size, variant, value, max = 100, ...props }: ProgressProps) {
  const isKnown = typeof value === "number" && Number.isFinite(value) && max > 0;
  const known = isKnown ? Math.min(Math.max(value, 0), max) : null;

  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      className={cn(progressVariants({ size }), className)}
      {...props}
      value={known}
      max={max > 0 ? max : undefined}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className={indicatorVariants({ size, variant, isKnown })}
        style={
          known === null ? undefined : { transform: `translateX(${(known / max) * 100 - 100}%)` }
        }
      />
      {variant === "budget" && (
        <span
          data-slot="progress-cap"
          aria-hidden="true"
          // The edges in the page colour separate the line from the bar.
          className="absolute inset-y-0 left-1/2 w-1 -translate-x-1/2 border-x border-background bg-foreground forced-colors:border-[Canvas] forced-colors:bg-[CanvasText]"
        />
      )}
    </ProgressPrimitive.Root>
  );
}
