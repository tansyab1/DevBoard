import { afterEach, expect, test, vi } from "vitest";
import { PostgresContainer, removeForgotten } from "./support/container";
import { CONTAINER_HOOK_MS, startWithin } from "./support/start";

vi.setConfig({ testTimeout: CONTAINER_HOOK_MS, hookTimeout: CONTAINER_HOOK_MS });

const containers: PostgresContainer[] = [];
afterEach(async () => {
  for (const container of containers.splice(0)) await container.remove();
});

function track<T extends PostgresContainer>(container: T): T {
  containers.push(container);
  return container;
}

test("a container that Docker creates after the limit does not stay behind", async () => {
  const container = track(new PostgresContainer("fake"));
  const start = vi.spyOn(container, "start");
  const { ready, cleanUp } = startWithin(container, 1);

  await expect(ready).rejects.toThrow("Docker was slow");
  await cleanUp();

  await Promise.allSettled([start.mock.results[0]?.value]);
  expect(await container.remains()).toEqual([]);
});

/** Fails between the two calls to Docker. This leaves a container in the state "Created". */
class FailsBeforeStart extends PostgresContainer {
  protected override containerCreated(): Promise<void> {
    return Promise.reject(new Error("failed before the start"));
  }
}

test("a container that was never started is removed, and no other one", async () => {
  const [failed, other] = [
    track(new FailsBeforeStart("fake")),
    track(new FailsBeforeStart("fake")),
  ];
  const { ready, cleanUp } = startWithin(failed);
  await Promise.all([
    expect(ready).rejects.toThrow("failed before the start"),
    expect(other.start()).rejects.toThrow("failed before the start"),
  ]);
  expect(await failed.remains()).toHaveLength(1);

  await cleanUp();

  expect(await failed.remains()).toEqual([]);
  expect(await other.remains()).toHaveLength(1);
});

test("a container that an earlier run left is removed, but not one that may still start", async () => {
  const container = track(new FailsBeforeStart("fake"));
  await expect(container.start()).rejects.toThrow("failed before the start");

  await removeForgotten(undefined, container.label);
  expect(await container.remains()).toHaveLength(1);

  await removeForgotten(0, container.label);
  expect(await container.remains()).toEqual([]);
});
