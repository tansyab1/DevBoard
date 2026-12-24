"use client";

import { AlertDialog as AlertDialogPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { Button, type ButtonProps } from "./button";
import {
  DESCRIPTION,
  DialogBody,
  type DialogBodyProps,
  dialogContentVariants,
  DialogFooter,
  type DialogFooterProps,
  DialogHeader,
  type DialogHeaderProps,
  type LockProps,
  LockProvider,
  OverlayScope,
  SCRIM_PROPS,
  TITLE,
  useLockedClose,
  useModalEvents,
  useTitle,
} from "./dialog";

export type AlertDialogProps = ComponentProps<typeof AlertDialogPrimitive.Root> & LockProps;

/** For destructive actions. Set `locked` while the action runs. */
export function AlertDialog({ locked, ...props }: AlertDialogProps) {
  return (
    <LockProvider locked={locked}>
      <AlertDialogPrimitive.Root {...props} />
    </LockProvider>
  );
}

export type AlertDialogTriggerProps = ComponentProps<typeof AlertDialogPrimitive.Trigger>;

export function AlertDialogTrigger(props: AlertDialogTriggerProps) {
  return <AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />;
}

export type AlertDialogContentProps = ComponentProps<typeof AlertDialogPrimitive.Content>;

/** Needs an `AlertDialogTitle` and an `AlertDialogCancel`, which gets focus first. */
export function AlertDialogContent({
  className,
  children,
  onFocus,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onEscapeKeyDown,
  ...props
}: AlertDialogContentProps) {
  const events = useModalEvents({ onFocus, onOpenAutoFocus, onCloseAutoFocus, onEscapeKeyDown });

  return (
    <AlertDialogPrimitive.Portal>
      <AlertDialogPrimitive.Overlay data-slot="alert-dialog-overlay" {...SCRIM_PROPS} />
      <AlertDialogPrimitive.Content
        data-slot="alert-dialog-content"
        className={cn(dialogContentVariants(), className)}
        {...props}
        {...events}
      >
        <OverlayScope>{children}</OverlayScope>
      </AlertDialogPrimitive.Content>
    </AlertDialogPrimitive.Portal>
  );
}

export type AlertDialogHeaderProps = DialogHeaderProps;

export function AlertDialogHeader({ className, ...props }: AlertDialogHeaderProps) {
  return (
    <DialogHeader data-slot="alert-dialog-header" className={cn("pe-0", className)} {...props} />
  );
}

export type AlertDialogBodyProps = DialogBodyProps;

export function AlertDialogBody(props: AlertDialogBodyProps) {
  return <DialogBody data-slot="alert-dialog-body" {...props} />;
}

export type AlertDialogFooterProps = DialogFooterProps;

export function AlertDialogFooter(props: AlertDialogFooterProps) {
  return <DialogFooter data-slot="alert-dialog-footer" {...props} />;
}

export type AlertDialogTitleProps = ComponentProps<typeof AlertDialogPrimitive.Title>;

export function AlertDialogTitle({ className, ...props }: AlertDialogTitleProps) {
  useTitle();
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn(TITLE, className)}
      {...props}
    />
  );
}

export type AlertDialogDescriptionProps = ComponentProps<typeof AlertDialogPrimitive.Description>;

export function AlertDialogDescription({ className, ...props }: AlertDialogDescriptionProps) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn(DESCRIPTION, className)}
      {...props}
    />
  );
}

export type AlertDialogCancelProps = Omit<
  ComponentProps<typeof AlertDialogPrimitive.Cancel>,
  "asChild"
>;

export function AlertDialogCancel({ children, ...props }: AlertDialogCancelProps) {
  return (
    <AlertDialogPrimitive.Cancel
      data-slot="alert-dialog-cancel"
      {...props}
      {...useLockedClose(props)}
      asChild
    >
      <Button variant="outline">{children}</Button>
    </AlertDialogPrimitive.Cancel>
  );
}

export type AlertDialogActionProps = ButtonProps;

/**
 * Does not close the dialog, unlike in shadcn: it has to stay open while the action runs and when it
 * fails. The caller closes it after a success.
 */
export function AlertDialogAction(props: AlertDialogActionProps) {
  return <Button data-slot="alert-dialog-action" {...props} />;
}
