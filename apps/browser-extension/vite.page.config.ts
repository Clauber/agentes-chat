import { resolve } from "node:path";
import { defineConfig } from "vite";

// executeScript loads a classic script in the isolated world. Its helpers stay inside one closure. `page` works in the
// tabs an agent may use, `bridge` on the app's pages that connect a browser, `tools` on the page in front of the person
// while the panel is open.
const NAMES = { page: "agentesPage", bridge: "agentesAppPage", tools: "agentesFrontPage" };
const page = (process.env.PAGE ?? "page") as keyof typeof NAMES;
export default defineConfig({
  build: {
    target: "chrome116",
    emptyOutDir: false,
    rolldownOptions: {
      onwarn(warning, warn) {
        if (warning.code !== "MODULE_LEVEL_DIRECTIVE" || !warning.message.includes("use client")) warn(warning);
      },
    },
    copyPublicDir: false,
    lib: {
      entry: resolve(`src/${page}.ts`),
      name: NAMES[page],
      formats: ["iife"],
      fileName: () => `${page}.js`,
    },
  },
});
