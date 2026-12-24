"use client";

import type { VariantProps } from "class-variance-authority";
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import { type ComponentProps, createContext, type MouseEvent, useContext } from "react";
import { cn } from "@/lib/utils";
import { toggleVariants } from "./toggle";

type Look = VariantProps<typeof toggleVariants>;

const LookContext = createContext<Look>({});

export type ToggleGroupProps = ComponentProps<typeof ToggleGroupPrimitive.Root> & Look;

/**
 * With `type="single"` this is a radio group: arrow keys move, Space or Enter selects, and the
 * selected item cannot be switched off. A filter offers "All" for that. Name it with `aria-label`.
 */
export function ToggleGroup({ className, variant, size, children, ...props }: ToggleGroupProps) {
  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      className={cn(
        "group/toggle-group flex w-fit max-w-full flex-wrap items-center gap-1",
        className,
      )}
      {...props}
    >
      <LookContext value={{ variant, size }}>{children}</LookContext>
    </ToggleGroupPrimitive.Root>
  );
}

export type ToggleGroupItemProps = ComponentProps<typeof ToggleGroupPrimitive.Item>;

export function ToggleGroupItem({ className, onClick, ...props }: ToggleGroupItemProps) {
  const look = useContext(LookContext);

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    onClick?.(event);
    // Radix would empty the group. Only the items of a single choice have `aria-checked`.
    if (event.currentTarget.getAttribute("aria-checked") === "true") event.preventDefault();
  };

  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      className={cn(
        toggleVariants(look),
        "group-aria-invalid/toggle-group:border-destructive",
        className,
      )}
      {...props}
      onClick={handleClick}
    />
  );
}
