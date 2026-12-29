import { expect, test } from "vitest";
import { usageLimit } from "./totals";

/* The rest runs against PostgreSQL in tests/integration/maintenance.test.ts. */

test.each([
  ["2026-12-29T03:30:00.123Z", "2025-11-29T03:30:00.123Z"],
  ["2027-01-01T00:00:00.000Z", "2025-12-01T00:00:00.000Z"],
  // February has no 31st, so its last day counts.
  ["2027-03-31T03:30:00.000Z", "2026-02-28T03:30:00.000Z"],
  ["2029-03-31T23:59:59.999Z", "2028-02-29T23:59:59.999Z"],
  ["2028-02-29T03:30:00.000Z", "2027-01-29T03:30:00.000Z"],
])("13 calendar months before %s is %s", (now, limit) => {
  expect(usageLimit(new Date(now)).toISOString()).toBe(limit);
});
