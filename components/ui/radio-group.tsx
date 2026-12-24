"use client";

import { cva } from "class-variance-authority";
import { CircleIcon } from "lucide-react";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type RadioGroupProps = ComponentProps<typeof RadioGroupPrimitive.Root>;

/**
 * Name it with `aria-label` or `aria-labelledby`. For an error, set `aria-invalid` and name the
 * message in `aria-describedby`.
 */
export function RadioGroup({ className, ...props }: RadioGroupProps) {
  return (
    <RadioGroupPrimitive.Root
      data-slot="radio-group"
      className={cn("group/radio-group grid gap-3", className)}
      {...props}
    />
  );
}

const radioGroupItemVariants = cva(
  "peer group/radio relative disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      variant: {
        // The circle has 16 px and the hit area 24 px.
        default: "inline-flex shrink-0 rounded-full after:absolute after:-inset-1",
        tile: [
          "flex min-w-0 flex-col gap-3 rounded-lg border border-input p-3 text-start text-sm font-medium text-foreground",
          "transition-[border-color] duration-(--motion-duration-instant) ease-standard data-[state=checked]:border-primary",
          "not-disabled:not-aria-disabled:hover:data-[state=unchecked]:border-muted-foreground",
          "group-aria-invalid/radio-group:border-destructive",
        ],
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export type RadioGroupItemProps = Omit<
  ComponentProps<typeof RadioGroupPrimitive.Item>,
  "children"
> &
  (
    | { variant?: "default"; preview?: never; children?: never }
    /** The whole tile is the radio button, and `children` is its visible name. */
    | { variant: "tile"; preview?: ReactNode; children: ReactNode }
  );

/** The default item needs a `Label` after it: `peer` dims the label of a disabled item. */
export function RadioGroupItem({
  className,
  variant,
  preview,
  children,
  ...props
}: RadioGroupItemProps) {
  return (
    <RadioGroupPrimitive.Item
      data-slot="radio-group-item"
      className={cn(radioGroupItemVariants({ variant }), className)}
      {...props}
    >
      {variant === "tile" ? (
        <>
          {preview && <span aria-hidden="true">{preview}</span>}
          <span className="flex items-center gap-2">
            <RadioMark />
            <span className="min-w-0 wrap-anywhere">{children}</span>
          </span>
        </>
      ) : (
        <RadioMark />
      )}
    </RadioGroupPrimitive.Item>
  );
}

function RadioMark() {
  return (
    <span
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-full border border-input text-primary",
        "transition-[border-color] duration-(--motion-duration-instant) ease-standard group-data-[state=checked]/radio:border-primary",
        "group-not-disabled/radio:group-hover/radio:group-data-[state=unchecked]/radio:border-muted-foreground",
        "group-aria-invalid/radio-group:border-destructive",
      )}
    >
      <RadioGroupPrimitive.Indicator data-slot="radio-group-indicator">
        <CircleIcon aria-hidden="true" className="size-2 fill-current" />
      </RadioGroupPrimitive.Indicator>
    </span>
  );
}
