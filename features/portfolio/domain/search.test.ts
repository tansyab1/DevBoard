import { describe, expect, it, test } from "vitest";
import { searchApps } from "./search";

const app = (name: string, description: string | null = null, topics: readonly string[] = []) => ({
  name,
  description,
  topics,
});
const found = (apps: readonly ReturnType<typeof app>[], query: string) =>
  searchApps(apps, query).map(({ name }) => name);

describe("what is searched", () => {
  test.each([
    ["name", app("my-cli")],
    ["description", app("tool", "A cli for everybody")],
    ["topics", app("tool", null, ["web", "cli"])],
  ])("name, description and topics: only the %s holds the text", (_field, only) => {
    expect(searchApps([app("other", "Something else", ["web"]), only], "CLI")).toEqual([only]);
  });

  it("does not find a text that begins in one field and ends in the next", () => {
    expect(found([app("ab", "cd", ["ef", "gh"])], "bc")).toEqual([]);
    expect(found([app("ab", "cd", ["ef", "gh"])], "fg")).toEqual([]);
  });

  it("keeps the order, and changes nothing without a text", () => {
    const apps = [app("b-cli"), app("a-cli"), app("web")];
    expect(found(apps, "cli")).toEqual(["b-cli", "a-cli"]);
    expect(searchApps(apps, "")).toBe(apps);
    expect(searchApps(apps, "   ")).toBe(apps);
  });

  it("leaves out the spaces around the text, but not those in it", () => {
    const apps = [app("one", "ghi chú"), app("two", "ghichú")];
    expect(found(apps, "  ghi chú ")).toEqual(["one"]);
  });

  it("takes special characters as they are", () => {
    const apps = [app("a.b"), app("axb"), app("c++", "50% (beta) [x] \\d")];
    expect(found(apps, "a.b")).toEqual(["a.b"]);
    for (const text of ["c++", "50%", "(beta)", "[x]", "\\d"]) {
      expect(found(apps, text), text).toEqual(["c++"]);
    }
    expect(found(apps, ".*")).toEqual([]);
  });
});

describe("letters", () => {
  const notes = app("notes", "Ứng dụng ghi chú");

  test.each(["NFC", "NFD"] as const)("composed and decomposed Unicode: %s", (form) => {
    expect(found([notes], "ứng dụng".normalize(form))).toEqual(["notes"]);
    expect(found([app("notes", "Ứng dụng".normalize(form))], "ỨNG DỤNG")).toEqual(["notes"]);
  });

  it("the case does not matter", () => {
    expect(found([app("one", "ÉCLAIR")], "éclair")).toEqual(["one"]);
    expect(found([app("one", "éclair")], "ÉCLAIR")).toEqual(["one"]);
  });

  it("an accent matters, as the owner types it", () => {
    expect(found([notes], "ung dung")).toEqual([]);
  });
});

it("200 apps under 100 ms", () => {
  const apps = Array.from({ length: 200 }, (_, index) =>
    app(`app-${index}`, "Ứng dụng ghi chú ".repeat(20), ["cli", "web", `topic-${index}`]),
  );
  const start = performance.now();
  expect(searchApps(apps, "topic-19")).toHaveLength(11);
  expect(performance.now() - start).toBeLessThan(100);
});
