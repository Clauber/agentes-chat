import type { Meta, StoryObj } from "@storybook/react-vite";
import { Diff, diffLines, diffProse, diffWords } from "../src/components/Diff";

const before = ["Answer in English.", "Be short.", "Ask Walter before spending money.", "Sign as Ada."];
const after = [
  "Answer in English.",
  "Be short and kind.",
  "Ask Walter before spending money.",
  "Sign as Ada.",
  "Never reply after 8 pm.",
];

const meta = {
  title: "Kit/Content/Diff",
  component: Diff,
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 520 }}>
        <Story />
      </div>
    ),
  ],
  args: {
    lines: diffLines(before, after),
    addedLabel: "Added",
    removedLabel: "Removed",
    "aria-label": "Changes to Ada's instructions",
  },
} satisfies Meta<typeof Diff>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Lines: Story = {};
export const Code: Story = {
  args: {
    code: true,
    lines: diffLines(
      ["const limit = 40;", "  if (spent > limit) stop();", "export { limit };"],
      ["const limit = 60;", "  if (spent >= limit) stop();", "export { limit };"],
    ),
  },
};
export const NoChange: Story = { name: "No change", args: { lines: diffLines(before, before) } };
export const OnlyAdded: Story = { name: "Only added", args: { lines: diffLines([], after) } };
export const OnlyRemoved: Story = { name: "Only removed", args: { lines: diffLines(before, []) } };
const longRun = Array.from({ length: 14 }, (_, i) => `Rule ${i + 1}: Lodi checks with João first.`);
export const Prose: Story = {
  args: {
    lines: diffLines([...longRun, "Sign as Ada."], [...longRun, "Sign as Ada and Atlas."]),
    prose: { render: (text) => <p style={{ margin: 0 }}>{text}</p>, folded: (n) => `${n} unchanged lines` },
  },
};
/** No fold and no box: the whole text as it reads, its changes marked where they are. */
export const Whole: Story = {
  args: {
    lines: diffProse(
      "1. Pull the week's sales.\n2. Compare with last week.\n3. Post in #sales.",
      "1. Pull the week's sales.\n2. Take out the returns.\n3. Compare with last week.\n4. Post in #sales by 9 AM.",
    ),
    prose: { render: (text) => <p style={{ margin: 0, whiteSpace: "pre-line" }}>{text}</p> },
  },
};
export const Words: Story = {
  args: {
    words: true,
    lines: diffWords(
      "The release is on Wednesday, Ana tells the customers.",
      "The release moved to Thursday at 10 AM, Ana tells the customers before noon.",
    ),
  },
};
export const LongLine: Story = {
  name: "Long line",
  args: {
    code: true,
    lines: diffLines(
      ["const url = 'https://example.com/a'"],
      [`const url = 'https://example.com/${"averylongunbrokenpathsegment".repeat(6)}'`],
    ),
  },
};
