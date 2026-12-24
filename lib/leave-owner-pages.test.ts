import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { leaveOwnerPages, reloadWhenRestored } from "./leave-owner-pages";

const page = Object.assign(new EventTarget(), {
  location: { replace: vi.fn<(address: string) => void>(), reload: vi.fn<() => void>() },
});
const body = { hidden: false };
let stop = () => {};

const show = (persisted: boolean) =>
  page.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));

beforeEach(() => {
  body.hidden = false;
  page.location.replace.mockReset();
  page.location.reload.mockReset();
  vi.stubGlobal("window", page);
  vi.stubGlobal("document", { body });
});
afterEach(() => stop());

test("leaves by a full page load that takes the place of the page in the history", () => {
  leaveOwnerPages("/sign-in");

  expect(page.location.replace).toHaveBeenCalledExactlyOnceWith("/sign-in");
});

test("a page from the back/forward cache is hidden and loaded again", () => {
  stop = reloadWhenRestored();
  show(true);

  expect(body.hidden).toBe(true);
  expect(page.location.reload).toHaveBeenCalledOnce();
});

test("a page that was loaded stays as it is, and so does one that is no longer watched", () => {
  stop = reloadWhenRestored();
  show(false);
  stop();
  show(true);

  expect(body.hidden).toBe(false);
  expect(page.location.reload).not.toHaveBeenCalled();
});
