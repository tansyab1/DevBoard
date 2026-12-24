"use client";

import { Switch as SwitchPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export type SwitchProps = ComponentProps<typeof SwitchPrimitive.Root>;

/** Needs a visible `Label`; with the label after it, `peer` dims the label of a disabled switch. */
export function Switch({ className, ...props }: SwitchProps) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        // The transparent borders become the edges of track and thumb in forced-colours mode.
        "peer relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-transparent p-px",
        "transition-[background-color,border-color] duration-(--motion-duration-fast) ease-standard",
        // The hit area is 24 px high, and 44 px on touch screens and below 768 px.
        "after:absolute after:-inset-x-px after:-inset-y-0.75 max-md:after:-inset-x-1.25 max-md:after:-inset-y-3.25 pointer-coarse:after:-inset-x-1.25 pointer-coarse:after:-inset-y-3.25",
        "data-[state=checked]:bg-primary data-[state=unchecked]:bg-input",
        "not-disabled:not-aria-disabled:hover:data-[state=checked]:bg-primary/90 not-disabled:not-aria-disabled:hover:data-[state=unchecked]:bg-muted-foreground",
        "disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "pointer-events-none block size-4 rounded-full border border-transparent",
          "duration-(--motion-duration-fast) ease-standard motion-safe:transition-[translate,background-color]",
          "data-[state=checked]:translate-x-4 data-[state=checked]:bg-primary-foreground data-[state=unchecked]:bg-background",
        )}
      />
    </SwitchPrimitive.Root>
  );
}
