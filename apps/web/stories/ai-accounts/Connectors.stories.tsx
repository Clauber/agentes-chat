import type { ApiClient, Connection, ConnectionResources, ConnectorDef } from "@agenteschat/client";
import type { CodingMode } from "@agenteschat/client/lib/coding-mode";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { ADA_ID, ADMIN_ROLE_ID, ATLAS_ID, type FakeState, meWithRole } from "../../test/fake-api";
import {
  listMetaAds,
  manyAccounts,
  oneAccount,
  oneClientOn,
  sharedByMeta,
  connectMetaAds as signedInMetaAds,
  twoClients,
} from "../../test/fakes/meta-ads";
import { ORG_ID, screen } from "../app";
import { keyFocus, onPage } from "../plays";

const meta = {
  title: "Web/AI accounts/Connectors",
  parameters: {
    covers: {
      route: "/org/$orgId/settings/$section",
      files: [
        "components/AppStore.tsx",
        "components/app-store-context.tsx",
        "components/ConnectorCatalog.tsx",
        "components/Connectors.tsx",
        "components/ConnectFlow.tsx",
        "components/OwnApp.tsx",
        "components/MaestriDialog.tsx",
        "components/ConnectorDialog.tsx",
        "components/AppAudience.tsx",
        "components/ConnectionResources.tsx",
        "components/CodingModeRow.tsx",
        "components/ConnectedRow.tsx",
        "components/ReconnectPill.tsx",
        "pages/settings-sections.ts",
      ],
    },
  },
} satisfies Meta;
export default meta;

const SETTINGS = `/org/${ORG_ID}/settings/connectors`;
/** The app store, a dialog over Settings › Apps. */
const STORE = `${SETTINGS}?apps=store`;

/** The seeded GitHub connection's dialog, over Settings' list. */
const GITHUB = `${SETTINGS}?service=on:conn-gh`;

/** The store: the categories beside the page, featured services, what is already connected. */
export const Store: StoryObj = screen(STORE, {});

export const T3Code: StoryObj = screen(`${STORE}&app=coding:t3`, {});
export const Orca: StoryObj = screen(`${STORE}&app=coding:orca`, {});
export const Maestri: StoryObj = screen(`${STORE}&app=coding:maestri`, {});
export const MaestriPairing: StoryObj = screen(`${STORE}&app=coding:maestri`, {
  prepare(api) {
    api.code.maestri = async () => ({ computers: [{ id: "computer", label: "Studio" }], links: [] });
  },
  play: async () => {
    const page = within(document.body);
    await userEvent.click(await page.findByRole("button", { name: /Maestri/ }, { timeout: 5000 }));
    await onPage(".cflow [role='group']");
  },
});

/** A category reached by Tab: its ring whole inside the list, which scrolls and clips what it holds. */
export const StoreCategoryFocused: StoryObj = screen(STORE, {
  play: async () => {
    await keyFocus(await onPage(".app-store .ac-dialog__navitem"));
  },
});

/** Types into the store's search, on top of its categories (ADR 0016 addendum of 2026-12-17). */
const searchFor = async (words: string) => {
  const page = within(document.body);
  const store = within(await page.findByRole("dialog", { name: "App store" }, { timeout: 5000 }));
  await userEvent.type(await store.findByRole("combobox", { name: "Search apps" }, { timeout: 5000 }), words);
  return { page, store };
};

/** Typed into the search: the services that match with the typed part heavier, a category, every result last. */
export const StoreSearchSuggestions: StoryObj = screen(STORE, {
  play: async () => {
    const { page } = await searchFor("doc");
    await page.findByRole("listbox", { name: "Suggestions" }, { timeout: 5000 });
  },
});

/** Enter in the search: every result as the page, best first, under how many there are. */
export const StoreSearchResults: StoryObj = screen(STORE, {
  play: async () => {
    const { store } = await searchFor("docs{Enter}");
    await store.findByRole("heading", { name: /results for “docs”/ }, { timeout: 5000 });
  },
});

/** Nothing matches: said in the suggestions, over the way in by address. */
export const StoreSearchNothing: StoryObj = screen(STORE, {
  play: async () => {
    const { page } = await searchFor("zzz");
    await within(await page.findByRole("listbox", { name: "Suggestions" }, { timeout: 5000 })).findByText(
      "Nothing found for “zzz”.",
    );
  },
});

/** A connected service's dialog: its account, who uses it, what agents can do with it, its routine. */
export const ServicePage: StoryObj = screen(GITHUB, {});

/** A connected service as the store shows it. */
export const StoreServiceConnected: StoryObj = screen(`${STORE}&app=github`, {});

/** A service not connected yet: its page offers the connect button. */
export const ServicePageNotConnected: StoryObj = screen(`${STORE}&app=sentry`, {});

/**
 * The store's old address, kept for the links that still name it (ADR 0016 addendum of 2026-12-13): Settings › Apps,
 * with the store open over it on the service the link names.
 */
export const OldAddress: StoryObj = {
  ...screen(`/org/${ORG_ID}/connectors?service=sentry`, {
    // The service's page, which only the store opens, over Settings › Apps.
    play: async () => {
      const page = within(document.body);
      await expect(await page.findByRole("button", { name: "Connect Sentry" }, { timeout: 5000 })).toBeVisible();
    },
  }),
  parameters: { layout: "fullscreen", covers: { route: "/org/$orgId/connectors" } },
};
OldAddress.name = "The store's old address";

/** A connection whose sign-in ended: it asks to be reconnected. */
export const NeedsReconnect: StoryObj = screen(GITHUB, {
  state: (s: FakeState) => {
    const github = s.connections[0];
    if (github) github.status = "needs_reconnect";
    return s;
  },
});

/** A connection with a name that does not fit. */
export const LongName: StoryObj = {
  ...screen(SETTINGS, {
    state: (s) => {
      const github = s.connections[0];
      if (github)
        github.label = "Engineering repositories for the whole company, including every archived and forked project";
      return s;
    },
  }),
  tags: ["long-text"],
};

/** Settings, Connectors, with nothing connected. */
export const SettingsEmpty: StoryObj = screen(SETTINGS, {
  state: (s) => {
    s.connections = [];
    s.scopes = {};
    return s;
  },
});

const openMenu = async () => {
  const page = within(document.body);
  await userEvent.click(await page.findByRole("button", { name: "More for GitHub" }, { timeout: 5000 }));
  return page.findByRole("menu", {}, { timeout: 5000 });
};

/** A connection's menu, open. */
export const ConnectionMenu: StoryObj = screen(GITHUB, {
  play: async () => {
    await openMenu();
  },
});

/** Renaming a connection. */
export const Rename: StoryObj = screen(GITHUB, {
  play: async () => {
    await userEvent.click(within(await openMenu()).getByRole("menuitem", { name: "Rename" }));
    await expect(await within(document.body).findByRole("dialog", {}, { timeout: 5000 })).toBeVisible();
  },
});

/** Disconnecting a connection asks first: the faces of the agents that lose it, then the sentence naming them. */
export const Disconnect: StoryObj = screen(GITHUB, {
  play: async () => {
    await userEvent.click(within(await openMenu()).getByRole("menuitem", { name: "Disconnect" }));
    await expect(
      await within(document.body).findByRole("dialog", { name: "Disconnect GitHub?" }, { timeout: 5000 }),
    ).toBeVisible();
  },
});

/** A row of the connection's dialog, opened: its own page in the dialog. */
const openRow = (name: RegExp) => async () => {
  const page = within(document.body);
  await userEvent.click(await page.findByRole("button", { name }, { timeout: 5000 }));
  await page.findByRole("button", { name: "Back" }, { timeout: 5000 });
};

/** "Who uses it": a check per agent, and all of them at once. */
export const WhoUsesIt: StoryObj = screen(GITHUB, { play: openRow(/^Who uses it/) });

/** Two agents at different levels: one level for both over them, "Mixed" until one is picked. */
export const WhoUsesItMixed: StoryObj = screen(GITHUB, {
  prepare: async (api) => {
    const none = { all: false, connectors: {}, scopes: [], tools: { allow: [], deny: [] } };
    await api.access.set(ORG_ID, ADA_ID, { ...none, connectors: { "conn-gh": true } });
    await api.access.set(ORG_ID, ATLAS_ID, {
      ...none,
      scopes: [{ connectionId: "conn-gh", scope: "github:repo.read" }],
    });
  },
  play: openRow(/^Who uses it/),
});

/** Apps not for everyone (ADR 0350): GitHub is a role's and a person's, a long-named one nobody's. */
const closedApps = (s: FakeState) => {
  const [github] = s.connections as [Connection];
  const label = "Sales warehouse for the whole Northwind group";
  s.connections = [github, { ...github, id: "conn-warehouse", connector: "linear", label, accountLabel: null }];
  s.audiences = {
    "conn-gh": { everyone: false, roleIds: [ADMIN_ROLE_ID], userIds: ["u-joao"] },
    "conn-warehouse": { everyone: false, roleIds: [], userIds: [] },
  };
  return s;
};
const whoMayUse = async (name: string) => {
  const page = within(document.body);
  await userEvent.click(await page.findByRole("button", { name: /^People with access/ }, { timeout: 5000 }));
  await page.findByRole("dialog", { name }, { timeout: 5000 });
};

/** The list says whose an app is when it isn't everyone's. */
export const ClosedApps: StoryObj = { ...screen(SETTINGS, { state: closedApps }), tags: ["long-text"] };

/** Who can use an app: a role and a person here. */
export const WhoMayUseIt: StoryObj = screen(GITHUB, {
  state: closedApps,
  play: () => whoMayUse("Who can use GitHub"),
});

/** An app everyone can use: nobody to add. */
export const EveryoneMayUseIt: StoryObj = screen(GITHUB, { play: () => whoMayUse("Who can use GitHub") });

/** Connecting's last step: the agents that use it, and under them the people who may ask them to. */
export const Connected: StoryObj = screen(`${SETTINGS}?connected=github`, {
  play: async () => {
    const page = within(document.body);
    await page.findByRole("button", { name: /^People with access/ }, { timeout: 5000 });
  },
});

/** Who will use a service, picked before connecting it: the same choice, every agent picked. */
export const WhoWillUseIt: StoryObj = screen(`${STORE}&app=sentry`, { play: openRow(/^Change: Who uses it/) });

/** "What they can do": the tools by the level they work at, each group with its count. */
export const WhatTheyCanDo: StoryObj = screen(GITHUB, { play: openRow(/^What they can do/) });

/** Which ad accounts and Pages a Meta Ads connection's agents use (ADR 0170), as connecting again opens it. */
const adAccounts = (shared: ConnectionResources) =>
  screen(`${SETTINGS}?connected=meta-ads&outcome=reconnected`, {
    state: (s) => signedInMetaAds(s, shared),
    prepare: listMetaAds,
    play: async () => {
      const page = within(document.body);
      const dialog = within(await page.findByRole("dialog", { name: "Ad accounts and Pages" }, { timeout: 5000 }));
      await dialog.findByRole("region", { name: "Pages" }, { timeout: 5000 });
    },
  });
export const AdAccountsAndPages: StoryObj = adAccounts(twoClients());
export const AdAccountsAndPagesOneClient: StoryObj = adAccounts(oneClientOn());
export const AdAccountsAndPagesNothingToChoose: StoryObj = adAccounts(oneAccount());
export const AdAccountsAndPagesNone: StoryObj = adAccounts(sharedByMeta([], []));
export const AdAccountsAndPagesNotSent: StoryObj = adAccounts(sharedByMeta(twoClients().adAccounts.items, null));
export const AdAccountsAndPagesMany: StoryObj = { ...adAccounts(manyAccounts()), tags: ["long-text"] };

/**
 * A T3 Code connection (ADR 0320 addendum of 2026-12-26): its server lists the launch tool, so its dialog has
 * "Default thread permission". `mode`: what the connection says now.
 */
const t3Connection = (mode: CodingMode) => async (api: ApiClient) => {
  await api.customConnectors.connect(ORG_ID, {
    serverUrl: "https://oauth.t3.example.com/mcp",
    label: "T3 Code",
    returnTo: "/",
  });
  const list = api.customConnectors.list;
  const launch = {
    name: "t3_thread_launch",
    label: "Launch a thread",
    description: "",
    access: "approval" as const,
    readOnlyHint: false,
    firstSeenAt: "2026-12-01T12:00:00.000Z",
  };
  api.customConnectors.list = async (orgId, options) =>
    (await list(orgId, options)).map((server) =>
      server.label === "T3 Code" ? { ...server, codingMode: server.codingMode ?? mode, tools: [launch] } : server,
    );
};
/** Settings › Apps, the T3 Code connection's dialog, then its permissions' three choices. */
const openT3Permissions = async () => {
  const page = within(document.body);
  await userEvent.click(await page.findByRole("button", { name: /T3 Code/ }, { timeout: 5000 }));
  await userEvent.click(await page.findByRole("button", { name: /Default thread permission/ }, { timeout: 5000 }));
  return within(await page.findByRole("dialog", { name: "Default thread permission" }, { timeout: 5000 }));
};

/** T3 Code's permissions in its connection's dialog: supervised, auto-accept edits, auto or full access. */
export const T3Permissions: StoryObj = screen(SETTINGS, {
  prepare: t3Connection("auto"),
  play: async () => void (await openT3Permissions()),
});

/** Full access asks once more, with its own button, before it saves. */
export const T3PermissionsFullAccess: StoryObj = screen(SETTINGS, {
  prepare: t3Connection("ask"),
  play: async () => {
    const dialog = await openT3Permissions();
    await userEvent.click(await dialog.findByRole("radio", { name: /Full access/ }));
    await dialog.findByRole("button", { name: "Give full access" });
  },
});

/**
 * Opens the store's "Connect by address" and returns the connect dialog. It waits for the store first: Settings › Apps
 * under it has a button of its own, which a cold load finds before the store opens, and the store then covers its dialog.
 */
const connectByAddress = async () => {
  const page = within(document.body);
  const store = within(await page.findByRole("dialog", { name: "App store" }, { timeout: 5000 }));
  await userEvent.click(await store.findByRole("button", { name: "Connect by address" }, { timeout: 5000 }));
  return within(await page.findByRole("dialog", { name: /Connect by address/ }, { timeout: 5000 }));
};

/** Connecting a server by its address: the address, with the advanced settings under their button. */
export const ConnectByAddress: StoryObj = screen(STORE, { play: () => connectByAddress().then(() => {}) });

/** The same, its advanced settings open: name, for whom, how to sign in, request headers. */
export const ConnectByAddressAdvanced: StoryObj = screen(STORE, {
  play: async () => {
    const dialog = await connectByAddress();
    await userEvent.click(await dialog.findByText("Advanced settings", {}, { timeout: 5000 }));
    await dialog.findByRole("radiogroup", { name: "Who it's for" }, { timeout: 5000 });
  },
});

/** A service that lets in only apps it approved: Meta Ads, or a server by an address too long for one line. */
const refusing = (options: { member?: boolean; saved?: boolean } = {}) => ({
  ...(options.member
    ? {
        state: (s: FakeState) => {
          meWithRole(s, []);
          return s;
        },
      }
    : {}),
  prepare: async (api: ApiClient) => {
    const { connectors, ...catalog } = await api.connectors.catalog();
    const linear = connectors.find((c) => c.id === "linear") as ConnectorDef;
    const metaAds: ConnectorDef = {
      ...linear,
      id: "meta-ads",
      label: "Meta Ads",
      category: "marketing",
      description: "Meta (Facebook and Instagram) ad campaigns and results.",
      serverUrl: "https://mcp.facebook.com/ads",
      iconUrl: "/connectors/meta.svg",
      brandColor: "#0467DF",
      auth: ["oauth"],
      composioOffers: true,
    };
    api.connectors.catalog = async () => ({ ...catalog, connectors: [...connectors, metaAds] });
    api.customConnectors.connect = async () => ({
      status: "needs_key",
      reason: "not_approved",
      detail: "invalid_client_metadata: Dynamic registration is not available for this client.",
    });
    if (options.saved)
      await api.customConnectors.setOwnClient(ORG_ID, { serverUrl: metaAds.serverUrl, clientId: "1234567890" });
  },
});
const connectMetaAds = async () => {
  const page = within(document.body);
  await userEvent.click(await page.findByRole("button", { name: "Connect Meta Ads" }, { timeout: 5000 }));
  const dialog = within(await page.findByRole("dialog", { name: "Connect Meta Ads" }, { timeout: 5000 }));
  await dialog.findByText(/lets in only apps it approved/, {}, { timeout: 5000 });
  return dialog;
};
const META_ADS = `${STORE}&app=meta-ads`;

/** Refused by Meta: why, and the first of three steps to an app of the workspace's own. */
export const RefusedSteps: StoryObj = screen(META_ADS, {
  ...refusing(),
  play: async () => {
    const dialog = await connectMetaAds();
    await dialog.findByRole("link", { name: "Open Meta for Developers" }, { timeout: 5000 });
  },
});

/** The last step with nothing typed: what is missing, in its field. */
export const RefusedStepsMissingId: StoryObj = screen(META_ADS, {
  ...refusing(),
  play: async () => {
    const dialog = await connectMetaAds();
    await userEvent.click(await dialog.findByRole("button", { name: "Paste the App ID" }, { timeout: 5000 }));
    await userEvent.click(await dialog.findByRole("button", { name: "Continue on Meta Ads" }, { timeout: 5000 }));
    await dialog.findByText("Paste the App ID to continue.", {}, { timeout: 5000 });
  },
});

/** Its advanced settings, with an app already saved: the rest of what that app may need, and removing it. */
export const RefusedStepsAdvanced: StoryObj = screen(META_ADS, {
  ...refusing({ saved: true }),
  play: async () => {
    const dialog = await connectMetaAds();
    await userEvent.click(await dialog.findByText("Advanced settings", {}, { timeout: 5000 }));
    await dialog.findByRole("button", { name: "Remove your app" }, { timeout: 5000 });
  },
});

/** The same, for someone who doesn't manage apps: they ask who does. */
export const RefusedAskAdmin: StoryObj = screen(META_ADS, {
  ...refusing({ member: true }),
  play: async () => {
    const dialog = await connectMetaAds();
    await dialog.findByRole("button", { name: "Ask an admin" }, { timeout: 5000 });
  },
});

/** A server by its address refused us: the steps in general words, its long host whole in each. */
export const RefusedByAddress: StoryObj = {
  ...screen(STORE, {
    ...refusing(),
    play: async () => {
      const dialog = await connectByAddress();
      await userEvent.type(
        dialog.getByLabelText("MCP server address"),
        "https://mcp.warehouse-operations-and-logistics.eu-central.example.com/v2/organizations/mcp",
      );
      await userEvent.click(dialog.getByRole("button", { name: "Connect" }));
      await dialog.findByText(/^Create an app at mcp.warehouse/, {}, { timeout: 5000 });
    },
  }),
  tags: ["long-text"],
};
