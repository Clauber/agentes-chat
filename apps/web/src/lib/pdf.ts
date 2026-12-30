/*
 * pdf.js, loaded only when a PDF is drawn (the viewer's pages, a chat tile's first page), never in the app's first load.
 */

export type PdfLib = typeof import("pdfjs-dist");

/** Set by the build (vite.config.ts): the versioned folder of what pdf.js decodes some pictures with. */
declare const __PDF_DIR__: string;
/** Goes with every `getDocument`: a page scanned as JPEG 2000 or JBIG2 draws blank without it. */
export const PDF_FILES = { wasmUrl: `${typeof __PDF_DIR__ === "string" ? __PDF_DIR__ : "/assets/pdf"}/` };

let loading: Promise<PdfLib> | null = null;

/** pdf.js and its worker, once. Swappable: tests draw no PDF. */
export const pdfJs = {
  load(): Promise<PdfLib> {
    loading ??= Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]).then(
      ([lib, worker]) => {
        lib.GlobalWorkerOptions.workerSrc = (worker as { default: string }).default;
        return lib;
      },
    );
    // A chunk that failed to load (offline) is asked for again next time.
    loading.catch(() => {
      loading = null;
    });
    return loading;
  },
};
