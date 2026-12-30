import { expect, test, vi } from "vitest";
import { startWithin } from "../integration/support/start";

/** Docker as the tests see it: creating takes until `finish`, and one container exists from then on. */
function fakeContainer() {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const removed = Promise.withResolvers<void>();
  let exists = false;
  return {
    label: "devboard.test-container=fake",
    step: "creating the container",
    start: () => promise,
    /** Ends when the container is removed after it appeared. */
    removed: removed.promise,
    remove: vi.fn(() => {
      if (exists) removed.resolve();
      exists = false;
      return Promise.resolve();
    }),
    exists: () => exists,
    finish(error?: Error) {
      exists = true;
      if (error) reject(error);
      else resolve("started");
    },
  };
}

test("a start in time gives the started container", async () => {
  const container = fakeContainer();
  const { ready } = startWithin(container);
  container.finish();
  expect(await ready).toBe("started");
  expect(container.remove).not.toHaveBeenCalled();
});

test("a failed start keeps its cause", async () => {
  const container = fakeContainer();
  const { ready } = startWithin(container);
  container.finish(new Error("no such image"));
  await expect(ready).rejects.toThrow("no such image");
});

test("a start that takes too long says that Docker was slow, and at what", async () => {
  await expect(startWithin(fakeContainer(), 10).ready).rejects.toThrow(
    "Docker was slow: after 0.01 s it was still creating the container.",
  );
});

test.each([undefined, new Error("failed late")])(
  "a container that appears after the limit is removed (%s)",
  async (error) => {
    const container = fakeContainer();
    const { ready, cleanUp } = startWithin(container, 10);
    await expect(ready).rejects.toThrow();
    setTimeout(() => container.finish(error), 50);

    await cleanUp();
    expect(container.exists()).toBe(false);
    expect(container.remove).toHaveBeenCalled();
  },
);

test("says how to find what is left when Docker does not remove it in time", async () => {
  const container = fakeContainer();
  const { ready, cleanUp } = startWithin(container);
  container.finish();
  await ready;
  container.remove.mockReturnValue(new Promise(() => {}));

  await expect(cleanUp(10)).rejects.toThrow(
    "docker ps -a --filter label=devboard.test-container=fake",
  );
});

test("a container that appears after the clean-up gave up is still removed", async () => {
  const container = fakeContainer();
  const { ready, cleanUp } = startWithin(container, 10);
  await expect(ready).rejects.toThrow();
  await expect(cleanUp(10)).rejects.toThrow("may be left");

  // Longer than the pause between two tries.
  await new Promise((resolve) => setTimeout(resolve, 700));
  container.finish();
  expect(container.exists()).toBe(true);
  await container.removed;
  expect(container.exists()).toBe(false);
});
