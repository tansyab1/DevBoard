import { describe, expect, expectTypeOf, test } from "vitest";
import { SYNC_ERROR_CODES, syncRuns, usageEvents } from "@/platform/db/schema";
import { parseUsageEvent, USAGE_EVENT_FIELDS, usageEventNameOf, type UsageEvent } from "./events";

const APP_ID = "0b6f0f0e-6c8b-4a53-9d0b-0c6f6f3f2a11";

type Name = UsageEvent["name"];
/** One event of each kind, and what is stored of it: the fields of the table in R-042. */
const EVENTS: { [N in Name]: [Extract<UsageEvent, { name: N }>, stored: object] } = {
  session_started: [{ name: "session_started", fields: {} }, {}],
  github_connected: [{ name: "github_connected", fields: {} }, {}],
  import_completed: [
    { name: "import_completed", fields: { repoCount: 3, failedCount: 1, durationMs: 900 } },
    { repo_count: 3, failed_count: 1, duration_ms: 900 },
  ],
  overview_viewed: [
    { name: "overview_viewed", fields: { appCount: 0, renderMs: 120 } },
    { app_count: 0, render_ms: 120 },
  ],
  sync_completed: [
    { name: "sync_completed", fields: { appId: APP_ID, trigger: "manual", durationMs: 5 } },
    { trigger: "manual", duration_ms: 5 },
  ],
  sync_failed: [
    {
      name: "sync_failed",
      fields: { appId: APP_ID, trigger: "webhook", durationMs: 5, reason: "timeout" },
    },
    { trigger: "webhook", duration_ms: 5, reason: "timeout" },
  ],
  inbox_item_opened: [
    { name: "inbox_item_opened", fields: { appId: APP_ID, kind: "pull_request" } },
    { kind: "pull_request" },
  ],
  rate_limit_sampled: [
    { name: "rate_limit_sampled", fields: { resource: "graphql", remaining: 4999, limit: 5000 } },
    { resource: "graphql", remaining: 4999, limit: 5000 },
  ],
  rate_limit_hit: [
    { name: "rate_limit_hit", fields: { resource: "rest", kind: "secondary" } },
    { resource: "rest", kind: "secondary" },
  ],
};
const CASES = Object.values(EVENTS).map(([event, stored]) => [event.name, event, stored] as const);
/** Every field of every event, so that each one is tried with a wrong value. */
const FIELDS = CASES.flatMap(([, event]) =>
  Object.keys(event.fields).map((field) => [event.name, field, event] as const),
);

describe("one schema per event", () => {
  test("the events are those that the table accepts", () => {
    expect(Object.keys(USAGE_EVENT_FIELDS)).toEqual(usageEvents.event.enumValues);
  });

  test.each(CASES)(
    "%s keeps exactly its fields, and the app apart from them",
    (_name, event, stored) => {
      const appId = "appId" in event.fields ? APP_ID : null;

      expect(parseUsageEvent(event)).toEqual({ event: event.name, appId, fields: stored });
    },
  );

  test.each(FIELDS)("%s needs %s", (name, field, event) => {
    const fields = Object.fromEntries(
      Object.entries(event.fields).filter(([key]) => key !== field),
    );

    expect(parseUsageEvent({ name, fields })).toBeUndefined();
  });

  test("the fixed codes are those of the database", () => {
    const { trigger, reason } = USAGE_EVENT_FIELDS.sync_failed.shape;

    expect(reason.options).toEqual(SYNC_ERROR_CODES);
    expect(trigger.options).toEqual(syncRuns.trigger.enumValues);
    expect(USAGE_EVENT_FIELDS.sync_completed.shape.trigger.options).toEqual(trigger.options);
  });

  test("numbers are whole and not negative, and what the browser sends has the limits of the contract", () => {
    const viewed = (appCount: number, renderMs: number) =>
      parseUsageEvent({ name: "overview_viewed", fields: { appCount, renderMs } });

    expect(viewed(100_000, 600_000)).toBeDefined();
    for (const [apps, ms] of [
      [100_001, 0],
      [0, 600_001],
      [-1, 0],
      [0, 1.5],
      [Number.NaN, 0],
      [0, Infinity],
    ] as const) {
      expect(viewed(apps, ms)).toBeUndefined();
    }
  });
});

describe("free text is refused", () => {
  const TEXT = "some-owner/secret-repo";

  test.each(FIELDS)("%s: as %s", (name, field, event) => {
    expect(parseUsageEvent({ name, fields: { ...event.fields, [field]: TEXT } })).toBeUndefined();
  });

  test.each(FIELDS)("%s: inside %s", (name, field, event) => {
    for (const nested of [{ note: TEXT }, [TEXT]]) {
      const fields = { ...event.fields, [field]: nested };
      expect(parseUsageEvent({ name, fields })).toBeUndefined();
    }
  });

  test.each(CASES)("%s: as an unknown field, also as the name of one", (_name, event) => {
    const added = [{ note: TEXT }, { [TEXT]: 1 }, { app_id: APP_ID }, { nested: { note: TEXT } }];

    for (const extra of added) {
      expect(parseUsageEvent({ ...event, fields: { ...event.fields, ...extra } })).toBeUndefined();
    }
    expect(parseUsageEvent({ ...event, note: TEXT })).toBeUndefined();
  });

  test.each([
    ["another event", { name: TEXT, fields: {} }],
    ["a name that every object has", { name: "constructor", fields: {} }],
    ["no fields", { name: "session_started" }],
    ["a text instead of the fields", { name: "session_started", fields: TEXT }],
    ["a list instead of the fields", { name: "session_started", fields: [] }],
    ["no event", undefined],
    ["a text", TEXT],
  ])("%s", (_case, event) => {
    expect(parseUsageEvent(event)).toBeUndefined();
  });

  test("the log names only one of the nine events", () => {
    expect(usageEventNameOf({ name: "sync_failed", fields: { note: TEXT } })).toBe("sync_failed");
    for (const event of [{ name: TEXT }, { name: "constructor" }, {}, undefined, TEXT]) {
      expect(usageEventNameOf(event)).toBe("unknown");
    }
  });

  test("it does not compile", () => {
    type Fields<N extends Name> = Extract<UsageEvent, { name: N }>["fields"];

    expectTypeOf<{ note: string }>().not.toExtend<Fields<"session_started">>();
    expectTypeOf<Fields<"import_completed">>().toEqualTypeOf<{
      repoCount: number;
      failedCount: number;
      durationMs: number;
    }>();
    expectTypeOf<string>().not.toExtend<Fields<"sync_failed">["reason"]>();
    expectTypeOf<string>().not.toExtend<Fields<"sync_failed">["trigger"]>();
    expectTypeOf<string>().not.toExtend<Fields<"inbox_item_opened">["kind"]>();
    expectTypeOf<string>().not.toExtend<Fields<"rate_limit_hit">["kind"]>();
    expectTypeOf<string>().not.toExtend<Fields<"rate_limit_sampled">["resource"]>();
  });
});
