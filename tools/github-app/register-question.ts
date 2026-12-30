/**
 * The question of `pnpm github:register` before it saves anything: whose App is this?
 *
 * The owner types their own login. So an App of somebody else is not saved, even if the owner does not
 * read the lines above the question. A bare login would not do: `yes` and `no` can be logins too.
 */
import { createInterface } from "node:readline";

const TRIES = 3;

export interface ShownApp {
  /** Both are checked before they get here, so no control character reaches the terminal. */
  readonly slug: string;
  readonly owner: { readonly id: number; readonly login: string };
}

const PROMPT = "\n> ";

const question = ({ slug, owner }: ShownApp, isOtherOwner: boolean) => `
GitHub has made this App:

  App:    ${slug}
  Owner:  ${owner.login} (GitHub ID ${owner.id})
${isOtherOwner ? OTHER_OWNER : ""}
Nothing is saved yet. Check that the owner is your own GitHub account. If it is not, another program on
this computer has sent an App of its own.

To save the App, type save and the login of your GitHub account, for example: save octocat
To save nothing, type no.${PROMPT}`;

const OTHER_OWNER = `
Attention: .env names another GitHub account than this one as the owner of DevBoard. DevBoard works
only if both are the same. If you did not expect this, type no.
`;

const WRONG = `This is not "save" and the login of the owner above. Nothing is saved yet.
If you typed your own login correctly, the App is not yours: type no. Otherwise try again.${PROMPT}`;

const normalize = (line: string) => line.trim().replaceAll(/\s+/g, " ").toLowerCase();

/** Whether the owner confirms the App. The end of the input is a no. Fails with the reason of the signal. */
export async function confirmApp(
  app: ShownApp,
  isOtherOwner: boolean,
  signal: AbortSignal,
): Promise<boolean> {
  signal.throwIfAborted();
  // Without an output the terminal stays as it is: it shows the letters, and Ctrl+C is a signal.
  const lines = createInterface({ input: process.stdin });
  // It must listen before the question is shown, or an early answer is lost.
  const answers = lines[Symbol.asyncIterator]();
  const close = () => lines.close();
  signal.addEventListener("abort", close, { once: true });
  let isConfirmed = false;
  let wrong = 0;
  try {
    process.stdout.write(question(app, isOtherOwner));
    for await (const line of answers) {
      const answer = normalize(line);
      isConfirmed = answer === `save ${app.owner.login.toLowerCase()}`;
      if (isConfirmed || answer === "no") break;
      // Enter may have been pressed long before the question.
      if (answer !== "") wrong += 1;
      if (wrong === TRIES) break;
      process.stdout.write(answer === "" ? PROMPT.trimStart() : WRONG);
    }
  } finally {
    signal.removeEventListener("abort", close);
    close();
  }
  // The end of the input and Ctrl+C leave the cursor behind the prompt.
  if (!isConfirmed) process.stdout.write("\n");
  signal.throwIfAborted();
  return isConfirmed;
}
