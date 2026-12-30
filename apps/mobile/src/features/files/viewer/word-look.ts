import { PAGE_X } from "@/ui/page";
import type { AppColors } from "@/ui/palette";
import { SPACE } from "@/ui/rhythm";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { PAGE_TEXT, PAGE_TEXT_RHYTHM } from "../../chat/logic";

/** A heading's letters and line, from the one that names the document, as large as a page's title, down. */
const HEADINGS = [
  ["h1", 28, 34],
  ["h2", 22, 28],
  ["h3", 20, 26],
  ["h4,h5,h6", 17, 24],
] as const;

/**
 * How a Word document reads on the phone (ADR 0339): as a page of ours, in its type, its room and its colours, since
 * the server reads it into tags alone (ADR 0198). A table too wide for the screen moves sideways by itself, and fades
 * where it goes on for as long as it does (a web view older than iOS 26 or Chrome 120 only cuts it there). `scale`: the
 * reader's text size, which a heading takes no further than a title does, short of being under the words. `end`: the
 * room under the last line.
 */
export function wordLook(
  { bg, ink, line2 }: Pick<AppColors, "bg" | "ink" | "line2">,
  scale: number,
  end: number,
): string {
  const type = (size: number, line: number, by: number) =>
    `font-size:${Math.round(size * by)}px;line-height:${Math.round(line * by)}px`;
  const { block, item, heading, underHeading } = PAGE_TEXT_RHYTHM;
  const { fontSize, lineHeight } = PAGE_TEXT.md;
  const grown = (size: number) => Math.max(Math.min(scale, CHROME_MAX_SCALE), (fontSize * scale) / size);
  return `<style>
*{margin:0;padding:0;box-sizing:border-box}
body{padding:${SPACE[6]}px ${PAGE_X}px ${end}px;background:${bg};color:${ink};font-family:-apple-system,system-ui,Roboto,sans-serif;${type(fontSize, lineHeight, scale)};overflow-wrap:break-word;-webkit-text-size-adjust:100%}
body>*+*{margin-top:${block}px}
body>:is(h1,h2,h3,h4,h5,h6)+*{margin-top:${underHeading}px}
body>*+:is(h1,h2,h3,h4,h5,h6){margin-top:${heading}px}
${HEADINGS.map(([tags, size, line]) => `${tags}{${type(size, line, grown(size))}}`).join("\n")}
ul,ol{padding-left:${Math.round(SPACE[6] * scale)}px}
li+li,li>ul,li>ol,td>*+*,th>*+*{margin-top:${item}px}
a{color:inherit}
img{max-width:100%;height:auto}
@property --more{syntax:"<length>";inherits:false;initial-value:0px}
@keyframes more{from{--more:${SPACE[8] * 2}px}}
table{display:block;overflow-x:auto;border:.5px solid ${line2};border-radius:14px;mask:linear-gradient(to left,#0000,#000 var(--more));animation:more linear both;animation-timeline:scroll(self inline)}
tbody{display:table;min-width:100%;border-spacing:0}
tr+tr>*{border-top:.5px solid ${line2}}
th,td{min-width:6em;padding:9px 12px;text-align:left;vertical-align:top}
strong,th{font-weight:700}
</style>`;
}
