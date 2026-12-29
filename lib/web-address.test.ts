import { expect, it } from "vitest";
import { isWebAddress } from "./web-address";

it.each([
  ["https://app.example/x", true],
  ["http://app.example", true],
  ["javascript:alert(1)", false],
  ["data:text/html,x", false],
  ["app.example", false],
  ["", false],
])("%s: %s", (url, isAddress) => {
  expect(isWebAddress(url)).toBe(isAddress);
});
