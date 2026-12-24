import { noRawVisualValues } from "./no-raw-visual-values.mjs";
import { ruleTester } from "./testing/rule-tester";

const options = [{ allowedLengths: ["1px"] }];
const color = [{ messageId: "color" }];
const length = [{ messageId: "length" }];
const scale = [{ messageId: "scale" }];

ruleTester.run("no-raw-visual-values", noRawVisualValues, {
  valid: [
    {
      name: "accepts token utilities",
      options,
      code: `<p className="bg-background text-muted-foreground/80 p-4 rounded-md shadow-1 chart-1" />`,
    },
    {
      name: "accepts values that point to a token",
      options,
      code: `<p className="w-(--shell-sidebar-width) z-(--z-modal) max-w-[calc(100%-var(--space-8))]" />`,
    },
    {
      name: "accepts relative sizes, the readable measure and layout keywords",
      options,
      code: `<p className="left-[50%] max-w-[72ch] max-h-[80dvh] grid-cols-[auto_1fr] transition-[color,box-shadow]" />`,
    },
    { name: "accepts an allowed length", options, code: `<p className="translate-y-[1px]" />` },
    {
      name: "accepts a selector that names a colour of a library",
      options,
      code: `<p className="[&_.recharts-dot[stroke='#fff']]:stroke-transparent" />`,
    },
    { name: "accepts an issue number", options, code: `const reference = "#123";` },
    { name: "accepts an anchor", options, code: `<a href="#feed" />` },
    {
      name: "accepts token variables in SVG and style",
      options,
      code: `<path fill="var(--chart-1)" stroke="currentColor" style={{ color: "var(--ring)", opacity: 0.5, width: size, top: 0 }} />`,
    },
    {
      name: "accepts a computed position",
      options,
      code: "<div style={{ transform: `translateY(${start}px)`, height: isOpen ? size : 0 }} />",
    },
    { name: "accepts an import path", options, code: `import x from "./#fff";` },
  ],
  invalid: [
    {
      name: "reports a raw colour in a class",
      options,
      code: `<p className="text-[#1a2b3c]" />`,
      errors: color,
    },
    {
      name: "reports a colour function in a class",
      options,
      code: `<p className="bg-[oklch(0.5_0.1_265)]" />`,
      errors: color,
    },
    {
      name: "reports a palette colour of Tailwind",
      options,
      code: `<p className="hover:bg-red-500/50" />`,
      errors: color,
    },
    {
      name: "reports black and white",
      options,
      code: `<p className="border-t-white" />`,
      errors: color,
    },
    {
      name: "reports a raw colour in a constant",
      options,
      code: `const accent = "#ff0000";`,
      errors: color,
    },
    {
      name: "reports a digits-only colour where a colour is expected",
      options,
      code: `<path fill="#123" />`,
      errors: color,
    },
    {
      name: "reports a named colour in SVG",
      options,
      code: `<path stroke="red" />`,
      errors: color,
    },
    {
      name: "reports a named colour in a style",
      options,
      code: `<p style={{ backgroundColor: isOn ? "tomato" : "var(--card)" }} />`,
      errors: color,
    },
    {
      name: "reports an arbitrary pixel value",
      options,
      code: `<p className="w-[37px]" />`,
      errors: length,
    },
    {
      name: "reports an arbitrary value inside cva and a template",
      options,
      code: "const a = cva('p-[3px]'); const b = `mt-[0.3rem] ${a}`;",
      errors: [...length, ...length],
    },
    {
      name: "reports a length inside calc and a grid",
      options,
      code: `<p className="max-w-[calc(100%-2rem)] grid-cols-[1fr_200px]" />`,
      errors: [...length, ...length],
    },
    {
      name: "reports an arbitrary property",
      options,
      code: `<p className="[font-size:13px]" />`,
      errors: length,
    },
    {
      name: "reports an arbitrary breakpoint",
      options,
      code: `<p className="min-[900px]:flex" />`,
      errors: length,
    },
    {
      name: "reports arbitrary steps of a token scale",
      options,
      code: `<p className="z-[60] duration-[250ms] leading-[1.1]" />`,
      errors: [...scale, ...scale, ...scale],
    },
    {
      name: "reports a raw size in a style",
      options,
      code: `<p style={{ width: 12, marginTop: -4, padding: "3px 4px" }} />`,
      errors: [...length, ...length, ...length],
    },
    {
      name: "reports a raw shadow",
      options,
      code: `<p style={{ boxShadow: "0 2px 4px var(--border)" }} />`,
      errors: length,
    },
    {
      name: "reports a size kept in a constant",
      options,
      code: `const SIDEBAR_WIDTH = "16rem";`,
      errors: length,
    },
  ],
});
