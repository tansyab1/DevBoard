import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { THEME_SCRIPT } from "@/lib/preferences";
import RootLayout from "./layout";

const request = vi.hoisted(() => ({
  cookies: new Map<string, string>(),
  headers: new Map<string, string>(),
}));
vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => {
        const value = request.cookies.get(name);
        return value === undefined ? undefined : { name, value };
      },
    }),
  headers: () => Promise.resolve({ get: (name: string) => request.headers.get(name) ?? null }),
}));

beforeEach(() => {
  request.cookies.clear();
  request.headers.clear();
});

async function open(cookies: Readonly<Record<string, string>> = {}) {
  for (const [name, value] of Object.entries(cookies)) request.cookies.set(name, value);
  const html = renderToStaticMarkup(await RootLayout({ children: <p>content</p> }));
  const page = new DOMParser().parseFromString(html, "text/html");
  return { html, root: page.documentElement, script: page.querySelector("script") };
}

describe("the theme of the first paint", () => {
  it("the server sets the class for Dark, and sends no script", async () => {
    const { root, script } = await open({ "__Host-devboard_theme": "dark" });

    expect(root.className).toBe("dark");
    expect(root.dataset.theme).toBe("dark");
    expect(script).toBeNull();
  });

  it("Light has neither the class nor the script", async () => {
    const { root, script } = await open({ "__Host-devboard_theme": "light" });

    expect(root.className).toBe("");
    expect(root.dataset.theme).toBe("light");
    expect(script).toBeNull();
  });

  it.each<Record<string, string>>([
    {},
    { "__Host-devboard_theme": "system" },
    { "__Host-devboard_theme": "<b>" },
  ])("with %j the script decides, before the content", async (cookies) => {
    const { html, root, script } = await open(cookies);

    expect(root.className).toBe("");
    expect(root.dataset.theme).toBe("system");
    expect(script?.textContent).toBe(THEME_SCRIPT);
    expect(html.indexOf("<script")).toBeLessThan(html.indexOf("content"));
  });

  it("nothing of an unknown cookie reaches the page", async () => {
    const { html } = await open({ devboard_theme: "marker", devboard_density: "marker" });

    expect(html).not.toContain("marker");
  });
});

describe("the nonce of the theme script", () => {
  it("is that of the request", async () => {
    request.headers.set("x-nonce", "bm9uY2U=");

    expect((await open()).script?.getAttribute("nonce")).toBe("bm9uY2U=");
  });

  it("is left out when the request has none", async () => {
    expect((await open()).script?.hasAttribute("nonce")).toBe(false);
  });
});

it.each<[Record<string, string>, string]>([
  [{}, "compact"],
  [{ "__Host-devboard_density": "comfortable" }, "comfortable"],
  [{ "__Host-devboard_density": "tiny" }, "compact"],
])("with %j the page has the density %s", async (cookies, density) => {
  expect((await open(cookies)).root.dataset.density).toBe(density);
});
