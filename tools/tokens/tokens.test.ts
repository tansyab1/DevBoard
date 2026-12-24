import postcss from "postcss";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { buildTheme, checkTokens, readTokens } from "./theme-build";

/** The set that every theme must define: standards/design-system.md §0, and design-system.md §2. */
const SHADCN_ROLES = [
  ..."background foreground card card-foreground popover popover-foreground".split(" "),
  ..."primary primary-foreground secondary secondary-foreground muted muted-foreground".split(" "),
  ..."accent accent-foreground destructive destructive-foreground border input ring".split(" "),
  ..."chart-1 chart-2 chart-3 chart-4 chart-5".split(" "),
  ..."sidebar sidebar-foreground sidebar-primary sidebar-primary-foreground".split(" "),
  ..."sidebar-accent sidebar-accent-foreground sidebar-border sidebar-ring".split(" "),
];
const FEEDBACK_ROLES = [
  ..."success success-subtle success-foreground warning warning-subtle".split(" "),
  ..."warning-foreground info info-subtle info-foreground danger-subtle danger-foreground".split(
    " ",
  ),
];
const STATUSES = ["idea", "building", "released", "maintained", "archived"];

const LITERAL_COLOUR = /^oklch\([\d.]+ [\d.]+ [\d.]+( \/ [\d.]+%)?\)$/;

/** Declarations of one top-level block of the generated file, by property name. */
function declarations(css: string, selector: string): ReadonlyMap<string, string> {
  const found: [string, string][] = [];
  postcss.parse(css).each((node) => {
    const name =
      node.type === "rule"
        ? node.selector
        : node.type === "atrule"
          ? `@${node.name} ${node.params}`
          : "";
    if (name !== selector || !("walkDecls" in node)) return;
    node.walkDecls((declaration) => {
      found.push([declaration.prop, declaration.value]);
    });
  });
  return new Map(found);
}

/** The approved token file with one piece of text replaced. The piece must occur exactly once. */
function tokensWith(original: string, replacement: string): string {
  const parts = readTokens().split(original);
  expect(parts).toHaveLength(2);
  return parts.join(replacement);
}

describe("token build", () => {
  let light: ReadonlyMap<string, string>;
  let dark: ReadonlyMap<string, string>;
  let theme: ReadonlyMap<string, string>;

  beforeAll(() => {
    const { exitCode, themeCss, output } = buildTheme(readTokens());
    expect(exitCode, output).toBe(0);
    const css = themeCss ?? "";
    light = declarations(css, ":root");
    dark = declarations(css, ".dark");
    theme = declarations(css, "@theme inline");
  });

  it("theme.css defines every semantic role in light and dark", () => {
    for (const role of [...SHADCN_ROLES, ...FEEDBACK_ROLES]) {
      expect(light.get(`--${role}`), `light ${role}`).toMatch(LITERAL_COLOUR);
      expect(dark.get(`--${role}`), `dark ${role}`).toMatch(LITERAL_COLOUR);
      expect(theme.get(`--color-${role}`), `utility ${role}`).toBe(`var(--${role})`);
    }
  });

  it("gives the two themes different surfaces, text and accents", () => {
    for (const role of ["background", "foreground", "card", "primary", "ring", "input"]) {
      expect(dark.get(`--${role}`), role).not.toBe(light.get(`--${role}`));
    }
  });

  it("keeps component colours linked to a semantic role that both themes define", () => {
    for (const status of STATUSES) {
      for (const part of ["fg", "bg"]) {
        const name = `--status-${status}-${part}`;
        const role = /^var\((--[a-z-]+)\)$/.exec(light.get(name) ?? "")?.[1] ?? "";
        expect(dark.get(name), name).toBe(light.get(name));
        expect(light.has(role) && dark.has(role), `${name} uses ${role}`).toBe(true);
      }
    }
  });

  it("does not put primitives into the generated file", () => {
    const names = [...light.keys(), ...dark.keys(), ...theme.keys()];
    expect(names.filter((name) => /slate|indigo|teal|magenta|white-alpha/.test(name))).toEqual([]);
  });
});

describe("the build fails on an invalid token file", () => {
  it.each([
    ["malformed JSON", () => readTokens().slice(0, -10)],
    [
      "an alias to a missing primitive",
      () =>
        tokensWith(
          '"chart-2": {"$type": "color", "$value": "{color.teal.400}"}',
          '"chart-2": {"$type": "color", "$value": "{color.teal.404}"}',
        ),
    ],
    [
      "a colour that is not a DTCG object",
      () =>
        tokensWith(
          '"400": {"$type": "color", "$value": {"colorSpace": "oklch", "components": [0.74, 0.11, 190]}}',
          '"400": {"$type": "color", "$value": "teal"}',
        ),
    ],
  ])("%s", (_name, tokens) => {
    const { exitCode, themeCss } = buildTheme(tokens());
    expect(exitCode).not.toBe(0);
    expect(themeCss).toBeNull();
  });
});

describe("token checks", () => {
  it("accept the approved token file", () => {
    const { exitCode, output } = checkTokens("check_tokens.py", readTokens());
    expect(output).toContain("ERRORS: 0");
    expect(exitCode).toBe(0);
  });

  it("reject a role that only one theme defines, which the build itself does not notice", () => {
    const tokens = tokensWith(
      '      "chart-2": {"$type": "color", "$value": "{color.teal.400}"},\n',
      "",
    );
    const { exitCode, output } = checkTokens("check_tokens.py", tokens);
    expect(output).toContain("shadcn: light and dark differ: ['chart-2']");
    expect(exitCode).toBe(1);
  });

  it("every pair in the design system meets its ratio in both themes", () => {
    const { exitCode, output } = checkTokens("contrast.py", readTokens());
    expect(output).toContain("PAIRS: 71  MEASUREMENTS: 142");
    expect(output).toContain("FAILURES: 0");
    expect(exitCode).toBe(0);
  });

  it("report a pair that misses its ratio", () => {
    const tokens = tokensWith(
      '"muted-foreground": {"$type": "color", "$value": "{color.slate.650}"}',
      '"muted-foreground": {"$type": "color", "$value": "{color.slate.400}"}',
    );
    const { exitCode, output } = checkTokens("contrast.py", tokens);
    expect(output).toMatch(/`muted-foreground`.*FAIL/);
    expect(exitCode).toBe(1);
  });

  it("stop with an error when Python is missing, instead of passing", () => {
    vi.stubEnv("PATH", "");
    expect(() => checkTokens("contrast.py", readTokens())).toThrow("ENOENT");
  });
});
