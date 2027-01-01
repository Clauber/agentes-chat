import { afterEach, describe, expect, mock, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";
import { act, cleanup, render } from "../../../packages/ui/node_modules/@testing-library/react";

// As in the app: expo-router reads both as it loads, and elsewhere a screen's effects read the stack of the draw before.
Object.assign(globalThis, { __DEV__: false });
setupDom();
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  writable: true,
  value: { product: "ReactNative" },
});
await import("./native");
mock.module(Bun.resolveSync("expo-constants", Bun.resolveSync("expo-router/package.json", import.meta.dir)), () => ({
  default: { expoConfig: {} },
}));
const { createRef, useSyncExternalStore } = await import("react");
const core = await import("expo-router/build/react-navigation/core/index");
const { BaseNavigationContainer } = await import("expo-router/build/react-navigation/core/BaseNavigationContainer");
const { RoutingQueueProvider } = await import("expo-router/build/global-state/routingQueueContext");
const { RemovalPreventionProvider } = await import("expo-router/build/global-state/removalPrevention");
const standIn = await import("expo-router");
// The app's hook, on expo-router's own navigation.
mock.module("expo-router", () => ({ ...standIn, useNavigation: core.useNavigation, useRoute: core.useRoute }));
const { useConversationUnder } = await import("../src/ui/navigation");

// biome-ignore lint/suspicious/noExplicitAny: a navigator's state and actions, as expo-router keeps them
type Any = any;

/** Whether the lists are here: until then a thread's screen doesn't know that a conversation holds it. */
let listed = true;
const waiting = new Set<() => void>();
const listsCome = () => {
  listed = true;
  for (const heard of waiting) heard();
};

function Chat() {
  const { channelId, thread = null } = (core.useRoute().params ?? {}) as { channelId: string; thread?: string };
  const known = useSyncExternalStore(
    (heard) => {
      waiting.add(heard);
      return () => void waiting.delete(heard);
    },
    () => listed,
  );
  useConversationUnder(channelId, known ? thread : null);
  return null;
}

/** expo-router's own stack (with our patch), at the tabs. */
async function atTheTabs() {
  const Nav = core.createNavigatorFactory(({ children }: Any) => {
    const { state, descriptors, NavigationContent } = core.useNavigationBuilder(core.StackRouter as Any, { children });
    return (
      <NavigationContent>
        {state.routes.map((r: Any) => (
          <div key={r.key}>{(descriptors as Any)[r.key].render()}</div>
        ))}
      </NavigationContent>
    );
  })() as Any;
  const ref = createRef<Any>();
  const start = {
    stale: false,
    key: "main",
    type: "stack",
    index: 0,
    routeKeySeq: 0,
    routeNames: ["(tabs)", "chat"],
    routes: [{ key: "tabs", name: "(tabs)" }],
  };
  render(
    <RoutingQueueProvider>
      <RemovalPreventionProvider>
        <BaseNavigationContainer ref={ref} initialState={start as Any}>
          <Nav.Navigator>
            <Nav.Screen name="(tabs)">{() => null}</Nav.Screen>
            <Nav.Screen name="chat" component={Chat} />
          </Nav.Navigator>
        </BaseNavigationContainer>
      </RemovalPreventionProvider>
    </RoutingQueueProvider>,
  );
  await act(async () => {});
  const ask = (type: string, params?: object) =>
    ref.current.dispatch(params ? { type, payload: { name: "chat", params } } : { type });
  const say = ({ name, params }: Any) =>
    params ? `${params.channelId}${params.thread ? ` > ${params.thread}` : ""}` : name;
  const now = () => ref.current.getRootState();
  return {
    go: (type: string, params?: object) => act(async () => ask(type, params)),
    /** Both before the next draw. */
    goAsTheListsCome: (type: string) =>
      act(async () => {
        ask(type);
        listsCome();
      }),
    /** The screens a person can go back through, the one in front last. */
    up: () =>
      now()
        .routes.slice(0, now().index + 1)
        .map(say),
    /** The ones made ready, on no screen. */
    prepared: () =>
      now()
        .routes.slice(now().index + 1)
        .map(say),
  };
}

afterEach(() => {
  cleanup();
  listed = true;
});

describe("going back from a thread leads to its conversation", () => {
  const thread = { channelId: "c1", thread: "t1" };

  test("opened from a notification or a link", async () => {
    const stack = await atTheTabs();
    await stack.go("PUSH", thread);
    expect(stack.up()).toEqual(["(tabs)", "c1", "c1 > t1"]);
    await stack.go("GO_BACK");
    expect(stack.up()).toEqual(["(tabs)", "c1"]);
  });

  test("opened from its preview, which puts nothing under it while it is only held", async () => {
    const stack = await atTheTabs();
    await stack.go("PRELOAD", thread);
    expect({ up: stack.up(), prepared: stack.prepared() }).toEqual({ up: ["(tabs)"], prepared: ["c1 > t1"] });
    await stack.go("PUSH", thread);
    expect({ up: stack.up(), prepared: stack.prepared() }).toEqual({ up: ["(tabs)", "c1", "c1 > t1"], prepared: [] });
    await stack.go("GO_BACK");
    expect(stack.up()).toEqual(["(tabs)", "c1"]);
  });

  test("with another preview held, or another screen over it, by the time the lists are here", async () => {
    listed = false;
    const held = await atTheTabs();
    await held.go("PUSH", thread);
    await held.go("PRELOAD", { channelId: "c2" });
    await act(async () => listsCome());
    expect(held.up()).toEqual(["(tabs)", "c1", "c1 > t1"]);
    cleanup();

    listed = false;
    const covered = await atTheTabs();
    await covered.go("PUSH", thread);
    await covered.go("PUSH", { channelId: "c2" });
    await act(async () => listsCome());
    expect(covered.up()).toEqual(["(tabs)", "c1", "c1 > t1", "c2"]);
  });

  test("left just as the lists come: to its conversation too, and the thread doesn't come up again", async () => {
    listed = false;
    const stack = await atTheTabs();
    await stack.go("PUSH", thread);
    await stack.goAsTheListsCome("GO_BACK");
    expect(stack.up()).toEqual(["(tabs)", "c1"]);
  });
});
