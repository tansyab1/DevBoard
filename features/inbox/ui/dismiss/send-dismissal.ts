import type { QueryClient } from "@tanstack/react-query";
import { callApi } from "@/platform/http/client";
import type { Change } from "./dismissal-cache";

export const DISMISSAL = ["inbox-dismissal"];

/**
 * Requests for the same item wait for each other, so "Undo" never overtakes a slow request. One that still
 * waits when the page goes away is sent then. Gives the reason of a failure.
 */
export async function sendDismissal(
  client: QueryClient,
  change: Change,
): Promise<Error | undefined> {
  const mutation = client.getMutationCache().build<unknown, Error, void, unknown>(client, {
    mutationKey: DISMISSAL,
    scope: { id: `${DISMISSAL.join()}:${change.item.id}` },
    // Without a connection it fails at once. It would wait else, and nobody would hear of it.
    networkMode: "always",
    mutationFn: () => ask(change),
  });
  const leave = () => {
    // Nobody is there to hear how it ends.
    if (mutation.state.isPaused) ask(change).catch(() => undefined);
  };
  window.addEventListener("pagehide", leave);
  try {
    await mutation.execute();
    return undefined;
  } catch (error) {
    return error as Error;
  } finally {
    window.removeEventListener("pagehide", leave);
  }
}

/** Goes on when the page goes away. The owner has seen the message that it is done. */
const ask = ({ item, isDismissed }: Change) =>
  callApi(isDismissed ? "put" : "delete", "/api/v1/inbox-items/{itemId}/dismissal", {
    path: { itemId: item.id },
    keepalive: true,
  });
