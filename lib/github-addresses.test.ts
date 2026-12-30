import { describe, expect, it } from "vitest";
import { allowedAvatar, githubPage, sharpAvatar } from "./github-addresses";

const AVATAR = "https://avatars.githubusercontent.com/u/7?v=4";
const ISSUE = "https://github.com/octo/app/issues/7";

describe("avatars", () => {
  it("only from the host of ADR-0006", () => {
    expect(allowedAvatar(AVATAR)).toBe(AVATAR);
  });

  it.each([
    "",
    "/u/7",
    "http://avatars.githubusercontent.com/u/7",
    "https://avatars.githubusercontent.com.evil.test/u/7",
    "https://evilavatars.githubusercontent.com/u/7",
    "https://evil.avatars.githubusercontent.com/u/7",
    "https://avatars.githubusercontent.com:8443/u/7",
    "https://evil@avatars.githubusercontent.com/u/7",
    "https://:evil@avatars.githubusercontent.com/u/7",
    "blob:https://avatars.githubusercontent.com/u/7",
    "javascript:alert(1)",
    `${AVATAR}${"&".repeat(500)}`,
  ])("not %j", (address) => {
    expect(allowedAvatar(address)).toBeNull();
    expect(sharpAvatar(address, 20)).toBeNull();
  });

  // The browser would look for the text itself on DevBoard: an address without "//" is relative there.
  it("are given as a full address", () => {
    expect(allowedAvatar("https:avatars.githubusercontent.com/u/7?v=4")).toBe(AVATAR);
  });

  it("are asked for in twice their size on the screen", () => {
    expect(sharpAvatar(AVATAR, 20)).toBe(`${AVATAR}&s=40`);
    expect(sharpAvatar(`${AVATAR}&s=460`, 32)).toBe(`${AVATAR}&s=64`);
    expect(sharpAvatar(null, 20)).toBeNull();
    expect(sharpAvatar(undefined, 20)).toBeNull();
  });
});

describe("pages of GitHub", () => {
  it("are on exactly its host", () => {
    expect(githubPage(ISSUE)).toBe(ISSUE);
    expect(githubPage(`${ISSUE}?a=1#issuecomment-1`)).toBe(`${ISSUE}?a=1#issuecomment-1`);
  });

  it("are given as a full address, never as one that leads to a page of DevBoard", () => {
    expect(githubPage("https:github.com/octo/app/issues/7")).toBe(ISSUE);
  });

  it.each([
    "",
    "/octo/app/issues/7",
    "//github.com/octo/app",
    "http://github.com/octo/app",
    "https://github.com.evil.example/x",
    "https://gist.github.com/octo/1",
    "https://evilgithub.com/x",
    "https://github.com:8443/octo/app",
    "https://github.com@evil.example/x",
    "https://evil@github.com/x",
    "https://:evil@github.com/x",
    "https://evil.example\\@github.com/x",
    "https://githu\u0432.com/x",
    "blob:https://github.com/x",
    "data:text/html,<script>alert(1)</script>",
    "javascript:alert(1)//https://github.com/",
  ])("not %j", (address) => {
    expect(githubPage(address)).toBeNull();
  });
});
