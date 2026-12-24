"use client";

import { cva, type VariantProps } from "class-variance-authority";
import { Toggle as TogglePrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Also the look of `ToggleGroupItem`. */
export const toggleVariants = cva(
  [
    "relative inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border px-3 text-sm font-medium whitespace-nowrap text-muted-foreground",
    "transition-[color,background-color,border-color] duration-(--motion-duration-fast) ease-standard",
    "not-disabled:not-aria-disabled:hover:data-[state=off]:bg-muted not-disabled:not-aria-disabled:hover:data-[state=off]:text-foreground",
    "data-[state=on]:bg-accent data-[state=on]:text-accent-foreground",
    // The bar shows the state without colour. It is a border, so forced-colours mode keeps it.
    "after:absolute after:inset-x-2 after:bottom-0 after:border-b-(length:--border-width-indicator) after:border-transparent data-[state=on]:after:border-primary forced-colors:data-[state=off]:after:hidden",
    "disabled:cursor-not-allowed disabled:opacity-50",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  ],
  {
    variants: {
      variant: { default: "border-transparent", outline: "border-input" },
      size: { sm: "h-(--density-control-sm)", default: "h-(--density-control-md)" },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export type ToggleProps = ComponentProps<typeof TogglePrimitive.Root> &
  VariantProps<typeof toggleVariants>;

/** A button that stays pressed. For one choice out of several, use `ToggleGroup`. */
export function Toggle({ className, variant, size, ...props }: ToggleProps) {
  return (
    <TogglePrimitive.Root
      data-slot="toggle"
      className={cn(toggleVariants({ variant, size }), className)}
      {...props}
    />
  );
}
