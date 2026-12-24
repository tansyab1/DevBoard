import "server-only";
import { isIPv4, isIPv6 } from "node:net";

/** The key of every client without a trusted address. They share it, so none escapes a limit. */
export const UNKNOWN_CLIENT = "unknown";

const IPV6_GROUPS = 8;
/** One customer usually gets a /64 network at least, and can use every address in it. */
const NETWORK_GROUPS = 4;
const MAPPED_IPV4 = "0:0:0:0:0:ffff";

/**
 * Whom a request counts for: an IPv4 address, an IPv6 /64 network, or `UNKNOWN_CLIENT`.
 *
 * Each proxy adds the address it was called from at the end of `X-Forwarded-For`. So with one trusted
 * proxy only the last entry is true, with two the last but one, and the client may have written
 * everything before it. The key is personal data: never log it.
 */
export function clientKeyFrom(headers: Headers, trustedProxyHops: number): string {
  if (trustedProxyHops < 1) return UNKNOWN_CLIENT;
  const entries = headers.get("x-forwarded-for")?.split(",") ?? [];
  const address = entries.at(-trustedProxyHops)?.trim() ?? "";
  // Joined anew, because a part of a text can keep the whole header in memory.
  if (isIPv4(address)) return address.split(".").join(".");
  return isIPv6(address) ? networkOf(address) : UNKNOWN_CLIENT;
}

function networkOf(address: string): string {
  const groups = groupsOf(address);
  if (groups.slice(0, 6).join(":") === MAPPED_IPV4) {
    return groups
      .slice(6)
      .map((group) => Number.parseInt(group, 16))
      .flatMap((value) => [value >> 8, value & 0xff])
      .join(".");
  }
  return `${groups.slice(0, NETWORK_GROUPS).join(":")}::/64`;
}

/** The eight groups in lower-case hexadecimal, whatever way the address is written. */
function groupsOf(address: string): string[] {
  const canonical = new URL(`http://[${address.replace(/%.*$/, "")}]`).hostname.slice(1, -1);
  const written = canonical.split(":").filter(Boolean).length;
  return canonical
    .replace("::", `:${"0:".repeat(IPV6_GROUPS - written)}`)
    .split(":")
    .filter(Boolean);
}
