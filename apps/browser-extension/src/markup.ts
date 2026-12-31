import { PAGE_LIMITS } from "@agenteschat/adapters/browser-device";
import { cut } from "./cut";
import { OWN_PAGE, SECRET } from "./dom";

/**
 * An address in a page of the app's own may be a key itself, as an invitation's, a pairing's or another app's sign-in's
 * is (ADR 0341 §5). A workspace's page keeps its own there, another site's goes without its query, and no other is told.
 */
function plainAddress(value: string): string | undefined {
  if (!URL.canParse(value, location.href)) return;
  const { protocol, origin, pathname } = new URL(value, location.href);
  if (origin === location.origin) return pathname.startsWith("/org/") ? value : undefined;
  return /^https?:$/.test(protocol) ? origin + pathname : undefined;
}
const ADDRESSES = ["href", "src", "action", "formaction"];

/** The markup of one element, without scripts, drawings, what was typed, or anything private. */
export function markup(el: HTMLElement) {
  const copy = el.cloneNode(true) as HTMLElement;
  const own = document.querySelector(OWN_PAGE);
  for (const node of copy.querySelectorAll(`script,style,noscript,template,iframe,${SECRET}`)) node.remove();
  for (const node of copy.querySelectorAll("svg")) node.replaceChildren();
  for (const node of [copy, ...copy.querySelectorAll("*")])
    for (const { name, value } of [...node.attributes]) {
      const told = own && ADDRESSES.includes(name) ? plainAddress(value) : value;
      if (
        told === undefined ||
        name === "value" ||
        name.startsWith("on") ||
        value.length > 300 ||
        /^data:/i.test(value)
      )
        node.removeAttribute(name);
      else if (told !== value) node.setAttribute(name, told);
    }
  for (const node of copy.querySelectorAll("textarea")) node.textContent = "";
  const path: string[] = [];
  for (let at: Element | null = el; at && at !== document.body && path.length < 6; at = at.parentElement)
    path.unshift(
      at.localName +
        (at.id
          ? `#${at.id}`
          : [...at.classList]
              .slice(0, 2)
              .map((c) => `.${c}`)
              .join("")),
    );
  return cut(`<!-- ${path.join(" > ")} -->\n${copy.outerHTML.replace(/\n\s*\n+/g, "\n")}`, PAGE_LIMITS.html);
}
