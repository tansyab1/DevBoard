import { expect, test } from "@/tests/e2e/support/test";
import { runNested } from "@/tests/e2e/support/nested/run";
import { withSeededPage } from "@/tests/e2e/support/seeded-page";
import { expectNoAxeViolations } from "./axe";
import { expectFocusNeverCovered } from "./focus-cover";

const LINKS = 60;
const TOP_BAR = 48;
const BOTTOM_BAR = 56;
/** 2 px of outline at an offset of 2 px, and 4 px of air (accessibility.md §2). */
const ROOM = 8;

interface Layout {
  readonly paddingTop?: number;
  readonly paddingBottom?: number;
  readonly css?: string;
  readonly extra?: string;
}

/** A page with a sticky bar above and a fixed one below, as on S2 at a small width. */
const page = ({
  paddingTop = TOP_BAR + ROOM,
  paddingBottom = BOTTOM_BAR + ROOM,
  css = "",
  extra = "",
}: Layout = {}) => ({
  head: `<style>
    html { scroll-padding: ${paddingTop}px 0 ${paddingBottom}px }
    body { margin: 0 }
    :focus-visible { outline: 2px solid blue; outline-offset: 2px }
    header { position: sticky; top: 0; height: ${TOP_BAR}px; background: white }
    nav { position: fixed; bottom: 0; left: 0; right: 0; height: ${BOTTOM_BAR}px; background: white }
    header a, nav a { display: inline-block; margin: 12px }
    main { padding: 16px 16px ${BOTTOM_BAR + ROOM}px }
    main a { display: block; width: 120px; height: 24px; margin-bottom: 8px }
    ${css}
  </style>`,
  body: `<header><a href="#top">Top</a></header>
    <main>${Array.from({ length: LINKS }, (_, index) => `<a href="#${index}">App ${index}</a>`).join("")}</main>
    <nav><a href="#nav">Overview</a></nav>${extra}`,
});

test("detects a covered focus stop", async ({ page: tab }) => {
  await withSeededPage(page(), async (url) => {
    await tab.goto(url);
    const stops = await expectFocusNeverCovered(tab);
    expect(stops).toEqual({ forward: LINKS + 2, backward: LINKS + 2 });
  });
  await withSeededPage(page({ paddingTop: 0 }), async (url) => {
    await tab.goto(url);
    await expect(expectFocusNeverCovered(tab)).rejects.toThrow(
      /Shift\+Tab: <a> "App \d+".*<header>/,
    );
  });
  await withSeededPage(page({ paddingBottom: 0 }), async (url) => {
    await tab.goto(url);
    await expect(expectFocusNeverCovered(tab)).rejects.toThrow(/ Tab: <a> "App \d+".*<nav>/);
  });
});

test("detects an outline that is covered while the element is free", async ({ page: tab }) => {
  await withSeededPage(page({ paddingTop: TOP_BAR + 2 }), async (url) => {
    await tab.goto(url);
    await expect(expectFocusNeverCovered(tab)).rejects.toThrow(/<header>/);
  });
});

test("detects a toast over a focus stop, but not one beside it", async ({ page: tab }) => {
  // The list around a toast lets presses through and has no colour, as in Sonner.
  const toast = (left: number) => ({
    css: `ol { position: fixed; pointer-events: none; margin: 0; padding: 0; top: 200px; left: ${left}px }
      li { width: 90px; height: 40px; background: black }`,
    extra: "<ol><li>Saved</li></ol>",
  });
  await withSeededPage(page(toast(300)), async (url) => {
    await tab.goto(url);
    await expectFocusNeverCovered(tab);
  });
  await withSeededPage(page(toast(40)), async (url) => {
    await tab.goto(url);
    await expect(expectFocusNeverCovered(tab)).rejects.toThrow(/<li>/);
  });
});

test("detects a focus stop beyond the edge of the viewport", async ({ page: tab }) => {
  const css =
    "body { overflow: hidden } main a:nth-child(3) { position: fixed; top: 300px; left: -20px }";
  await withSeededPage(page({ css }), async (url) => {
    await tab.goto(url);
    await expect(expectFocusNeverCovered(tab)).rejects.toThrow(/"App 2".*edge of the viewport/);
  });
});

test("a page without a focus stop is a failure, not a success", async ({ page: tab }) => {
  await withSeededPage({ body: "<main><h1>Nothing to focus</h1></main>" }, async (url) => {
    await tab.goto(url);
    await expect(expectFocusNeverCovered(tab)).rejects.toThrow("no focus stop");
  });
});

test("axe fails on a seeded violation", async ({ page: tab }) => {
  const form = (label: string, color: string) => ({
    body: `<main><h1>Seeded</h1><label for="name">${label}</label><input id="name">
      <p style="color:${color};background:#fff">Text</p></main>`,
  });
  await withSeededPage(form("Name", "#000"), async (url) => {
    await tab.goto(url);
    await expectNoAxeViolations(tab);
  });
  await withSeededPage(form("", "#000"), async (url) => {
    await tab.goto(url);
    await expect(expectNoAxeViolations(tab)).rejects.toThrow(
      /label \(critical\).*<input id="name">/s,
    );
  });
  // Only a browser can measure this one.
  await withSeededPage(form("Name", "#ccc"), async (url) => {
    await tab.goto(url);
    await expect(expectNoAxeViolations(tab)).rejects.toThrow(/color-contrast \(serious\)/);
    await expectNoAxeViolations(tab, { include: "h1" });
  });
});

test("any CSP violation fails the test", async () => {
  test.setTimeout(180_000);
  const { results } = await runNested();
  expect(results.get("a page that keeps its policy")).toMatchObject({ status: "passed" });
  for (const title of ["an inline script", "a policy that only reports"]) {
    expect(results.get(title), title).toMatchObject({ status: "failed" });
    expect(results.get(title)?.error, title).toMatch(/Content Security Policy.*script-src/s);
  }
});
