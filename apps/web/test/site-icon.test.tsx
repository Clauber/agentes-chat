import { afterEach, beforeAll, beforeEach, describe, expect, jest, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { readFileSync } from "node:fs";
import { siteIconPath } from "@agenteschat/adapters/site-domain";
import { serverIconPath } from "@agenteschat/client/lib/connected";
import { DarkSurface, Message, type MessageLook, MessageLookContext, MessageText } from "@agenteschat/ui";
// @ts-expect-error @babel/core ships no types
import { transformSync } from "@babel/core";
import { act, cleanup, render } from "@testing-library/react";
import { reactCompilerPreset } from "@vitejs/plugin-react";
import { plugin } from "bun";
import { SiteIcon } from "@/components/browser/SiteIcon";
import { ConnectorIcon } from "@/components/ConnectorIcon";
import { Markdown } from "@/lib/markdown";

// The public suffix list, which the tile loads apart from the first screen.
beforeAll(async () => {
  await import("@agenteschat/adapters/site-domain");
  await Bun.sleep(1);
});
// happy-dom loads no picture, so each one reads as done with no size, as a failed one does: here they are on their way.
let complete: PropertyDescriptor | undefined;
const loading = (done: boolean) =>
  Object.defineProperty(window.HTMLImageElement.prototype, "complete", { configurable: true, get: () => done });
beforeEach(() => {
  complete = Object.getOwnPropertyDescriptor(window.HTMLImageElement.prototype, "complete");
  loading(false);
});
afterEach(() => {
  cleanup();
  jest.useRealTimers();
  if (complete) Object.defineProperty(window.HTMLImageElement.prototype, "complete", complete);
});

const wait = (ms: number) => act(() => void jest.advanceTimersByTime(ms));
const fail = (img: Element) => act(() => void img.dispatchEvent(new Event("error")));

test("an icon the server is still fetching: the fallback, never a broken picture, then the icon once it is there", async () => {
  jest.useFakeTimers();
  const { container } = render(<SiteIcon host="www.example.net" fallback={<i className="globe" />} />);
  const img = () => container.querySelector("img");
  expect(img()?.getAttribute("src")).toBe(siteIconPath("example.net", "light"));

  await fail(img() as Element);
  expect(img()).toBeNull();
  expect(container.querySelector(".globe")).not.toBeNull();

  // Asked again a little later: the server has it now.
  await wait(1_900);
  expect(img()).toBeNull();
  await wait(200);
  expect(img()?.getAttribute("src")).toBe(siteIconPath("example.net", "light"));
  await act(() => void (img() as Element).dispatchEvent(new Event("load")));
  expect(img()).not.toBeNull();
  expect(container.querySelector(".globe")).toBeNull();
});

test("a site with no icon: two more asks, then its letter for good", async () => {
  jest.useFakeTimers();
  const { container } = render(<SiteIcon host="shop.example.org" />);
  const img = () => container.querySelector("img");
  const letter = () => container.querySelector(".brw-site-icon--letter")?.textContent;

  await fail(img() as Element);
  expect(letter()).toBe("s");
  await wait(2_000);
  await fail(img() as Element);
  expect(letter()).toBe("s");
  await wait(6_000);
  await fail(img() as Element);
  await wait(60_000);
  expect(img()).toBeNull();
  expect(letter()).toBe("s");
});

test("an icon that failed before React put it on the page: the fallback all the same, never a broken picture", () => {
  // Done with no size: its error came while the conversation was drawn in the background, and React dropped it.
  loading(true);
  const { container } = render(<SiteIcon host="news.example.co.uk" fallback={<i className="globe" />} />);
  expect(container.querySelector("img")).toBeNull();
  expect(container.querySelector(".globe")).not.toBeNull();
});

test("as built: a site whose icon isn't there yet stops asking, then asks again", async () => {
  jest.useFakeTimers();
  // The React Compiler (vite.config.ts) once kept the first answer for good: an empty tile, never a letter nor an icon.
  const path = new URL("../../../packages/client/src/lib/site-icons.ts", import.meta.url).pathname;
  const compiled: string = transformSync(readFileSync(path, "utf8"), {
    filename: path,
    babelrc: false,
    configFile: false,
    parserOpts: { plugins: ["typescript"] },
    presets: [reactCompilerPreset().preset],
  }).code;
  const contents = compiled.replace(/from "(react[^"]*)"/g, (_, from) => `from "${require.resolve(from)}"`);
  plugin({ name: "as built", setup: (b) => void b.module("site-icons-as-built", () => ({ contents, loader: "ts" })) });
  const name = "site-icons-as-built";
  const { useSiteIconRetry }: typeof import("@agenteschat/client/lib/site-icons") = await import(name);
  function Tile() {
    const { waiting, missed } = useSiteIconRetry("example.edu");
    return waiting ? <i>letter</i> : <button type="button" onClick={missed} />;
  }
  const { container } = render(<Tile />);
  await act(() => void container.querySelector("button")?.click());
  expect(container.textContent).toBe("letter");
  await wait(2_000);
  expect(container.querySelector("button")).not.toBeNull();
});

describe("the icon for the surface under it", () => {
  const theme = (to: string | undefined) => {
    if (to) document.documentElement.dataset.theme = to;
    else delete document.documentElement.dataset.theme;
  };
  afterEach(() => {
    cleanup();
    theme(undefined);
  });
  const asked = (root: HTMLElement) => [...root.querySelectorAll("img")].map((img) => img.getAttribute("src"));

  test("the page's theme, also when it changes, or a surface drawn dark whatever the theme", async () => {
    const { container } = render(
      <>
        <SiteIcon host="example.net" />
        <DarkSurface.Provider value={true}>
          <SiteIcon host="example.net" />
        </DarkSurface.Provider>
      </>,
    );
    const at = (on: "dark" | "light") => siteIconPath("example.net", on);
    expect(asked(container)).toEqual([at("light"), at("dark")]);
    await act(async () => {
      theme("dark");
      await Bun.sleep(1);
    });
    expect(asked(container)).toEqual([at("dark"), at("dark")]);
  });

  test("an address in my message: the page's in a light bubble, its own in a solid one, whose table is the page's", () => {
    const mine = (tone: MessageLook["tone"], dark: boolean) => {
      theme(dark ? "dark" : undefined);
      const { container, unmount } = render(
        <MessageLookContext.Provider value={{ style: "bubbles", tone, mine: "#2b74e6", names: true }}>
          <Message own author="Joana" time="10:00">
            <MessageText>
              <Markdown source={"https://example.net/a\n\n| Site |\n|---|\n| https://example.net/b and more |"} />
            </MessageText>
          </Message>
        </MessageLookContext.Provider>,
      );
      const surfaces = asked(container).map((src) => new URLSearchParams(src?.split("?")[1]).get("on"));
      unmount();
      return surfaces;
    };
    expect(mine("light", false)).toEqual(["light", "light"]);
    expect(mine("light", true)).toEqual(["dark", "dark"]);
    expect(mine("strong", false)).toEqual(["dark", "light"]);
    expect(mine("strong", true)).toEqual(["dark", "dark"]);
    expect(mine("ink", false)).toEqual(["dark", "light"]);
    expect(mine("ink", true)).toEqual(["light", "dark"]);
  });

  test("a server's own icon asks for the theme's; our one-color marks carry a color for each", () => {
    theme("dark");
    const image =
      "/api/app/connector-icons/0f8fad5b-d9cb-469f-a165-70867728950e/7c9e6679-7425-40de-944b-e07fc1f90ae7/0123456789abcdef.png";
    const own = render(<ConnectorIcon def={null} label="Tickets" image={image} />);
    expect(asked(own.container)).toEqual([serverIconPath(image, "dark")]);
    const deep = render(<ConnectorIcon def={{ iconUrl: "/connectors/datadog.svg", brandColor: "#632CA6" }} label="" />);
    const mark = deep.container.querySelector<HTMLElement>(".connector-icon__mark");
    expect(mark?.style.getPropertyValue("--connector-color")).toBe("#632CA6");
    expect(mark?.style.getPropertyValue("--connector-color-dark")).toMatch(/^#(?!632CA6)[0-9a-f]{6}$/);
  });
});
