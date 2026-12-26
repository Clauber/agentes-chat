import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { ADA_ID, ATLAS_ID, ENG_ID, ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Shell/Command menu",
  parameters: {
    covers: {
      route: "/org/$orgId",
      files: ["components/CommandMenu.tsx", "components/search/HeaderSearch.tsx"],
    },
  },
} satisfies Meta;
export default meta;

const path = `/org/${ORG_ID}/c/${ENG_ID}`;
const page = () => within(document.body);

const openPalette = async () => {
  window.dispatchEvent(new Event("agentes:palette"));
  return page().findByRole("combobox", { name: "Search" }, { timeout: 5000 });
};

/** Opened with nothing typed: recent places and actions. */
export const Open: StoryObj = screen(path, {
  play: async () => {
    await expect(await openPalette()).toBeVisible();
  },
});

/** A query that narrows the list to an agent and the ways to ask her. */
export const Results: StoryObj = {
  ...screen(path, {
    play: async () => {
      await userEvent.type(await openPalette(), "ada");
      const [ada] = await page().findAllByRole("option", { name: /Ada/ }, { timeout: 5000 });
      await expect(ada).toBeVisible();
    },
  }),
  tags: ["narrow"],
};

/** A department typed: its agents, each row saying it. */
export const Department: StoryObj = screen(path, {
  state: (state) => {
    state.agentGroups = [{ id: "g-engineering", name: "Engineering", agentIds: [ADA_ID, ATLAS_ID] }];
    return state;
  },
  play: async () => {
    await userEvent.type(await openPalette(), "engineering");
    const [ada] = await page().findAllByRole("option", { name: /^Ada/ }, { timeout: 5000 });
    await expect(ada).toHaveTextContent("Engineering");
  },
});

/** A query nothing answers to: the list offers to ask an agent. */
export const NoResults: StoryObj = screen(path, {
  play: async () => {
    const field = await openPalette();
    await userEvent.click(page().getByRole("button", { name: "Commands" }));
    await userEvent.type(field, "zzqx unmatched words");
    // A slow machine may stop between the last letter and the list for longer than the other waits.
    await waitFor(
      () => {
        const said = page()
          .queryAllByRole("option")
          .map((o) => o.textContent);
        if (said.some((line) => line?.includes("zzqx unmatched words"))) return;
        const now = page().queryByRole<HTMLInputElement>("combobox");
        throw new Error(
          `the field says "${now?.value}", ${now === field ? "the same" : "another"} field, focus on ${document.activeElement?.tagName}; the list says ${said.join(" | ")}`,
        );
      },
      { timeout: 15_000 },
    );
  },
});
NoResults.name = "No results";

const openHeaderSearch = async () => {
  const [search] = await page().findAllByRole("button", { name: "Search in this conversation" }, { timeout: 5000 });
  await userEvent.click(search as HTMLElement);
  return page().findByRole("combobox", { name: "Search" }, { timeout: 5000 });
};

/** The header's search field, focused and empty. */
export const HeaderSearchIdle: StoryObj = screen(path, {
  play: async () => {
    await expect(await openHeaderSearch()).toBeVisible();
  },
});
HeaderSearchIdle.name = "Header search idle";

/** The header's search with a query typed and the results panel open. A phone sorts them from a menu, opened here. */
export const HeaderSearchResults: StoryObj = {
  ...screen(path, {
    play: async () => {
      await userEvent.type(await openHeaderSearch(), "login{Enter}");
      const [sort] = await page().findAllByLabelText("Sort", {}, { timeout: 5000 });
      await expect(sort).toBeVisible();
      await userEvent.click(sort as HTMLElement);
      await expect(await page().findByRole("listbox", {}, { timeout: 5000 })).toBeVisible();
    },
  }),
  tags: ["narrow"],
};
HeaderSearchResults.name = "Header search results";

export const Commands: StoryObj = screen(path, {
  play: async () => {
    const field = await openPalette();
    await userEvent.click(page().getByRole("button", { name: "Commands" }));
    await userEvent.type(field, "dark");
    await expect(await page().findByRole("option", { name: /Dark/ })).toBeVisible();
  },
});

export const PreviewError: StoryObj = screen(path, {
  prepare: (api) => {
    api.search.query = async () => {
      throw new Error("offline");
    };
  },
  play: async () => {
    await userEvent.type(await openPalette(), "Ada");
    await expect(await page().findByRole("option", { name: /^Ada/ })).toBeVisible();
    await expect(await page().findByRole("button", { name: "Try again" })).toBeVisible();
  },
});

export const NoSearchMatches: StoryObj = screen(path, {
  play: async () => {
    await userEvent.type(await openPalette(), "zzqx unmatched words");
    await expect(await page().findByText(/Nothing found/)).toBeVisible();
  },
});

export const MessageSuggestions: StoryObj = screen(path, {
  play: async () => {
    await userEvent.type(await openPalette(), "login");
    await expect(await page().findByRole("option", { name: /401/ })).toBeVisible();
  },
});
