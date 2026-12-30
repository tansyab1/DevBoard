import { cva, type VariantProps } from "class-variance-authority";
import { LoaderCircleIcon } from "lucide-react";
import { Slot } from "radix-ui";
import type { ComponentProps, MouseEvent } from "react";
import { cn } from "@/lib/utils";

/** design-system.md §7. `icon-xs` and `icon-lg` are the 24 and 44 px targets of accessibility.md §2. */
export const buttonVariants = cva(
  [
    // The transparent border becomes the edge of the button in forced-colours mode.
    "inline-flex shrink-0 items-center justify-center rounded-md border border-transparent font-medium whitespace-nowrap",
    "transition-[color,background-color,border-color,scale] duration-(--motion-duration-instant) ease-standard",
    "active:duration-(--motion-duration-fast) motion-safe:not-disabled:not-aria-disabled:active:scale-98",
    // No `pointer-events-none`: a press would reach a link that lies under the button.
    "disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:not-aria-busy:opacity-50",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
  ],
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground not-disabled:not-aria-disabled:hover:bg-primary/90",
        secondary:
          "bg-secondary text-secondary-foreground not-disabled:not-aria-disabled:hover:bg-secondary/80",
        outline:
          "border-input text-foreground not-disabled:not-aria-disabled:hover:bg-accent not-disabled:not-aria-disabled:hover:text-accent-foreground",
        ghost:
          "text-foreground not-disabled:not-aria-disabled:hover:bg-accent not-disabled:not-aria-disabled:hover:text-accent-foreground",
        destructive:
          "bg-destructive text-destructive-foreground not-disabled:not-aria-disabled:hover:bg-destructive/90",
        link: "text-primary underline-offset-4 not-disabled:not-aria-disabled:hover:underline",
        subtle:
          "bg-accent text-accent-foreground not-disabled:not-aria-disabled:hover:bg-accent/80",
      },
      size: {
        xs: "h-(--density-control-xs) gap-1 px-3 text-xs [&_svg:not([class*='size-'])]:size-3.5",
        sm: "h-(--density-control-sm) gap-1.5 px-3.5 text-sm [&_svg:not([class*='size-'])]:size-4",
        default: "h-(--density-control-md) gap-2 px-4 text-sm [&_svg:not([class*='size-'])]:size-4",
        lg: "h-(--density-control-lg) gap-2 px-6 text-sm [&_svg:not([class*='size-'])]:size-4",
        "icon-xs": "size-(--density-control-xs) text-xs [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-(--density-control-sm) text-sm [&_svg:not([class*='size-'])]:size-4",
        icon: "size-(--density-control-md) text-sm [&_svg:not([class*='size-'])]:size-4",
        "icon-lg": "size-(--density-control-lg) text-sm [&_svg:not([class*='size-'])]:size-4",
      },
      // The spinner takes the place of an icon.
      loading: { true: "[&>svg:not([data-slot=button-spinner])]:hidden" },
    },
    // Without an icon, the spinner and its gap take their room from the padding: the width stays.
    compoundVariants: [
      {
        loading: true,
        size: ["xs", "sm"],
        class: "not-has-[>svg:not([data-slot=button-spinner])]:px-0.75",
      },
      {
        loading: true,
        size: "default",
        class: "not-has-[>svg:not([data-slot=button-spinner])]:px-1",
      },
      {
        loading: true,
        size: "lg",
        class: "not-has-[>svg:not([data-slot=button-spinner])]:px-3",
      },
    ],
    defaultVariants: { variant: "default", size: "default" },
  },
);

export type ButtonProps = ComponentProps<"button"> &
  Pick<VariantProps<typeof buttonVariants>, "variant" | "size"> &
  (
    | { asChild?: false; loading?: boolean }
    /** The look on another element, usually a link. A link cannot load or be disabled. */
    | { asChild: true; loading?: never; disabled?: never }
  );

const ignorePress = (event: MouseEvent) => event.preventDefault();

/**
 * `loading` and `aria-disabled` keep the button focusable and ignore every press. `disabled` takes
 * it out of the tab order.
 */
export function Button({
  className,
  variant,
  size,
  asChild = false,
  loading = false,
  "aria-disabled": ariaDisabled,
  onClick,
  children,
  ...props
}: ButtonProps) {
  const Component = asChild ? Slot.Root : "button";
  const isBlocked = loading || ariaDisabled === true || ariaDisabled === "true";

  return (
    <Component
      data-slot="button"
      type={asChild ? undefined : "button"}
      aria-busy={loading || undefined}
      {...props}
      aria-disabled={isBlocked || undefined}
      // Only a blocked button has a handler of its own, so server components can render the others.
      onClick={isBlocked ? ignorePress : onClick}
      className={cn(buttonVariants({ variant, size, loading }), className)}
    >
      {asChild ? (
        children
      ) : (
        <>
          {loading && (
            <LoaderCircleIcon
              data-slot="button-spinner"
              aria-hidden="true"
              className="animate-spin"
            />
          )}
          {children}
        </>
      )}
    </Component>
  );
}
