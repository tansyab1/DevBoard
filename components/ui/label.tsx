"use client";

import { Label as LabelPrimitive } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type LabelProps = ComponentProps<typeof LabelPrimitive.Root> & {
  /** "(required)" from the catalogue (`common.required`): text, never an asterisk alone. */
  requiredText?: ReactNode;
};

/** Looks disabled with a disabled `peer` before it, or a disabled field directly after it. */
export function Label({ className, requiredText, children, ...props }: LabelProps) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={cn(
        "inline-block text-sm font-medium text-foreground",
        "peer-disabled:cursor-not-allowed peer-disabled:opacity-50 has-[+:disabled]:cursor-not-allowed has-[+:disabled]:opacity-50",
        className,
      )}
      {...props}
    >
      {children}
      {requiredText && (
        <>
          {" "}
          <span className="font-regular text-muted-foreground">{requiredText}</span>
        </>
      )}
    </LabelPrimitive.Root>
  );
}
