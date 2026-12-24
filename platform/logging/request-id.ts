import { randomUUID } from "node:crypto";

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

/** The ID from `X-Request-Id` if it is a UUID, otherwise a new one, so it carries no text into a log. */
export const requestIdFrom = (header: string | null | undefined): string =>
  header && UUID.test(header) ? header.toLowerCase() : randomUUID();
