import { expect, test } from "bun:test";
import { toYmd } from "@agenteschat/client/lib/format";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { controls, on, phone, press, show, words } from "../render";

const { MenuHost } = await import("../../src/features/menu/MenuHost");
const { useMenu } = await import("../../src/features/menu/control");
const { BarContext, createBarControl } = await import("../../src/features/tabs/control");
const { ListContext } = await import("../../src/ui/area");
const { columns } = await import("../../src/features/columns/store");

test("a notice that opens another place, or a link to the search, comes whole over the open menu", async () => {
  // Any of the four places opens it from its own title.
  for (const from of ["chats", "agents"] as const)
    for (const comes of ["place", "search"] as const) {
      const bar = createBarControl();
      bar.arrive(from);
      function Title() {
        const menu = useMenu();
        return <button type="button" aria-label={`${from} ${comes}`} onClick={menu?.open} />;
      }
      await show(
        <BarContext.Provider value={bar}>
          <MenuHost>
            <Title />
          </MenuHost>
        </BarContext.Provider>,
      );
      await press(`${from} ${comes}`);
      expect(controls()).toContain("Close menu");
      await act(async () => (comes === "place" ? bar.arrive("activity") : bar.land()));
      expect(controls()).not.toContain("Close menu");
    }
});

test("the menu shows every place with what it has to say, and a place picked closes it behind", async () => {
  const bar = createBarControl();
  bar.arrive("chats");
  function Title() {
    const menu = useMenu();
    return <button type="button" aria-label="Open the menu" onClick={menu?.open} />;
  }
  const today = toYmd(new Date());
  await show(
    <BarContext.Provider value={bar}>
      <MenuHost>
        <Title />
      </MenuHost>
    </BarContext.Provider>,
    {
      server: (api) => {
        const mine = [{ type: "person", id: "u-walter" }];
        const issues = [
          { status: "todo", dueDate: today, assignees: mine },
          { status: "todo", dueDate: null, assignees: mine },
        ];
        Object.assign(api.issues, { list: async () => issues });
      },
    },
  );
  await press("Open the menu");
  expect(await on().findByText("1 for today")).toBeTruthy();
  const places = ["Tasks", "Threads", "Calendar", "Dashboards", "Wiki", "Memory", "Skills", "App store", "People"];
  const said = words();
  const order = places.map((place) => said.indexOf(place));
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  await press("Wiki");
  expect(phone.opened.at(-1)).toBe("/wiki");
  expect(controls()).not.toContain("Close menu");
});

test("help is picked at the finger, over the open menu", async () => {
  const bar = createBarControl();
  bar.arrive("chats");
  function Title() {
    const menu = useMenu();
    return <button type="button" aria-label="Open the menu" onClick={menu?.open} />;
  }
  await show(
    <BarContext.Provider value={bar}>
      <MenuHost>
        <Title />
      </MenuHost>
    </BarContext.Provider>,
  );
  await press("Open the menu");
  await press("Help");
  await press("Help center");
  expect(phone.links.at(-1)).toContain("docs");
  // Nothing was left: the menu is where it was.
  expect(controls()).toContain("Close menu");
});

test("open in a large window's column, it closes as a finger lands on the page beside", async () => {
  const bar = createBarControl();
  bar.arrive("chats");
  function Title() {
    const menu = useMenu();
    return <button type="button" aria-label="Open the menu" onClick={menu?.open} />;
  }
  await show(
    <BarContext.Provider value={bar}>
      <ListContext.Provider value={true}>
        <MenuHost>
          <Title />
        </MenuHost>
      </ListContext.Provider>
    </BarContext.Provider>,
  );
  await press("Open the menu");
  await act(async () => columns.touched("list"));
  expect(controls()).toContain("Close menu");
  await act(async () => columns.touched("page"));
  expect(controls()).not.toContain("Close menu");
});
