import { expect, test } from "bun:test";
import { act } from "../../../packages/ui/node_modules/@testing-library/react";
import { on, press, show } from "./render";

const { useHeaderActionOptions } = await import("../src/ui/headerActions");
const { Stack } = await import("expo-router");

/** A form's bar: "Create" stays off until there is something to create. */
function Form({ ready, onCreate }: { ready: boolean; onCreate: () => void }) {
  const options = useHeaderActionOptions({
    right: [{ icon: "check", sf: "checkmark", label: "Create", text: true, disabled: !ready, onPress: onCreate }],
  });
  return <Stack.Screen options={options} />;
}

test("a word of the bar that can't be pressed yet does nothing, though the system isn't told", async () => {
  let created = 0;
  const create = () => {
    created += 1;
  };
  await show(<Form ready={false} onCreate={create} />);
  const word = on().getByRole("button", { name: "Create" });
  expect(word.getAttribute("aria-disabled")).toBe("true");
  await act(async () => word.click());
  expect(created).toBe(0);
  await show(<Form ready onCreate={create} />);
  await press("Create");
  expect(created).toBe(1);
});

/** A page's own menu: things to do, some in groups. None of them is a choice in effect. */
function Page({ onAct, section }: { onAct: () => void; section?: string }) {
  const act = { onPress: onAct, section };
  const options = useHeaderActionOptions({
    right: [
      {
        icon: "more",
        sf: "ellipsis",
        label: "More",
        onPress: () => {},
        menu: [
          { icon: "undo", sf: "arrow.uturn.backward", label: "Undo", ...act },
          { icon: "download", sf: "arrow.down.circle", label: "Download", ...act },
        ],
      },
    ],
  });
  return <Stack.Screen options={options} />;
}

test("what was done last from a bar's menu isn't ticked the next time it opens", async () => {
  for (const section of [undefined, "file"]) {
    let done = 0;
    await show(<Page onAct={() => done++} {...(section ? { section } : {})} />);
    await press("More");
    await press("Undo");
    expect(done).toBe(1);
    await press("More");
    expect(on().getAllByRole("menuitem")).toHaveLength(2);
    expect(on().queryByRole("menuitemradio")).toBeNull();
  }
});
