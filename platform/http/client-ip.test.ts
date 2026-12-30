import { describe, expect, it } from "vitest";
import { clientKeyFrom, UNKNOWN_CLIENT } from "./client-ip";

const keyOf = (forwardedFor: string | undefined, trustedProxyHops = 1) =>
  clientKeyFrom(
    new Headers(forwardedFor === undefined ? {} : { "X-Forwarded-For": forwardedFor }),
    trustedProxyHops,
  );

describe("which forwarded value is trusted", () => {
  it.each([
    [1, "192.0.2.9"],
    [2, "192.0.2.8"],
    [3, "192.0.2.7"],
  ])("with %i trusted proxies it is the entry of the outermost one", (hops, expected) => {
    expect(keyOf("198.51.100.1, 192.0.2.7, 192.0.2.8, 192.0.2.9", hops)).toBe(expected);
  });

  it("values that the client sent itself change nothing", () => {
    const forged = ["198.51.100.1", "198.51.100.2, 203.0.113.5", "not an address", "", ",,,"];

    const keys = forged.map((value) => keyOf(`${value}, 192.0.2.9`));

    expect(new Set(keys)).toEqual(new Set(["192.0.2.9"]));
  });

  it("a repeated header counts as one list, in the order of arrival", () => {
    const headers = new Headers({ "X-Forwarded-For": "198.51.100.1" });
    headers.append("X-Forwarded-For", "192.0.2.9");

    expect(clientKeyFrom(headers, 1)).toBe("192.0.2.9");
  });

  it("a very long header still gives the trusted entry, and a short key", () => {
    expect(keyOf(`${"198.51.100.1, ".repeat(50_000)}192.0.2.9`)).toBe("192.0.2.9");
    expect(keyOf("1".repeat(500_000))).toBe(UNKNOWN_CLIENT);
    expect(keyOf(`fe80::1%${"a".repeat(500_000)}`)).toBe("fe80:0:0:0::/64");
  });
});

describe("without a trusted address all clients share one key", () => {
  it.each([
    ["no proxy is trusted", "192.0.2.9", 0],
    ["the header is missing", undefined, 1],
    ["the header is empty", "", 1],
    ["the trusted entry is empty", "192.0.2.9, ", 1],
    ["there are fewer entries than trusted proxies", "192.0.2.9", 2],
    ["the trusted entry is a word", "192.0.2.9, unknown", 1],
    ["the trusted entry has a port", "192.0.2.9:4711", 1],
    ["the trusted entry has leading zeros", "192.000.002.009", 1],
    ["the trusted entry is an address in brackets", "[2001:db8::1]", 1],
  ])("%s", (_case, forwardedFor, hops) => {
    expect(keyOf(forwardedFor, hops)).toBe(UNKNOWN_CLIENT);
  });
});

describe("IPv6", () => {
  it("one network cannot escape by changing its addresses", () => {
    const addresses = ["2001:db8:1:2::1", "2001:db8:1:2:ffff:ffff:ffff:ffff", "2001:DB8:1:2:0::9"];

    expect(new Set(addresses.map((address) => keyOf(address)))).toEqual(
      new Set(["2001:db8:1:2::/64"]),
    );
  });

  it("two networks have two keys", () => {
    expect(keyOf("2001:db8:1:3::1")).not.toBe(keyOf("2001:db8:1:2::1"));
  });

  it.each([
    ["::1", "0:0:0:0::/64"],
    ["2001:db8::", "2001:db8:0:0::/64"],
    ["1:2:3:4:5:6:7:8", "1:2:3:4::/64"],
    ["1::4:5:6:7:8", "1:0:0:4::/64"],
  ])("%s belongs to %s", (address, network) => {
    expect(keyOf(address)).toBe(network);
  });

  it.each(["::ffff:192.0.2.9", "::FFFF:c000:209", "0:0:0:0:0:ffff:192.0.2.9"])(
    "the mapped address %s is the IPv4 address",
    (address) => {
      expect(keyOf(address)).toBe("192.0.2.9");
    },
  );

  it("two mapped addresses have two keys", () => {
    expect(keyOf("::ffff:192.0.2.9")).not.toBe(keyOf("::ffff:192.0.2.10"));
  });
});
