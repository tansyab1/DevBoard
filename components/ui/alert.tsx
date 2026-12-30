import { cva } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const alertVariants = cva(
  // Controls inside are underlined and have the colour of the alert, because a button with a border
  // of its own misses 3:1 on these surfaces (design-system.md §2).
  "@container grid w-full grid-cols-[0_minmax(0,1fr)] items-start gap-y-1 rounded-lg border px-4 py-3 text-sm wrap-break-word has-[>svg]:grid-cols-[auto_minmax(0,1fr)] has-[>svg]:gap-x-3 [&_:is(a,button)]:text-inherit [&_:is(a,button)]:underline [&_:is(a,button)]:underline-offset-4 [&>svg]:size-4 [&>svg]:translate-y-0.5 " +
    // Large text on a small screen: a column beside the icon would be narrower than a word.
    "@max-[--spacing(40)]:*:col-span-full @max-[--spacing(40)]:*:-mx-3",
  {
    variants: {
      variant: {
        default: "bg-card text-card-foreground",
        destructive: "bg-danger-subtle text-danger-foreground",
        warning: "bg-warning-subtle text-warning-foreground",
        info: "bg-info-subtle text-info-foreground",
      },
    },
  },
);

type AlertVariant =
  | { variant?: "default" | "warning" | "info"; announce?: never }
  | {
      variant: "destructive";
      /** True when the alert appears in response to an action; false when it is there on load. */
      announce: boolean;
    };

function roleOf(variant: AlertVariant["variant"], announce?: boolean) {
  if (variant === "destructive") return announce ? "alert" : undefined;
  return variant === "warning" || variant === "info" ? "status" : undefined;
}

/** Message about a region. An icon goes first, as a direct child. */
function Alert({
  className,
  variant = "default",
  announce,
  ...props
}: ComponentProps<"div"> & AlertVariant) {
  return (
    <div
      data-slot="alert"
      data-variant={variant}
      role={roleOf(variant, announce)}
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  );
}

/** Not a heading: alerts come and go, and the outline of the page must not change with them. */
function AlertTitle({ className, ...props }: ComponentProps<"div">) {
  return (
    <div data-slot="alert-title" className={cn("col-start-2 font-medium", className)} {...props} />
  );
}

function AlertDescription({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn("col-start-2 grid justify-items-start gap-1", className)}
      {...props}
    />
  );
}

/** Row of `link` buttons. */
function AlertActions({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-actions"
      className={cn("col-start-2 flex flex-wrap items-center gap-x-4 gap-y-2", className)}
      {...props}
    />
  );
}

export { Alert, AlertActions, AlertDescription, AlertTitle };
