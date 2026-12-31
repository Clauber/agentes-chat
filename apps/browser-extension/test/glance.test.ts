import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { MARKED, OWN_PAGE, SECRET } from "../src/dom";
import { glance } from "../src/usePage";

const { getSelection } = globalThis;
afterEach(() => {
  globalThis.getSelection = getSelection;
});
/**
 * A field's words selected, as Chromium answers for them (measured in it): the words, and a selection of no length where
 * the field stands. It answers the same with the field in focus and once the person has gone on to a button.
 */
function selectIn(field: HTMLInputElement) {
  const anchorNode = field.parentElement as HTMLElement;
  const anchorOffset = [...anchorNode.childNodes].indexOf(field);
  const selection = { isCollapsed: true, anchorNode, anchorOffset, containsNode: () => false };
  globalThis.getSelection = () => ({ ...selection, toString: () => field.value }) as unknown as Selection;
}

test("words selected in a field that is private don't go, wherever the person went from it", () => {
  document.body.innerHTML = `<p>Invite people</p><input id="link" data-private value="https://x.example/invite/KEY">
    <div data-private><textarea id="env">A_KEY=1</textarea></div>
    <input id="code" autocomplete="one-time-code" value="482107"><input id="note" value="Call Rui"><button>Copy</button>`;
  const selected = (id: string) => {
    selectIn(document.getElementById(id) as HTMLInputElement);
    return glance(OWN_PAGE, MARKED, SECRET).selection;
  };
  expect(["link", "env", "code", "note"].map(selected)).toEqual(["", "", "", "Call Rui"]);
});
