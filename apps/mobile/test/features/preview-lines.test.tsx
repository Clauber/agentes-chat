import { beforeEach, expect, mock, test } from "bun:test";
import type { ApiClient, Artifact, ArtifactContent } from "@agenteschat/client";
import type { ComponentType } from "react";
import type { TextProps } from "react-native";
import { styleOf } from "../native";
import { on, settle, show } from "../render";

const lines: TextProps[] = [];
const native = await import("react-native");
const Text = native.Text as unknown as ComponentType<TextProps>;
mock.module("react-native", () => ({
  ...native,
  Text: (props: TextProps) => {
    if (props.numberOfLines === 1) lines.push(props);
    return <Text {...props} />;
  },
}));
beforeEach(() => void lines.splice(0));
const { FileCard } = await import("../../src/features/drive/FileCard");
const { FileThumb } = await import("../../src/features/files/FileThumb");

const LONG = "if (!cart.items.length) return";
/** The Drive's card of a file of mine with this in it, and its picture before a name. */
const card = (content: ArtifactContent) => {
  const author = { type: "person", id: "u-walter" } as const;
  const when = "2026-01-05T12:00:00.000Z";
  const file: Artifact = {
    id: "file",
    kind: content.kind,
    title: "File",
    version: 1,
    channelId: null,
    threadId: null,
    createdBy: author,
    updatedBy: author,
    createdAt: when,
    updatedAt: when,
    canEdit: true,
    untrusted: false,
    audience: { kind: "workspace" },
  };
  return {
    ui: <FileCard artifact={file} width={190} doors={{ open: () => {}, hold: () => {} }} />,
    small: (size: number) => <FileThumb artifact={file} size={size} radius={8} />,
    server: (api: ApiClient) => {
      api.artifacts.get = async () => ({ ...file, shownVersion: 1, content });
    },
  };
};
const sheet = { sheet: "A", sheets: 1, rows: [[LONG]], widths: [100], bold: [[false]] };

test.each([
  ["a table's card", card({ kind: "table", columns: ["Line"], rows: [[LONG]] })],
  ["a change's card", card({ kind: "diff", files: [{ path: "cart.ts", patch: `@@ -0,0 +1 @@\n+${LONG}` }] })],
  ["a spreadsheet's card", card({ kind: "spreadsheet", preview: sheet } as never)],
])(
  "%s cuts a long line at its box's edge, never at a whole word or with an ellipsis",
  async (_what, { ui, ...how }) => {
    await show(ui, how);
    await settle();
    const drawn = lines
      .filter((p) => [p.children].flat().join("").includes(LONG))
      .map((p) => ({ width: native.StyleSheet.flatten(p.style)?.width, mode: p.ellipsizeMode }));
    // Far wider than any box here: one line with an `ellipsizeMode` dropped the words that didn't fit on Android.
    expect(drawn).toContainEqual({ width: 4000, mode: undefined });
  },
);

test("from too far off to read, a page says how long its lines are and shows no letters", async () => {
  const { small, server } = card({ kind: "document", markdown: "# Fair\n\nBring the ribbons" } as never);
  const drawn = async (size: number) => {
    await show(small(size), { server });
    await settle();
    const { color, backgroundColor } = styleOf(on().getByText("Bring the ribbons"));
    return { color, backgroundColor };
  };
  const far = await drawn(26);
  expect(far.color).toBe(far.backgroundColor);
  // As the Drive's list draws it.
  const near = await drawn(50);
  expect(near.color).not.toBe(near.backgroundColor);
});
