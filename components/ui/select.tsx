"use client";

import { cva, type VariantProps } from "class-variance-authority";
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { Select as SelectPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export type SelectProps = ComponentProps<typeof SelectPrimitive.Root>;

export function Select(props: SelectProps) {
  return <SelectPrimitive.Root {...props} />;
}

const selectTriggerVariants = cva(
  [
    // The text size of `Input`, which often stands beside it.
    "inline-flex w-fit max-w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 py-0.5 text-base text-foreground md:text-sm",
    "transition-[border-color] duration-(--motion-duration-instant) ease-standard",
    "not-disabled:not-aria-disabled:not-aria-invalid:hover:border-muted-foreground",
    "data-placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive",
    // Large text on a phone needs the room for its words. With normal text the first value counts.
    "max-md:gap-[min(--spacing(2),3.2%)] max-md:px-[min(--spacing(3),5%)]",
    // A text that is too long for one line wraps, and the control grows.
    "[&>[data-slot=select-value]]:min-w-0 [&>[data-slot=select-value]]:text-start [&>[data-slot=select-value]]:wrap-break-word",
  ],
  {
    variants: {
      size: { sm: "min-h-(--density-control-sm)", default: "min-h-(--density-control-md)" },
    },
    defaultVariants: { size: "default" },
  },
);

export type SelectTriggerProps = ComponentProps<typeof SelectPrimitive.Trigger> &
  VariantProps<typeof selectTriggerVariants>;

/**
 * Needs a visible `Label` with `htmlFor`. For an error, set `aria-invalid` and name the message in
 * `aria-describedby`; the form field does both.
 */
export function SelectTrigger({ className, size, children, ...props }: SelectTriggerProps) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      className={cn(selectTriggerVariants({ size }), className)}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

export type SelectValueProps = ComponentProps<typeof SelectPrimitive.Value>;

export function SelectValue(props: SelectValueProps) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />;
}

export type SelectContentProps = Omit<ComponentProps<typeof SelectPrimitive.Content>, "position">;

/** The list opens at the trigger, on the side with room, and scrolls when it does not fit. */
export function SelectContent({ className, children, ...props }: SelectContentProps) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        data-slot="select-content"
        position="popper"
        sideOffset={4}
        className={cn(
          "z-(--z-dropdown) max-h-(--radix-select-content-available-height) max-w-(--radix-select-content-available-width) min-w-(--radix-select-trigger-width) overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-2",
          "data-[state=open]:animate-in data-[state=open]:duration-(--motion-duration-normal) data-[state=open]:ease-out-expo data-[state=open]:fade-in-0",
          "data-[state=closed]:animate-out data-[state=closed]:duration-(--motion-duration-fast) data-[state=closed]:ease-in data-[state=closed]:fade-out-0",
          "data-[side=bottom]:slide-in-from-top-1 data-[side=bottom]:slide-out-to-top-1 data-[side=top]:slide-in-from-bottom-1 data-[side=top]:slide-out-to-bottom-1",
          className,
        )}
        {...props}
      >
        <SelectPrimitive.ScrollUpButton
          data-slot="select-scroll-up-button"
          className="flex h-6 items-center justify-center text-muted-foreground"
        >
          <ChevronUpIcon className="size-4" />
        </SelectPrimitive.ScrollUpButton>
        {/* The padding leaves room for the focus outline of the options. */}
        <SelectPrimitive.Viewport className="p-1">{children}</SelectPrimitive.Viewport>
        <SelectPrimitive.ScrollDownButton
          data-slot="select-scroll-down-button"
          className="flex h-6 items-center justify-center text-muted-foreground"
        >
          <ChevronDownIcon className="size-4" />
        </SelectPrimitive.ScrollDownButton>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

export type SelectItemProps = ComponentProps<typeof SelectPrimitive.Item>;

export function SelectItem({ className, children, ...props }: SelectItemProps) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "relative flex scroll-my-1 items-center rounded-md py-1.5 ps-2 pe-8 text-base wrap-anywhere select-none md:text-sm",
        "data-disabled:cursor-not-allowed data-disabled:opacity-50 data-highlighted:bg-accent data-highlighted:text-accent-foreground",
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="absolute end-2">
        <CheckIcon aria-hidden="true" className="size-4" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

export type SelectGroupProps = ComponentProps<typeof SelectPrimitive.Group>;

/** Named by the `SelectLabel` inside it. */
export function SelectGroup(props: SelectGroupProps) {
  return <SelectPrimitive.Group data-slot="select-group" {...props} />;
}

export type SelectLabelProps = ComponentProps<typeof SelectPrimitive.Label>;

export function SelectLabel({ className, ...props }: SelectLabelProps) {
  return (
    <SelectPrimitive.Label
      data-slot="select-label"
      className={cn(
        "px-2 py-1.5 text-xs font-medium tracking-caps text-muted-foreground uppercase",
        className,
      )}
      {...props}
    />
  );
}

export type SelectSeparatorProps = ComponentProps<typeof SelectPrimitive.Separator>;

export function SelectSeparator({ className, ...props }: SelectSeparatorProps) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("-mx-1 my-1 border-t", className)}
      {...props}
    />
  );
}
