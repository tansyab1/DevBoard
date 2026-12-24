import type { ScenarioName } from "@/tools/fake-github/scenarios";

/** The control interface of the fake GitHub, for a test. Its commands are in tools/fake-github/server.ts. */
export function githubControl(controlUrl: string) {
  async function send<Result>(command: string, input: object = {}): Promise<Result> {
    const answer = await fetch(`${controlUrl}/${command}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const body = await answer.text();
    if (!answer.ok) throw new Error(`The fake GitHub refuses ${command}: ${body}`);
    return JSON.parse(body) as Result;
  }
  return {
    send,
    /**
     * Replaces all data of the fake GitHub. Its dates count back from `at`, or from now. DevBoard's own
     * database stays as it is.
     */
    loadScenario: (name: ScenarioName, at?: string) =>
      send<{ readonly at: string; readonly repositories: number }>("loadScenario", {
        name,
        ...(at !== undefined && { at }),
      }),
  };
}
export type GithubControl = ReturnType<typeof githubControl>;
