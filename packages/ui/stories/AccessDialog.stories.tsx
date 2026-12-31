import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { AccessDialog, type AccessLevel, type AccessSubject } from "../src/components/AccessDialog";
import { Avatar } from "../src/components/Avatar";
import { Button } from "../src/components/Button";
import { Segmented } from "../src/components/Segmented";
import { Icon } from "../src/icons/Icon";

const levels: AccessLevel[] = [
  { value: "view", label: "Can view" },
  { value: "edit", label: "Can edit" },
];

const person = (id: string, name: string, detail: string): AccessSubject => ({
  id,
  name,
  detail,
  group: "People",
  lead: <Avatar name={name} size="sm" />,
});
const agent = (id: string, name: string, detail: string): AccessSubject => ({
  id,
  name,
  detail,
  group: "Agents",
  lead: <Avatar kind="agent" name={name} size="sm" />,
});

const walter = person("walter", "Walter", "walter@example.com");
const joao = person("joao", "João", "joao@example.com");
const ada = agent("ada", "Ada", "Support agent");
const atlas = agent("atlas", "Atlas", "Reports agent");
const lodi = agent("lodi", "Lodi", "Coordinator");
const subjects = [walter, joao, ada, atlas, lodi];

const listed: Record<string, string> = { walter: "edit", ada: "view" };

const meta = {
  title: "Kit/Overlays/AccessDialog",
  component: AccessDialog,
  parameters: { layout: "fullscreen" },
  args: {
    title: "Access to Acme finances",
    base: [
      {
        id: "everyone",
        name: "Everyone in Acme",
        detail: "12 people",
        lead: <Avatar name="Acme" size="sm" />,
        level: "view",
        levels: [{ value: "none", label: "No access" }, ...levels],
        onChange: fn(),
      },
    ],
    subjects,
    levelOf: (s) => listed[s.id],
    levelsFor: () => levels,
    onLevelChange: fn(),
    labels: {
      add: "Add a person or agent",
      addList: "Who can be added",
      addSearch: "Search people and agents",
      removeOf: (name) => `Remove ${name}`,
      levelOf: (name) => `What ${name} can do`,
      close: "Close",
      cancel: "Cancel",
      save: "Save",
    },
    onSave: fn(),
    onClose: fn(),
  },
} satisfies Meta<typeof AccessDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithNote: Story = {
  name: "With a note and a footer link",
  args: {
    note: "Inside Finance, so only people of that team can be added.",
    footerStart: "Set for the whole folder",
  },
};
export const Saving: Story = { args: { saving: true } };
export const ReadOnly: Story = { name: "Read only", args: { readOnly: true } };
export const Empty: Story = { args: { levelOf: () => undefined } };
export const EveryoneAdded: Story = {
  name: "Nobody left to add",
  args: { levelOf: (s) => (s.id === "walter" ? "edit" : "view") },
};
export const Adding: Story = {
  args: { levelOf: () => undefined },
  play: async ({ args }) => {
    await userEvent.click(within(document.body).getByRole("combobox", { name: args.labels.add }));
    await expect((await within(document.body).findAllByRole("option")).length).toBeGreaterThan(0);
  },
};
/** One row's only level in words, over selects as wide as the longest level of any row. */
export const OneLevel: Story = {
  name: "A row with one level",
  args: {
    base: [
      {
        ...walter,
        name: "Walter (you)",
        detail: undefined,
        level: "owner",
        levels: [{ value: "owner", label: "Responsible" }],
        onChange: fn(),
      },
      {
        id: "everyone",
        name: "Everyone",
        lead: <Avatar name="Acme" size="sm" />,
        level: "edit",
        levels: [...levels, { value: "suggest", label: "Can edit with approval" }],
        onChange: fn(),
      },
    ],
    subjects: [joao, ada],
    levelOf: (s) => (s.id === "joao" ? "edit" : undefined),
  },
};
export const LongNames: Story = {
  name: "Long names",
  args: {
    title: "Access to the quarterly financial statements of the Acme subsidiaries in every region and country",
    base: [
      {
        id: "everyone",
        name: "Everyone in the Acme workspace, including guests, contractors and partner companies",
        detail: "1,284 people and a very long role description that does not fit in one line",
        lead: <Avatar name="Acme" size="sm" />,
        level: "view",
        levels: [{ value: "none", label: "No access" }, ...levels],
        onChange: fn(),
      },
    ],
    subjects: [
      person(
        "long",
        "Walter-Alexander Montgomery de Albuquerque Figueiredo Neto",
        "averyveryveryverylongemailaddressthatcannotbreak@example.com",
      ),
      joao,
    ],
    levelOf: (s) => (s.id === "long" ? "edit" : undefined),
  },
};

const where = (value: "above" | "own") => (
  <Segmented
    block
    label="Where the access comes from"
    value={value}
    onValueChange={fn()}
    options={[
      { value: "above", label: "Same as Finance" },
      { value: "own", label: "Set on this page" },
    ]}
  />
);
const everyone = (level: string, closed?: string) =>
  [
    { id: "people", name: "Everyone", detail: "12 in the workspace", icon: "audienceEveryone" as const },
    { id: "agents", name: "All agents", detail: "5 in the workspace", icon: "agent" as const },
  ].map(({ icon, ...row }) => ({
    ...row,
    lead: <Icon name={icon} size={16} />,
    level,
    levels: [{ value: "none", label: "No access" }, ...levels.map((l) => ({ ...l, closed }))],
    onChange: fn(),
  }));
const sections = {
  title: "Who has access",
  always: [
    {
      id: "administrators",
      name: "Administrators",
      detail: "Walter and Rita",
      lead: <Icon name="crown" size={16} />,
      level: "Can edit",
      hint: { name: "About Administrators", text: "Whoever administers the workspace edits everything." },
    },
  ],
};
export const Sections: Story = {
  name: "In sections, with levels a folder closes",
  args: {
    title: "Access to Refunds",
    source: where("own"),
    sections,
    base: everyone("none", "Finance is limited to less than this"),
    footerStart: "5 of 12 people and 1 of 5 agents open it",
  },
};
export const SectionsDecided: Story = {
  name: "In sections, decided somewhere else",
  args: {
    title: "Access to Refunds",
    source: where("above"),
    sections,
    base: everyone("none"),
    readOnly: "list",
    footerStart: "5 of 12 people and 1 of 5 agents open it",
    actions: <Button>Change it in Finance</Button>,
  },
};
export const SectionsAlone: Story = {
  name: "In sections, open to everyone",
  args: {
    title: "Access to Refunds",
    source: where("own"),
    sections: { ...sections, alone: true },
    base: everyone("edit"),
    footerStart: "The whole workspace opens and edits it",
  },
};
export const SectionsLongNames: Story = {
  ...LongNames,
  name: "In sections, long names",
  args: { ...LongNames.args, sections, source: where("own"), base: everyone("none") },
};
