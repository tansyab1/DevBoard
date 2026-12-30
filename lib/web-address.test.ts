import { expect, it } from "vitest";
import { isWebAddress } from "./web-address";

it.each([
  ["https://app.example/x", true],
  ["http://app.example", true],
  ["javascript:alert(1)", false],
  ["data:text/html,x", false],
  ["app.example", false],
  ["HTTPS://app.example", true],
  // As somebody typed it into the form of GitHub. A browser skips the space.
  [" https://app.example", true],
  [" https:/logout", false],
  // In a page of DevBoard, each of these can lead into DevBoard, or to a host that nobody reads in it.
  ["https:/logout", false],
  ["https:api/v1/x", false],
  ["https:logout", false],
  ["https:\\\\app.example", false],
  ["https:/\\app.example", false],
  ["https:///app.example", false],
  ["https://\\app.example", false],
  ["ht\ttps://app.example", false],
  ["https:/\t/app.example", false],
  ["https://\t/app.example", false],
  ["", false],
  ["https://[app.example", false],
])("%s: %s", (url, isAddress) => {
  expect(isWebAddress(url)).toBe(isAddress);
});
