/**
 * Draws the crew of agents into apps/web/public/unavailable.html (packages/ui/src/agent/crew.ts, from the engines that
 * draw them in the app), then copies the page into docker-compose.yml's `unavailable-page` config, which the https
 * profile's Caddy serves while the app is down: self-hosters download the compose file alone. Run after every
 * change to the page or to what draws the crew (`bun run sync:unavailable`): tests fail while they differ.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { serverAwayCrew } from "../packages/ui/src/agent/crew";

const root = new URL("..", import.meta.url);
const source = new URL("apps/web/public/unavailable.html", root);
const drawn = /<svg class="crew"[\s\S]*?<\/svg>/;
const undrawn = readFileSync(source, "utf8");
if (!drawn.test(undrawn)) throw new Error("apps/web/public/unavailable.html has no crew");
const page = undrawn.replace(drawn, serverAwayCrew);
writeFileSync(source, page);
if (page.includes("$"))
  throw new Error("apps/web/public/unavailable.html has a $: Compose would read it as a variable");

const file = new URL("docker-compose.yml", root);
const compose = readFileSync(file, "utf8");
// The block scalar: its lines indented under `content: |`, and the blank lines inside it.
const block = /(\n {2}unavailable-page:\n {4}content: \|\n)((?: {6}.*\n|\n(?= {6}))*)/;
if (!block.test(compose)) throw new Error("docker-compose.yml has no unavailable-page config");
const indented = page
  .replace(/\n$/, "")
  .split("\n")
  .map((line) => (line ? `      ${line}\n` : "\n"))
  .join("");
writeFileSync(
  file,
  compose.replace(block, (_, head: string) => head + indented),
);
