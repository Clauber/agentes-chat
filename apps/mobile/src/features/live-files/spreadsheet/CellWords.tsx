import { SheetTitle, Text } from "@/ui";

/** All that a cell says, on a tray, for who only reads it: the glass has room for one line of it. */
export function CellWords({ name, shown, input }: { name: string; shown: string; input: string }) {
  return (
    <>
      <SheetTitle title={name} />
      <Text selectable>{shown}</Text>
      {input.startsWith("=") ? (
        <Text selectable variant="footnote" tone="muted">
          {input}
        </Text>
      ) : null}
    </>
  );
}
