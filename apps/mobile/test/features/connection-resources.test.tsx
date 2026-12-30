import { describe, expect, test } from "bun:test";
import { type ConnectionResources, useCompleteOAuth } from "@agenteschat/client";
import {
  connectMetaAds,
  listMetaAds,
  META_ADS_CONNECTION,
  manyAccounts,
  oneAccount,
  sharedByMeta,
  twoClients,
} from "../../../web/test/fakes/meta-ads";
import {
  controls,
  type FakeState,
  meWithRole,
  ORG_ID,
  phone,
  press,
  seedState,
  settle,
  show,
  until,
  words,
} from "../render";

const { ConnectionScreen } = await import("../../src/features/connectors/ConnectionScreen");
const { ResourcesScreen } = await import("../../src/features/connectors/ResourcesScreen");
const { useAnnounceConnected } = await import("../../src/features/connectors/connect");
const { Button } = await import("../../src/ui");

const open = async (shared: ConnectionResources = twoClients(), member = false) => {
  const state = connectMetaAds(seedState(), shared);
  if (member) meWithRole(state, []);
  await show(<ResourcesScreen connectionId={META_ADS_CONNECTION} fresh />, { state, server: listMetaAds });
  return state;
};
const saved = (state: FakeState) =>
  state.calls.filter((c) => c.method === "connectors.setResources").map((c) => c.args[2]);
/** The rows with a check, on or off (an iPhone says it as selected). */
const checked = () =>
  [...document.querySelectorAll("[aria-selected]")].map((x) => x.getAttribute("aria-selected") === "true");

describe("which ad accounts and Pages a Meta Ads connection's agents use, on the phone", () => {
  test("a row of the connection says the choice and opens it", async () => {
    const shared = twoClients();
    shared.pages.chosen = [shared.pages.items?.[0]?.id ?? ""];
    await show(<ConnectionScreen id={META_ADS_CONNECTION} />, {
      state: connectMetaAds(seedState(), shared),
      server: listMetaAds,
    });
    expect(words()).toContain("2 of 2 ad accounts and 1 of 3 Pages");
    await press("Ad accounts and Pages");
    expect(String(phone.opened.at(-1))).toContain(`/connectors/resources?id=${META_ADS_CONNECTION}`);
  });

  test("everything is on; a tap saves at once, and Undo brings it back", async () => {
    const state = await open();
    expect(checked()).toEqual(Array(7).fill(true));
    expect(words()).toContain("Business: Harbor Books Inc");
    await press("Harbor Books Kids");
    expect(words()).toContain("2 of 3 Pages");
    // Every ad account, their "Select all" too, then the Pages', whose one says that only some are on.
    expect(checked()).toEqual([true, true, true, false, true, true, false]);
    expect(document.querySelector('[aria-checked="mixed"]')?.textContent).toContain("Select all");
    expect(words()).toContain("Agents now use 2 of 3 Pages.");
    await press("Undo");
    expect(words()).toContain("3 of 3 Pages");
    expect(saved(state)).toEqual([{ pages: [expect.any(String), expect.any(String)] }, { pages: null }]);
  });

  test("200 ad accounts: the first ones, with the Pages in sight, and the rest behind a tap", async () => {
    await open(manyAccounts());
    expect(checked()).toHaveLength(7 + 3);
    await press("Show 194 more");
    expect(checked().length).toBeGreaterThan(7 + 3);
    expect(words()).not.toContain("Show 194 more");
  });

  test("one ad account has its check, a list Meta didn't send has a retry, and a member only reads", async () => {
    await open(oneAccount());
    expect(checked()).toEqual([true]);
    expect(words()).toContain("1 of 1 ad account");
    expect(words()).toContain("No Page was shared");
    expect(controls()).toContain("Reconnect");
    await open(sharedByMeta(null, twoClients().pages.items));
    expect(words()).toContain("Meta didn't send this list.");
    expect(controls()).toContain("Try again");
    const state = await open(twoClients(), true);
    expect(controls().filter((name) => /^(Acme|Harbor)/.test(name) && !name.endsWith("(off)"))).toEqual([]);
    expect(words()).toContain("Only whoever manages apps changes it.");
    expect(saved(state)).toEqual([]);
  });

  test("connecting opens it, and so does signing in again", async () => {
    function Ends({ outcome }: { outcome: "connected" | "reconnected" }) {
      const announce = useAnnounceConnected();
      return (
        <Button
          variant="secondary"
          label="End"
          onPress={() => void announce(META_ADS_CONNECTION, outcome, { giveTo: [] })}
        />
      );
    }
    for (const outcome of ["connected", "reconnected"] as const) {
      // The lists are read before the sign-in ends, as on the screen that connects.
      await show(
        <>
          <ConnectionScreen id={META_ADS_CONNECTION} />
          <Ends outcome={outcome} />
        </>,
        { state: connectMetaAds(seedState()), server: listMetaAds },
      );
      await press("End");
      await settle(6);
      expect(String(phone.opened.at(-1))).toContain(`/connectors/resources?id=${META_ADS_CONNECTION}&fresh=1`);
    }
  });

  test("signing in again to share more: the lists open with them, never with the ones from before", async () => {
    const shared = twoClients();
    const state = connectMetaAds(
      seedState(),
      sharedByMeta(shared.adAccounts.items, (shared.pages.items ?? []).slice(0, 2)),
    );
    let answer = () => {};
    function SignsInAgain() {
      const complete = useCompleteOAuth(ORG_ID);
      return complete.isSuccess ? (
        <ResourcesScreen connectionId={META_ADS_CONNECTION} fresh />
      ) : (
        <>
          <ConnectionScreen id={META_ADS_CONNECTION} />
          <Button variant="secondary" label="Sign in" onPress={() => complete.mutate({ state: "s", code: "c" })} />
        </>
      );
    }
    await show(<SignsInAgain />, {
      state,
      server: (api) => {
        listMetaAds(api);
        const { resources } = api.connectors;
        api.connectors.completeOAuth = async () => {
          state.connectionResources = { [META_ADS_CONNECTION]: shared };
          // Meta takes its time to list them.
          api.connectors.resources = async (...args) => {
            await new Promise<void>((done) => {
              answer = done;
            });
            return resources(...args);
          };
          return { connectionId: META_ADS_CONNECTION, connector: "meta-ads", outcome: "reconnected" };
        };
      },
    });
    await until(() => expect(words()).toContain("2 of 2 Pages"));
    await press("Sign in");
    await settle(6);
    expect(words()).not.toContain("2 of 2 Pages");
    answer();
    await until(() => expect(words()).toContain("3 of 3 Pages"));
  });
});
