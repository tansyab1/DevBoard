"use client";

import { cva, type VariantProps } from "class-variance-authority";
import { SearchIcon, XIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, useImperativeHandle, useRef } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

const inputVariants = cva(
  [
    // 16 px below 768 px, because Safari on iOS zooms into a field with smaller text.
    "w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-base text-foreground md:text-sm",
    "transition-[border-color] duration-(--motion-duration-instant) ease-standard",
    "placeholder:text-muted-foreground",
    "[&:read-write:not([aria-invalid=true])]:hover:border-muted-foreground",
    "read-only:bg-muted disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive",
  ],
  {
    variants: {
      size: { sm: "h-(--density-control-sm)", default: "h-(--density-control-md)" },
    },
    defaultVariants: { size: "default" },
  },
);

/** `size` is the height of the design system and not the HTML attribute. */
export type InputProps = Omit<ComponentProps<"input">, "size"> & VariantProps<typeof inputVariants>;

/**
 * Needs a visible `Label`. For an error, set `aria-invalid` and name the message in
 * `aria-describedby`; the form field does both.
 */
export function Input({ className, size, ...props }: InputProps) {
  return <input data-slot="input" className={cn(inputVariants({ size }), className)} {...props} />;
}

export type SearchInputProps = Omit<InputProps, "type" | "value" | "defaultValue"> & {
  value: string;
  /** Gets the typed text, and "" from the clear button. */
  onValueChange: (value: string) => void;
  /** Accessible name of the clear button. */
  clearLabel: string;
  /** Hint while the field is empty, usually a `Kbd`. Name the key in `aria-keyshortcuts` too. */
  shortcut?: ReactNode;
};

/** The `search` variant of the input. `className` belongs to the box around field and icons. */
export function SearchInput({
  className,
  value,
  onValueChange,
  onChange,
  clearLabel,
  shortcut,
  ref,
  ...props
}: SearchInputProps) {
  const field = useRef<HTMLInputElement>(null);
  useImperativeHandle<HTMLInputElement | null, HTMLInputElement | null>(ref, () => field.current);
  const isEmpty = value === "";
  const canClear = !isEmpty && !props.disabled && !props.readOnly;

  const clear = () => {
    onValueChange("");
    // The button disappears, and focus would be lost with it.
    field.current?.focus();
  };

  return (
    <div data-slot="search-input" className={cn("relative w-full", className)}>
      <SearchIcon
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-muted-foreground"
      />
      <Input
        {...props}
        ref={field}
        type="search"
        value={value}
        onChange={(event) => {
          onChange?.(event);
          onValueChange(event.target.value);
        }}
        className="ps-9 pe-9 [&::-webkit-search-cancel-button]:appearance-none"
      />
      {canClear && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={clearLabel}
          onClick={clear}
          className="absolute inset-y-0 end-1.5 my-auto"
        >
          <XIcon />
        </Button>
      )}
      {isEmpty && shortcut && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 end-1.5 flex items-center"
        >
          {shortcut}
        </span>
      )}
    </div>
  );
}
