import { afterEach, expect, mock, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup } from "@testing-library/react";
import { createVersionWatch, startVersionWatch } from "@/lib/app-version";
import { createFakeApi } from "./fake-api";
import type { FakeSocket } from "./fake-socket";
import { renderPage, settle } from "./render";

const page = (entry: string) => `<script type="module" crossorigin src="${entry}"></script>`;

// The watch is the app's one (`main.tsx` starts it): left inert for the tests after this one.
afterEach(() => {
  cleanup();
  startVersionWatch(createVersionWatch({ loaded: null, fetchHtml: async () => "", onStale: () => {} }));
});

test("an app moved to the next process asks whether it serves a newer version", async () => {
  const fetchHtml = mock(async () => page("/assets/index-next.js"));
  const onStale = mock(() => {});
  startVersionWatch(createVersionWatch({ loaded: "/assets/index-now.js", fetchHtml, onStale }));
  const { sockets } = await renderPage(<div />, { api: createFakeApi(), org: true });
  const old = sockets.last();
  await act(async () => old.open());
  await act(async () => old.push({ type: "move" }));
  const next = sockets.last() as FakeSocket;
  expect(next).not.toBe(old);
  await act(async () => next.open());
  await act(async () => next.push({ type: "ready", orgId: "o", userId: "me" }));
  expect(fetchHtml).not.toHaveBeenCalled();
  await act(async () => old.push({ type: "pong" }));
  await settle();
  expect(fetchHtml).toHaveBeenCalledTimes(1);
  expect(onStale).toHaveBeenCalledTimes(1);
});
