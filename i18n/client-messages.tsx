import "server-only";
import type { Messages } from "next-intl";
import type { ReactNode } from "react";
import { CATALOGUE } from "./catalogue";
import { IntlProvider } from "./intl-provider";

type Namespace = keyof Messages;

/**
 * Gives the client components inside it the named parts of the catalogue, and sends only those to
 * the browser. An inner `ClientMessages` replaces the outer one, so it names all that it needs.
 */
export function ClientMessages({
  namespaces,
  children,
}: {
  namespaces: readonly Namespace[];
  children?: ReactNode;
}) {
  const picked = Object.fromEntries(namespaces.map((name) => [name, CATALOGUE[name]]));

  return <IntlProvider messages={picked}>{children}</IntlProvider>;
}
