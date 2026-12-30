import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import babel from "@rolldown/plugin-babel";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig, normalizePath, type Plugin } from "vite";
import { compileCache } from "./vite-compile-cache.ts";
import { preloadLocale } from "./vite-locale-preload.ts";
import { workspaceChunks } from "./vite-workspace-chunks.ts";
import { preloadWorkspaceFiles } from "./vite-workspace-preload.ts";

const page = (file: string) => normalizePath(fileURLToPath(new URL(file, import.meta.url)));
const standalone = {
  publicDrive: page("./public-drive.html"),
  screen: page("./screen.html"),
  terminal: page("./terminal.html"),
  wikiMap: page("./wiki-map.html"),
};

/**
 * The camera background's segmentation runtime (src/calls/backgrounds.ts): its loader and WebAssembly under fixed
 * names in one folder, as the runtime asks for them, served by this server instead of a third party's CDN. Only the
 * SIMD build: a browser without WebAssembly SIMD gets no backgrounds.
 */
const segmenter = packageFiles(dirname(createRequire(import.meta.url).resolve("#segmenter-runtime")), "segmenter", [
  "vision_wasm_internal.js",
  "vision_wasm_internal.wasm",
]);
/**
 * What pdf.js decodes a scan's pictures and a file's own colours with (src/lib/pdf.ts), asked for by name when a PDF
 * needs it. Without them a page scanned as JPEG 2000 or JBIG2 draws blank.
 */
const pdf = packageFiles(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "pdf", [
  "jbig2.wasm",
  "jbig2_nowasm_fallback.js",
  "openjpeg.wasm",
  "openjpeg_nowasm_fallback.js",
  "qcms_bg.wasm",
  "LICENSE_JBIG2",
  "LICENSE_OPENJPEG",
  "LICENSE_PDFJS_JBIG2",
  "LICENSE_PDFJS_OPENJPEG",
  "LICENSE_PDFJS_QCMS",
  "LICENSE_QCMS",
]);

/**
 * A package's `wasm` files under the names it asks for them by, in a folder of their own. Versioned: everything under
 * /assets is cached for good.
 */
function packageFiles(from: string, name: string, files: string[]) {
  const dir = `assets/${name}-${JSON.parse(readFileSync(join(from, "package.json"), "utf8")).version}`;
  const read = (file: string) => readFileSync(join(from, "wasm", file));
  const plugin: Plugin = {
    name: `agentes-${name}`,
    configureServer(server) {
      server.middlewares.use(`/${dir}/`, (req, res, next) => {
        const file = req.url?.split("?")[0]?.replace(/^\//, "") ?? "";
        if (!files.includes(file)) return next();
        res.setHeader("content-type", file.endsWith(".wasm") ? "application/wasm" : "text/javascript");
        res.end(read(file));
      });
    },
    generateBundle() {
      for (const file of files) this.emitFile({ type: "asset", fileName: `${dir}/${file}`, source: read(file) });
    },
  };
  return { dir, plugin };
}

// React Compiler: components and hooks are memoized at build time (what doesn't follow the rules of
// React is left as written; `"use no memo"` opts a file out).
const compiler = babel({ presets: [reactCompilerPreset()] });
/** A folder of compiled files from an earlier build. CI's checks alone set it, never a build that ships. */
const compiled = process.env.REACT_COMPILER_CACHE;

// In development the web app runs on Vite (port 5173) and proxies /api,
// including the WebSocket at /api/ws, to the server (port 3000). In
// production the server serves the built files itself (WEB_DIR), so one
// process serves the API, the WebSocket and the app.
export default defineConfig({
  // The locale loader reads each JSON dictionary through its default export. Skip an extra export per section.
  json: { namedExports: false },
  plugins: [
    tanstackRouter({ target: "react", autoCodeSplitting: true }),
    react(),
    compiled ? compileCache(compiler, compiled) : compiler,
    preloadLocale(),
    preloadWorkspaceFiles(),
    segmenter.plugin,
    pdf.plugin,
    // When this build was made, on its pages: a later build's `agentes-oldest-good` (index.html) is compared with it.
    {
      name: "agentes-build",
      transformIndexHtml: () => [
        { tag: "meta", attrs: { name: "agentes-build", content: new Date().toISOString() }, injectTo: "head" },
      ],
    },
  ],
  define: { __SEGMENTER_DIR__: JSON.stringify(`/${segmenter.dir}`), __PDF_DIR__: JSON.stringify(`/${pdf.dir}`) },
  // One copy of Yjs: it checks its own types with instanceof (live files, ADR 0196).
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    dedupe: ["yjs", "lib0", "y-protocols", "prosemirror-model", "prosemirror-state", "prosemirror-view"],
  },
  server: {
    port: 5173,
    proxy: { "/s/": "http://localhost:3000", "/api": { target: "http://localhost:3000", ws: true } },
  },
  // `screen.html`: the agent's screen for the phone app (ADR 0098), a small page of its own, not the web app.
  // `terminal.html`: a code session's terminal for the phone app (ADR 0215), the same way.
  // `wiki-map.html`: the wiki's map views for the phone app, drawn from the scene the app sends it.
  build: {
    outDir: "dist",
    sourcemap: true,
    // Keep small font subsets out of the initial CSS so unicode-range can defer them until their glyphs are used.
    assetsInlineLimit: (file) => (file.endsWith(".woff2") ? false : undefined),
    rollupOptions: {
      input: { main: page("./index.html"), ...standalone },
      output: {
        codeSplitting: {
          // Route declarations share their preload lists and no longer each cost a request on cold starts.
          groups: workspaceChunks(Object.values(standalone)),
        },
      },
    },
  },
});
