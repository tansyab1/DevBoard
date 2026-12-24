import { act, render, screen } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import tokens from "@/design/tokens.json";
import { useIsMobile, useIsRailWidth } from "./use-mobile";

let width: number;
let listeners: Set<() => void>;

/** Knows the two forms that Tailwind also uses: `width < N` and `width >= N`. */
const matches = (query: string) =>
  [...query.matchAll(/width (<|>=) (\d+)px/g)].every(([, operator, limit]) =>
    operator === "<" ? width < Number(limit) : width >= Number(limit),
  );

const resize = (to: number) =>
  act(() => {
    width = to;
    listeners.forEach((listener) => listener());
  });

beforeEach(() => {
  listeners = new Set();
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matches(query),
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }));
});

const Probe = () => (
  <output>{[useIsMobile() && "mobile", useIsRailWidth() && "rail"].filter(Boolean).join()}</output>
);

describe("useIsMobile and useIsRailWidth", () => {
  it("change at the breakpoints of the tokens", () => {
    const { md, lg } = tokens.breakpoint;
    width = md.$value.value - 0.5;
    render(<Probe />);

    expect(screen.getByRole("status")).toHaveTextContent(/^mobile$/);
    resize(md.$value.value);
    expect(screen.getByRole("status")).toHaveTextContent(/^rail$/);
    resize(lg.$value.value - 0.5);
    expect(screen.getByRole("status")).toHaveTextContent(/^rail$/);
    resize(lg.$value.value);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("the server renders the wide layout, and a narrow browser takes over without an error", async () => {
    width = 320;
    const onRecoverableError = vi.fn();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const container = document.createElement("div");
    container.innerHTML = renderToString(<Probe />);
    expect(container).toHaveTextContent(/^$/);

    const root = await act(() =>
      Promise.resolve(hydrateRoot(container, <Probe />, { onRecoverableError })),
    );

    expect(container).toHaveTextContent("mobile");
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  it("stop listening when the component goes away", () => {
    width = 1280;
    const { unmount } = render(<Probe />);
    expect(listeners.size).toBeGreaterThan(0);

    unmount();

    expect(listeners.size).toBe(0);
  });
});
