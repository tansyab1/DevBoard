import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServerClock, TICK_MS } from "./server-clock";

const SERVER_TIME = new Date("2026-12-23T06:06:00Z");
const AT = SERVER_TIME.getTime();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const plus = (ms: number) => new Date(AT + ms);
const nothing = () => undefined;

/** `document` of a tab. The unit tests run in Node, which has none. */
const tab = Object.assign(new EventTarget(), { visibilityState: "visible" });
const show = (visibilityState: "visible" | "hidden") => {
  tab.visibilityState = visibilityState;
  tab.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  vi.useFakeTimers({ now: SERVER_TIME });
  vi.stubGlobal("document", tab);
  tab.visibilityState = "visible";
});
afterEach(() => {
  vi.useRealTimers();
});

describe("createServerClock", () => {
  it.each([-3 * HOUR, 3 * HOUR])("a browser clock that is 3 hours off (%i ms)", (error) => {
    vi.setSystemTime(AT + error);
    const clock = createServerClock(SERVER_TIME);
    clock.subscribe(nothing);

    expect(clock.now()).toBe(AT);
    vi.advanceTimersByTime(4 * MINUTE);
    expect(clock.now()).toBe(AT + 4 * MINUTE);
  });

  it.each([-3 * HOUR, 3 * HOUR])("ignores a browser clock that jumps by %i ms", (jump) => {
    const clock = createServerClock(SERVER_TIME);
    clock.subscribe(nothing);
    vi.advanceTimersByTime(MINUTE);

    vi.setSystemTime(Date.now() + jump);
    vi.advanceTimersByTime(MINUTE);

    expect(clock.now()).toBe(AT + 2 * MINUTE);
  });

  it("is right at once when a tab that slept for hours is shown", () => {
    // A sleeping tab runs no timer, but time passes.
    let elapsed = 0;
    const clock = createServerClock(SERVER_TIME, () => elapsed);
    const listener = vi.fn();
    clock.subscribe(listener);
    show("hidden");
    elapsed = 5 * HOUR;
    expect(listener).not.toHaveBeenCalled();

    show("visible");

    expect(listener).toHaveBeenCalledOnce();
    expect(clock.now()).toBe(AT + 5 * HOUR);
  });

  it("is corrected by the next answer when the browser did not count the sleep", () => {
    const clock = createServerClock(SERVER_TIME, () => 0);
    clock.subscribe(nothing);
    show("visible");
    expect(clock.now()).toBe(AT);

    clock.observe(plus(5 * HOUR));

    expect(clock.now()).toBe(AT + 5 * HOUR);
  });

  it("never goes back for an answer that came late or out of a cache", () => {
    const clock = createServerClock(SERVER_TIME);
    clock.subscribe(nothing);
    vi.advanceTimersByTime(10 * MINUTE);

    clock.observe(plus(2 * MINUTE));

    expect(clock.now()).toBe(AT + 10 * MINUTE);
  });

  it("changes only once a minute, so that all ages on a page change together", () => {
    const clock = createServerClock(SERVER_TIME);
    const listener = vi.fn();
    clock.subscribe(listener);

    vi.advanceTimersByTime(TICK_MS - 1);
    expect(clock.now()).toBe(AT);
    expect(listener).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(clock.now()).toBe(AT + TICK_MS);
    expect(listener).toHaveBeenCalledOnce();
    expect(TICK_MS).toBe(MINUTE);
  });

  it("has one timer for 200 subscribers, and none after the last one left", () => {
    const clock = createServerClock(SERVER_TIME);
    expect(vi.getTimerCount()).toBe(0);

    const leave = Array.from({ length: 200 }, () => clock.subscribe(() => undefined));
    expect(vi.getTimerCount()).toBe(1);

    leave.slice(1).forEach((unsubscribe) => unsubscribe());
    expect(vi.getTimerCount()).toBe(1);
    leave[0]?.();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is right for a subscriber that comes after a time without any", () => {
    const clock = createServerClock(SERVER_TIME);
    vi.advanceTimersByTime(HOUR);

    clock.subscribe(nothing);

    expect(clock.now()).toBe(AT + HOUR);
  });

  it("does not hear a tab that is hidden, or that no one reads any more", () => {
    const clock = createServerClock(SERVER_TIME);
    const listener = vi.fn();
    const unsubscribe = clock.subscribe(listener);

    show("hidden");
    unsubscribe();
    show("visible");

    expect(listener).not.toHaveBeenCalled();
  });

  it("gives whole milliseconds, so that exactly 30 minutes stays exact", () => {
    let elapsed = 0.1;
    const clock = createServerClock(SERVER_TIME, () => elapsed);
    elapsed = 0.3 + 30 * MINUTE;
    clock.subscribe(nothing);

    expect(clock.now()).toBe(AT + 30 * MINUTE);
  });
});
