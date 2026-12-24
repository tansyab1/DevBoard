import { describe, expect, it } from "vitest";
import { buildTheme, readTokens } from "@/tools/tokens/theme-build";
import { cn } from "@/lib/utils";

describe("cn", () => {
  it("joins conditional classes and lets the last class of a kind win", () => {
    const isActive = false;

    expect(cn("px-2 py-1", isActive && "bg-primary", ["px-4"])).toBe("py-1 px-4");
  });

  it("keeps a colour next to each text size of the tokens", () => {
    expect(cn("text-display text-foreground")).toBe("text-display text-foreground");
    expect(cn("text-2xs text-muted-foreground")).toBe("text-2xs text-muted-foreground");
  });

  const STANDARD_CLASS = {
    text: "text-sm",
    leading: "leading-none",
    tracking: "tracking-wide",
    "font-weight": "font-light",
    shadow: "shadow-none",
    ease: "ease-linear",
    radius: "rounded-none",
  };
  const themeCss = buildTheme(readTokens()).themeCss ?? "";
  const themeBlock = themeCss.slice(themeCss.indexOf("@theme inline"));
  const cases = Object.entries(STANDARD_CLASS).flatMap(([scale, standard]) => {
    const prefix = standard.slice(0, standard.lastIndexOf("-"));
    const names = [...themeBlock.matchAll(new RegExp(`^  --${scale}-([\\w-]+):`, "gm"))];
    return names.map(([, name]) => ({ scale, standard, token: `${prefix}-${name}` }));
  });

  it("finds tokens of every scale", () => {
    expect(new Set(cases.map(({ scale }) => scale))).toEqual(new Set(Object.keys(STANDARD_CLASS)));
  });

  it.each(cases)("merges $token with $standard", ({ standard, token }) => {
    expect(cn(standard, token)).toBe(token);
    expect(cn(token, standard)).toBe(standard);
  });
});
