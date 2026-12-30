import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ClientMessages } from "@/i18n/client-messages";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Logo } from "./logo";

const VARIANTS = ["horizontal", "symbol"] as const;
type Variant = (typeof VARIANTS)[number];

const logo = (variant: Variant, className?: string) => (
  <ClientMessages namespaces={["app"]}>
    <Logo variant={variant} className={className} />
  </ClientMessages>
);
const image = () => screen.getByRole("img", { name: "DevBoard" });

/** The drawing in the order of the file: what each shape is, without its colour. */
const shapesOf = (svg: Element) =>
  [...svg.querySelectorAll("path, circle")].map((shape) =>
    ["d", "cx", "cy", "r"].map((name) => shape.getAttribute(name)),
  );
const designOf = (variant: Variant) => {
  const source = readFileSync(`design/logo/devboard-${variant}-light.svg`, "utf8");
  return new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
};

describe("Logo", () => {
  it.each(VARIANTS)(
    "the horizontal logo and the symbol are images with the name DevBoard: %s",
    (variant) => {
      const { container } = render(logo(variant));

      expect(image().tagName).toBe("svg");
      // A `title` would be a second name, and a tooltip of the browser.
      expect(container.querySelector("title, [id], a, [tabindex]")).toBeNull();
      expect(container).toHaveTextContent(/^$/);
    },
  );

  it.each(VARIANTS)("the shapes are those of design/logo: %s", (variant) => {
    render(logo(variant));
    const design = designOf(variant);

    expect(image()).toHaveAttribute("viewBox", design.getAttribute("viewBox"));
    expect(shapesOf(design).length).toBeGreaterThanOrEqual(4);
    expect(shapesOf(image())).toEqual(shapesOf(design));
  });

  it.each(VARIANTS)(
    "rows and name use foreground and the dot uses primary, without a colour of their own: %s",
    (variant) => {
      const { container } = render(logo(variant));

      expect(image()).toHaveClass("fill-foreground", "forced-colors:fill-[CanvasText]");
      const dot = container.querySelector("circle");
      expect(dot).toHaveClass("fill-primary", "forced-colors:fill-[CanvasText]");
      for (const path of container.querySelectorAll("path")) expect(path).not.toHaveClass();
      expect(container.querySelector("[fill], [stroke], [style], style")).toBeNull();
    },
  );

  it.each(VARIANTS)("has a fixed height, and its width follows from the drawing: %s", (variant) => {
    render(logo(variant, "ms-1"));

    expect(image()).toHaveClass("h-8", "w-auto", "shrink-0", "ms-1");
  });

  it.each(THEMES)("axe finds nothing in the %s theme", async (theme) => {
    const { container } = renderInTheme(theme, logo("horizontal"));

    await expectNoAxeViolations(container);
  });
});

describe("the icon of the browser tab", () => {
  it.each([
    ["app/icon.svg", "favicon.svg"],
    ["app/favicon.ico", "favicon.ico"],
  ])("%s is the file %s of design/logo", (path, original) => {
    expect(readFileSync(path).equals(readFileSync(`design/logo/${original}`))).toBe(true);
  });
});
