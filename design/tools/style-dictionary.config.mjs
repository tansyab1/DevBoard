// Token build: design/tokens.json (DTCG 2025.10) -> theme.css (:root, .dark, @theme inline).
// Run from the repo root with Style Dictionary 5:
//   TOKENS_OUT=<dir>/ style-dictionary build --config design/tools/style-dictionary.config.mjs
const EXT = "dev.devboard";
const ALIAS = /^\{(.+)\}$/;

const color = ({ components, alpha }) =>
  `oklch(${components.join(" ")}${alpha === undefined || alpha === 1 ? "" : ` / ${alpha * 100}%`})`;
const unit = ({ value, unit: u }) => (value === 0 ? "0px" : `${value}${u}`);

function literal(token) {
  const v = token.$value;
  const ext = token.$extensions?.[EXT];
  if (ext?.fluid) return `clamp(${ext.fluid.min}, ${ext.fluid.preferred}, ${ext.fluid.max})`;
  switch (token.$type) {
    case "color":
      return color(v);
    case "dimension":
    case "duration":
      return unit(v);
    case "shadow":
      return `${unit(v.offsetX)} ${unit(v.offsetY)} ${unit(v.blur)} ${unit(v.spread)} ${color(v.color)}`;
    case "fontFamily":
      return v.map((f) => (f.includes(" ") ? `"${f}"` : f)).join(", ");
    case "cubicBezier":
      return `cubic-bezier(${v.join(", ")})`;
    default:
      return `${v}${ext?.unit ?? ""}`;
  }
}

const THEMED = ["shadcn", "feedback", "component"];
const isTheme = (theme) => (t) => THEMED.includes(t.path[0]) && t.path[1] === theme;
const varName = (t) => {
  const [group, ...rest] = t.path;
  if (group === "shadcn" && rest[0] === "radius") return "--radius";
  if (THEMED.includes(group)) return `--${rest.slice(1).join("-")}`;
  return `--${t.path.join("-")}`;
};
// Component tokens keep a var() reference to their semantic token; primitives are inlined.
const cssValue = (t) => {
  const ref = typeof t.original.$value === "string" && t.original.$value.match(ALIAS);
  return ref && t.path[0] === "component" ? `var(--${ref[1].split(".").slice(2).join("-")})` : literal(t);
};
const block = (selector, tokens) =>
  `${selector} {\n${tokens.map((t) => `  ${varName(t)}: ${cssValue(t)};`).join("\n")}\n}\n`;

// Tailwind v4 theme namespaces for the theme-independent groups.
const TAILWIND = [
  [["font", "family"], "--font"],
  [["font", "weight"], "--font-weight"],
  [["font", "size"], "--text"],
  [["font", "line-height"], "--leading"],
  [["font", "letter-spacing"], "--tracking"],
  [["radius"], "--radius"],
  [["shadow"], "--shadow"],
  [["breakpoint"], "--breakpoint"],
  [["motion", "easing"], "--ease"],
];
const themeLine = (t) => {
  const hit = TAILWIND.find(([prefix]) => prefix.every((p, i) => t.path[i] === p));
  return hit ? `  ${hit[1]}-${t.path.slice(hit[0].length).join("-")}: ${literal(t)};` : null;
};

function themeCss({ dictionary }) {
  const all = dictionary.allTokens;
  const light = all.filter(isTheme("light"));
  const rootGroups = ["space", "density", "motion", "z", "border"];
  const root = all.filter(
    (t) => (t.path[0] === "shadcn" && t.path[1] === "radius") || (t.path[0] === "component" && t.path[1] === "base") || rootGroups.includes(t.path[0]),
  );
  const theme = [
    `  --spacing: ${literal(all.find((t) => t.path.join(".") === "space.1"))};`,
    ...light.map((t) => `  --color-${varName(t).slice(2)}: var(${varName(t)});`),
    ...all.map(themeLine).filter(Boolean),
  ];
  return [block(":root", [...root, ...light]), block(".dark", all.filter(isTheme("dark"))), `@theme inline {\n${theme.join("\n")}\n}\n`].join("\n");
}

export default {
  source: ["design/tokens.json"],
  log: { verbosity: "verbose", errors: { brokenReferences: "throw" } },
  hooks: { formats: { "devboard/theme-css": themeCss } },
  platforms: {
    css: {
      transforms: ["name/kebab"],
      buildPath: process.env.TOKENS_OUT ?? "app/",
      files: [{ destination: "theme.css", format: "devboard/theme-css" }],
    },
  },
};
