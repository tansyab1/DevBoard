"use client";

import { cva, type VariantProps } from "class-variance-authority";
import { Popover as PopoverPrimitive } from "radix-ui";
import { type ComponentProps, useImperativeHandle, useState } from "react";
import { cn } from "@/lib/utils";
import {
  OVERLAY_MOTION,
  OverlayScope,
  useIsNested,
  useIsScrolling,
  useOverlayFocus,
  useTitle,
} from "./dialog";

/** Moves 4 px away from its trigger. Above 320 px, or the height that is free, it scrolls. */
const popoverContentVariants = cva(
  [
    "z-(--z-dropdown) flex max-w-(--radix-popover-content-available-width) flex-col gap-2 rounded-lg border bg-popover p-4 text-sm text-popover-foreground shadow-2",
    "max-h-[min(--spacing(80),var(--radix-popover-content-available-height))] scroll-py-2 overflow-y-auto overscroll-contain",
    OVERLAY_MOTION,
    "duration-(--motion-duration-normal) data-[state=closed]:duration-(--motion-duration-fast)",
    "motion-safe:data-[side=bottom]:slide-in-from-top-1 motion-safe:data-[side=top]:slide-in-from-bottom-1",
    "motion-safe:data-[side=left]:slide-in-from-right-1 motion-safe:data-[side=right]:slide-in-from-left-1",
  ],
  {
    variants: {
      variant: {
        default: "w-72",
        /** One line per rule of the attention score. */
        breakdown: "w-80 tabular-nums",
        /** A short text that explains a rule. */
        help: "w-80 leading-prose",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export type PopoverProps = Omit<ComponentProps<typeof PopoverPrimitive.Root>, "modal">;

/**
 * Opens with a press and not on hover. The page behind it stays usable. Inside a dialog it is modal,
 * because one press outside would otherwise close the dialog too.
 */
export function Popover(props: PopoverProps) {
  return <PopoverPrimitive.Root {...props} modal={useIsNested()} />;
}

export type PopoverTriggerProps = ComponentProps<typeof PopoverPrimitive.Trigger>;

export function PopoverTrigger(props: PopoverTriggerProps) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

export type PopoverContentProps = ComponentProps<typeof PopoverPrimitive.Content> &
  VariantProps<typeof popoverContentVariants>;

/** Needs a `PopoverTitle`, or a name in `aria-label` or `aria-labelledby`. */
export function PopoverContent({
  className,
  variant,
  children,
  onFocus,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ref,
  ...props
}: PopoverContentProps) {
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  useImperativeHandle<HTMLDivElement | null, HTMLDivElement | null>(ref, () => content, [content]);
  const isScrolling = useIsScrolling(content);
  const focus = useOverlayFocus({ onFocus, onOpenAutoFocus, onCloseAutoFocus });

  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        sideOffset={4}
        collisionPadding={8}
        className={cn(popoverContentVariants({ variant }), className)}
        tabIndex={isScrolling ? 0 : -1}
        {...props}
        {...focus}
        ref={setContent}
      >
        <OverlayScope hasName={Boolean(props["aria-label"] ?? props["aria-labelledby"])}>
          {children}
        </OverlayScope>
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  );
}

export type PopoverTitleProps = ComponentProps<typeof PopoverPrimitive.Title>;

export function PopoverTitle({ className, ...props }: PopoverTitleProps) {
  useTitle();
  return (
    <PopoverPrimitive.Title
      data-slot="popover-title"
      className={cn("text-sm font-semibold", className)}
      {...props}
    />
  );
}

export type PopoverDescriptionProps = ComponentProps<typeof PopoverPrimitive.Description>;

export function PopoverDescription({ className, ...props }: PopoverDescriptionProps) {
  return (
    <PopoverPrimitive.Description
      data-slot="popover-description"
      className={cn("text-muted-foreground", className)}
      {...props}
    />
  );
}
