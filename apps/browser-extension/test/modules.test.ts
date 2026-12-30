import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";

test("on a disk that ignores case, as a Mac's and Windows' do by default, no module here hides another", () => {
  // Vite tries `.ts` before `.tsx`: there, `./Chat` finds a `chat.ts` first.
  const modules = readdirSync(resolve(import.meta.dir, "../src")).filter((file) => /\.tsx?$/.test(file));
  const names = modules.map((file) => file.replace(/\.tsx?$/, "").toLowerCase());
  expect(modules.filter((_, i) => names.indexOf(names[i] ?? "") !== i)).toEqual([]);
});
