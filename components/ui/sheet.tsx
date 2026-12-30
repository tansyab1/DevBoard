"use client";

import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogBody,
  type DialogBodyProps,
  DialogClose,
  type DialogCloseProps,
  DialogDescription,
  type DialogDescriptionProps,
  DialogFooter,
  type DialogFooterProps,
  DialogHeader,
  type DialogHeaderProps,
  type DialogProps,
  DialogTitle,
  type DialogTitleProps,
  DialogTrigger,
  type DialogTriggerProps,
  MODAL_SURFACE,
  ModalContent,
  type ModalContentProps,
} from "./dialog";

/** Moves 4 px from its side. `right` fills the screen below 768 px. */
const sheetContentVariants = cva(MODAL_SURFACE, {
  variants: {
    side: {
      right: [
        "inset-y-0 end-0 w-full border-y-0 border-e-0 max-md:border-s-0 md:max-w-120 md:rounded-s-xl",
        "motion-safe:data-[state=closed]:slide-out-to-end-1 motion-safe:data-[state=open]:slide-in-from-end-1",
      ],
      bottom: [
        "inset-x-0 bottom-0 max-h-[calc(100dvh-var(--space-4))] rounded-t-xl border-x-0 border-b-0 pb-[calc(var(--space-4)+env(safe-area-inset-bottom))]",
        "motion-safe:data-[state=closed]:slide-out-to-bottom-1 motion-safe:data-[state=open]:slide-in-from-bottom-1",
      ],
      left: [
        "inset-y-0 start-0 w-(--shell-sidebar-width) max-w-full rounded-e-xl border-y-0 border-s-0",
        "motion-safe:data-[state=closed]:slide-out-to-start-1 motion-safe:data-[state=open]:slide-in-from-start-1",
      ],
    },
  },
  defaultVariants: { side: "right" },
});

export type SheetProps = DialogProps;

/** A dialog at the edge of the screen. Focus, closing and `locked` work as in the `Dialog`. */
export function Sheet(props: SheetProps) {
  return <Dialog {...props} />;
}

export type SheetTriggerProps = DialogTriggerProps;

export function SheetTrigger(props: SheetTriggerProps) {
  return <DialogTrigger data-slot="sheet-trigger" {...props} />;
}

export type SheetCloseProps = DialogCloseProps;

export function SheetClose(props: SheetCloseProps) {
  return <DialogClose data-slot="sheet-close" {...props} />;
}

export type SheetContentProps = ModalContentProps & VariantProps<typeof sheetContentVariants>;

/** Needs a `SheetTitle`. Long content belongs in a `SheetBody`, between header and footer. */
export function SheetContent({ className, side, ...props }: SheetContentProps) {
  return (
    <ModalContent
      data-slot="sheet-content"
      overlaySlot="sheet-overlay"
      className={cn(sheetContentVariants({ side }), className)}
      {...props}
    />
  );
}

export type SheetHeaderProps = DialogHeaderProps;

export function SheetHeader(props: SheetHeaderProps) {
  return <DialogHeader data-slot="sheet-header" {...props} />;
}

export type SheetBodyProps = DialogBodyProps;

/** Fills the height that is left, so that the footer stays at the bottom. */
export function SheetBody({ className, ...props }: SheetBodyProps) {
  return <DialogBody data-slot="sheet-body" className={cn("grow", className)} {...props} />;
}

export type SheetFooterProps = DialogFooterProps;

export function SheetFooter(props: SheetFooterProps) {
  return <DialogFooter data-slot="sheet-footer" {...props} />;
}

export type SheetTitleProps = DialogTitleProps;

export function SheetTitle(props: SheetTitleProps) {
  return <DialogTitle data-slot="sheet-title" {...props} />;
}

export type SheetDescriptionProps = DialogDescriptionProps;

export function SheetDescription(props: SheetDescriptionProps) {
  return <DialogDescription data-slot="sheet-description" {...props} />;
}
