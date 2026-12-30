import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

/** jsdom has no layout, so it leaves out these two. Radix, cmdk and Recharts call them. */
class ResizeObserverStub implements ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

globalThis.ResizeObserver ??= ResizeObserverStub;
// The DOM types say that the method always exists.
(Element.prototype as Partial<Element>).scrollIntoView ??= () => {};

afterEach(cleanup);
