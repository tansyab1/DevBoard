"use client";

import { CheckIcon } from "lucide-react";
import { DropdownMenu as MenuPrimitive } from "radix-ui";
import { type ComponentProps, createContext, useContext, useId } from "react";
import { cn } from "@/lib/utils";
import { OVERLAY_MOTION, useIsNested } from "./dialog";

export type DropdownMenuProps = Omit<ComponentProps<typeof MenuPrimitive.Root>, "modal">;

/**
 * The page behind it stays usable. Inside a dialog it is modal, because one press outside would
 * otherwise close the dialog too.
 */
export function DropdownMenu(props: DropdownMenuProps) {
  return <MenuPrimitive.Root {...props} modal={useIsNested()} />;
}

export type DropdownMenuTriggerProps = ComponentProps<typeof MenuPrimitive.Trigger>;

/**
 * Opens when the pointer goes down, so `loading` of a `Button` does not stop it. Set `disabled` here
 * while the menu must stay closed.
 */
export function DropdownMenuTrigger(props: DropdownMenuTriggerProps) {
  return <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />;
}

export type DropdownMenuContentProps = ComponentProps<typeof MenuPrimitive.Content>;

/** Named by its trigger. Scrolls when it does not fit. */
export function DropdownMenuContent({ className, ...props }: DropdownMenuContentProps) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Content
        data-slot="dropdown-menu-content"
        sideOffset={4}
        collisionPadding={8}
        className={cn(
          // The padding leaves room for the focus outline of the items.
          "z-(--z-dropdown) max-h-(--radix-dropdown-menu-content-available-height) max-w-(--radix-dropdown-menu-content-available-width) min-w-40 scroll-py-1 overflow-y-auto overscroll-contain rounded-lg border bg-popover p-1 text-popover-foreground shadow-2",
          OVERLAY_MOTION,
          "duration-(--motion-duration-normal) data-[state=closed]:duration-(--motion-duration-fast)",
          "motion-safe:data-[side=bottom]:slide-in-from-top-1 motion-safe:data-[side=top]:slide-in-from-bottom-1",
          "motion-safe:data-[side=left]:slide-in-from-right-1 motion-safe:data-[side=right]:slide-in-from-left-1",
          className,
        )}
        {...props}
      />
    </MenuPrimitive.Portal>
  );
}

/** The id that the label of a group takes. */
const LabelContext = createContext<string | undefined>(undefined);

export type DropdownMenuGroupProps = ComponentProps<typeof MenuPrimitive.Group>;

/** Named by the `DropdownMenuLabel` inside it. */
export function DropdownMenuGroup(props: DropdownMenuGroupProps) {
  const labelId = useId();
  return (
    <LabelContext value={labelId}>
      <MenuPrimitive.Group data-slot="dropdown-menu-group" aria-labelledby={labelId} {...props} />
    </LabelContext>
  );
}

export type DropdownMenuRadioGroupProps = ComponentProps<typeof MenuPrimitive.RadioGroup>;

/** Named by the `DropdownMenuLabel` inside it. */
export function DropdownMenuRadioGroup(props: DropdownMenuRadioGroupProps) {
  const labelId = useId();
  return (
    <LabelContext value={labelId}>
      <MenuPrimitive.RadioGroup
        data-slot="dropdown-menu-radio-group"
        aria-labelledby={labelId}
        {...props}
      />
    </LabelContext>
  );
}

export type DropdownMenuLabelProps = ComponentProps<typeof MenuPrimitive.Label>;

export function DropdownMenuLabel({ className, ...props }: DropdownMenuLabelProps) {
  return (
    <MenuPrimitive.Label
      data-slot="dropdown-menu-label"
      id={useContext(LabelContext)}
      className={cn(
        "px-2 py-1.5 text-xs font-medium tracking-caps text-muted-foreground uppercase",
        className,
      )}
      {...props}
    />
  );
}

const ITEM = cn(
  "relative flex scroll-my-1 items-center gap-2 rounded-md px-2 py-1.5 text-base wrap-anywhere select-none md:text-sm",
  "data-disabled:cursor-not-allowed data-disabled:opacity-50 data-highlighted:bg-accent data-highlighted:text-accent-foreground",
  "[&>svg]:size-4 [&>svg]:shrink-0",
);

export type DropdownMenuItemProps = ComponentProps<typeof MenuPrimitive.Item>;

/** The menu is named by its trigger, so the name leads to it. */
function focusTrigger(item: EventTarget | null) {
  const menu = item instanceof Element ? item.closest("[role=menu]") : null;
  document.getElementById(menu?.getAttribute("aria-labelledby") ?? "")?.focus();
}

/** An icon goes first. A link is `asChild` around an `a`. */
export function DropdownMenuItem({ className, onSelect, ...props }: DropdownMenuItemProps) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      className={cn(ITEM, className)}
      {...props}
      onSelect={(event) => {
        onSelect?.(event);
        // Before a dialog that this item opens, so that the dialog returns focus to the trigger.
        // The item itself is gone by then.
        if (!event.defaultPrevented) focusTrigger(event.target);
      }}
    />
  );
}

function ItemCheck() {
  return (
    <MenuPrimitive.ItemIndicator className="absolute end-2">
      <CheckIcon aria-hidden="true" className="size-4" />
    </MenuPrimitive.ItemIndicator>
  );
}

export type DropdownMenuCheckboxItemProps = ComponentProps<typeof MenuPrimitive.CheckboxItem>;

export function DropdownMenuCheckboxItem({
  className,
  children,
  ...props
}: DropdownMenuCheckboxItemProps) {
  return (
    <MenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      className={cn(ITEM, "pe-8", className)}
      {...props}
    >
      {children}
      <ItemCheck />
    </MenuPrimitive.CheckboxItem>
  );
}

export type DropdownMenuRadioItemProps = ComponentProps<typeof MenuPrimitive.RadioItem>;

export function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: DropdownMenuRadioItemProps) {
  return (
    <MenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      className={cn(ITEM, "pe-8", className)}
      {...props}
    >
      {children}
      <ItemCheck />
    </MenuPrimitive.RadioItem>
  );
}

export type DropdownMenuSeparatorProps = ComponentProps<typeof MenuPrimitive.Separator>;

export function DropdownMenuSeparator({ className, ...props }: DropdownMenuSeparatorProps) {
  return (
    <MenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("-mx-1 my-1 border-t", className)}
      {...props}
    />
  );
}

export type DropdownMenuShortcutProps = ComponentProps<"span">;

/** Place for a `Kbd` at the end of an item. Name the key in `aria-keyshortcuts` of the item. */
export function DropdownMenuShortcut({ className, ...props }: DropdownMenuShortcutProps) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      aria-hidden="true"
      className={cn("ms-auto ps-4 text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}
