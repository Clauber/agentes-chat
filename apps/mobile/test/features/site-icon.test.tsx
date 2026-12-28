import { expect, test } from "bun:test";
import { show } from "../render";

const { SiteIcon } = await import("../../src/features/shared/SiteIcon");
const { ConnectorIcon } = await import("../../src/features/connectors/ConnectorIcon");
const { MessageText } = await import("../../src/features/chat/MessageText");

/** The surface each picture on screen was asked for. */
const surfaces = () =>
  [...document.querySelectorAll("[data-picture]")].map((el) =>
    new URL(JSON.parse(el.getAttribute("data-picture") ?? "{}").source.uri).searchParams.get("on"),
  );

test("a site's icon and a server's own are the ones for the theme, or for the solid bubble under them", async () => {
  const image =
    "/api/app/connector-icons/0f8fad5b-d9cb-469f-a165-70867728950e/7c9e6679-7425-40de-944b-e07fc1f90ae7/0123456789abcdef.png";
  await show(
    <>
      <SiteIcon host="example.net" />
      <ConnectorIcon def={null} label="Tickets" image={image} />
      <MessageText body="https://example.net/a and [the rules](https://example.net/rules)" ink="#ffffff" />
      <MessageText body="https://example.net/a" ink="#151514" />
    </>,
  );
  expect(surfaces()).toEqual(["light", "light", "dark", "dark", "light"]);
});
