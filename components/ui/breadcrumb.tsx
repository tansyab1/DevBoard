import { ChevronRight, Ellipsis } from "lucide-react";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** The name comes from the caller (`shell.breadcrumb`): primitives know no catalogue. */
function Breadcrumb(props: ComponentProps<"nav"> & { "aria-label": string }) {
  return <nav data-slot="breadcrumb" {...props} />;
}

function BreadcrumbList({ className, ...props }: ComponentProps<"ol">) {
  return (
    <ol
      data-slot="breadcrumb-list"
      className={cn(
        "flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

function BreadcrumbItem({ className, ...props }: ComponentProps<"li">) {
  return (
    <li
      data-slot="breadcrumb-item"
      className={cn("inline-flex min-w-0 items-center", className)}
      {...props}
    />
  );
}

/** `asChild` is for the link of the router. */
function BreadcrumbLink({
  asChild = false,
  className,
  ...props
}: ComponentProps<"a"> & { asChild?: boolean }) {
  const Link = asChild ? Slot.Root : "a";
  return (
    <Link
      data-slot="breadcrumb-link"
      className={cn(
        "inline-flex min-h-6 items-center rounded-md wrap-anywhere transition-colors duration-(--motion-duration-instant) hover:text-foreground hover:underline",
        className,
      )}
      {...props}
    />
  );
}

function BreadcrumbPage({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="breadcrumb-page"
      aria-current="page"
      className={cn("min-w-0 wrap-anywhere text-foreground", className)}
      {...props}
    />
  );
}

function BreadcrumbSeparator({ children, className, ...props }: ComponentProps<"li">) {
  return (
    <li
      data-slot="breadcrumb-separator"
      aria-hidden="true"
      className={cn("[&>svg]:size-3.5", className)}
      {...props}
    >
      {children ?? <ChevronRight />}
    </li>
  );
}

/**
 * The dots in the button that opens the hidden levels. That button needs a name
 * (`shell.showMoreBreadcrumbs`). The box is its target: 44 px on touch widths, else 24 px.
 */
function BreadcrumbEllipsis({ className, ...props }: Omit<ComponentProps<"span">, "children">) {
  return (
    <span
      data-slot="breadcrumb-ellipsis"
      aria-hidden="true"
      className={cn("flex size-11 items-center justify-center md:size-6", className)}
      {...props}
    >
      <Ellipsis className="size-4" />
    </span>
  );
}

export {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
};
