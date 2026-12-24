import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import messages from "@/messages/en.json";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "./breadcrumb";

const { breadcrumb, showMoreBreadcrumbs } = messages.shell;

function Trail({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <Breadcrumb aria-label={breadcrumb}>
      <BreadcrumbList>
        <BreadcrumbItem>
          {collapsed ? (
            <button type="button" aria-label={showMoreBreadcrumbs}>
              <BreadcrumbEllipsis />
            </button>
          ) : (
            <BreadcrumbLink href="/">Overview</BreadcrumbLink>
          )}
        </BreadcrumbItem>
        <BreadcrumbSeparator />
        <BreadcrumbItem>
          <BreadcrumbPage>octo-owner/alpha</BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}

describe.each(["light", "dark"])("Breadcrumb in the %s theme", (theme) => {
  beforeEach(() => {
    document.documentElement.className = theme;
  });

  it("every variant renders: full path", () => {
    render(<Trail />);

    const navigation = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(navigation).getByRole("link", { name: "Overview" })).toHaveAttribute("href", "/");
    expect(within(navigation).getByText("octo-owner/alpha")).toBeInTheDocument();
  });

  it("every variant renders: collapsed", () => {
    render(<Trail collapsed />);

    expect(screen.getByRole("button", { name: "Show the full path" })).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it.each([false, true])("axe finds nothing: collapsed %s", async (collapsed) => {
    const { container } = render(<Trail collapsed={collapsed} />);

    await expectNoAxeViolations(container);
  });
});

describe("Breadcrumb", () => {
  it("marks the current page, which is text and not a link", () => {
    render(<Trail />);

    expect(screen.getByText("octo-owner/alpha")).toHaveAttribute("aria-current", "page");
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("separators and dots are not read out", () => {
    const { container } = render(<Trail collapsed />);

    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(container.querySelector("[data-slot=breadcrumb-separator]")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    // The name of the menu button comes from its caller.
    expect(container.querySelector("[data-slot=breadcrumb-ellipsis]")?.textContent).toBe("");
  });

  it("a separator can hold another sign", () => {
    render(
      <ol>
        <BreadcrumbSeparator>/</BreadcrumbSeparator>
      </ol>,
    );

    expect(screen.getByText("/")).toBeInTheDocument();
  });

  it("a link can be the link of the router", () => {
    render(
      <BreadcrumbLink asChild>
        <a href="/inbox" data-router="yes">
          Inbox
        </a>
      </BreadcrumbLink>,
    );

    expect(screen.getByRole("link", { name: "Inbox" })).toHaveAttribute("data-router", "yes");
    expect(screen.getByRole("link", { name: "Inbox" })).toHaveClass("min-h-6");
  });

  it("a long name wraps instead of leaving the screen", () => {
    render(<Trail />);

    expect(screen.getByText("octo-owner/alpha")).toHaveClass("wrap-anywhere");
  });
});
