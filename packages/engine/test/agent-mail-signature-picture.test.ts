import { afterAll, beforeAll, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { ACCESSORY_NAMES, AGENT_GRADIENTS } from "@agenteschat/ui/agent/engine";
import {
  type DrawnPicture,
  redrawPicture,
  type SignatureDrawing,
  signaturePicture,
  signatureSaysNames,
} from "../src/agent-mail/signature-picture";
import { AGENT_LOOK } from "../src/appearance";
import { setFontsDir } from "../src/fonts/library";
import { enableSvgRasterizer, setSvgRasterizer } from "../src/live";
import { decodePng } from "../src/office/pdf-images";
import { rgbaPng } from "../src/site-icon-picture";

/** The picture under an agent's emails (ADR 0333), drawn here with the brand fonts alone (no `FONTS_DIR`). */
beforeAll(async () => {
  expect(await enableSvgRasterizer()).toBe(true);
});
afterAll(() => setSvgRasterizer(null));

const ADA: SignatureDrawing = {
  look: { color: "teal", eyes: "round", accessory: "headset" },
  name: "Ada",
  workspace: "Acme",
  accent: null,
  background: "color",
  photo: null,
  logo: null,
};

/** The picture's pixels: `at(x, y)` is [r, g, b, a] there, in the file's 800×200. */
async function drawn(d: Partial<SignatureDrawing> = {}) {
  const { bytes, contentType } = (await signaturePicture({ ...ADA, ...d })) as DrawnPicture;
  return { bytes, contentType, ...pixelsOf(await new Bun.Image(bytes).png().bytes()) };
}
function pixelsOf(png: Uint8Array) {
  const p = decodePng(png);
  if (!p) throw new Error("not a PNG");
  const at = (x: number, y: number) => {
    const i = y * p.width + x;
    return [...p.rgb.subarray(i * 3, i * 3 + 3), p.alpha[i] as number];
  };
  const box = (x0: number, y0: number, x1: number, y1: number) => {
    const out: number[][] = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out.push(at(x, y));
    return out;
  };
  return { size: [p.width, p.height], at, box };
}

/** A plain picture, each pixel by where it is. */
const painted = (w: number, h: number, color: (x: number, y: number) => number[]) => {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.set(color(x, y), (y * w + x) * 4);
  return rgbaPng(rgba, w, h);
};
const RED = [220, 30, 30, 255];
const BLUE = [30, 60, 220, 255];
const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - (b[i] as number)) <= 6);

test("on every background the same input gives the same bytes, light enough for an email", async () => {
  const logo = painted(64, 64, () => RED);
  for (const background of ["color", "light", "day", "night"] as const) {
    const { bytes, size, at } = await drawn({ background, logo });
    expect(size).toEqual([800, 200]);
    expect(bytes.byteLength).toBeLessThan(60 * 1024);
    expect(at(0, 0)[3]).toBe(0);
    expect(at(799, 199)[3]).toBe(0);
    expect(near(at(736, 64), RED)).toBe(true);
    expect((await drawn({ background, logo })).bytes).toEqual(bytes);
  }
});

test("whatever an agent wears is whole: nothing of it reaches the picture's top edge", async () => {
  const bare = await drawn({ look: { ...(ADA.look as object), accessory: "none" } });
  for (const accessory of ACCESSORY_NAMES) {
    const { box } = await drawn({ look: { ...(ADA.look as object), accessory } });
    expect({ accessory, top: box(0, 0, 230, 4) }).toEqual({ accessory, top: bare.box(0, 0, 230, 4) });
  }
});

test("every eye style is drawn, each its own", async () => {
  const faces = await Promise.all(
    AGENT_LOOK.eyes.map(async (eyes) => {
      const { box } = await drawn({ look: { color: "teal", eyes, accessory: "none" } });
      return box(90, 60, 170, 150).filter((c) => c.every((v) => v === 255)).length;
    }),
  );
  for (const white of faces) expect(white).toBeGreaterThan(60);
  expect(new Set(faces).size).toBe(faces.length);
});

test("the color sky is the workspace's accent in its own picture, and nobody else's", async () => {
  const look = { color: "sky", eyes: "round", accessory: "none" };
  const pair = AGENT_GRADIENTS.sky;
  const [plain, orange, again] = await Promise.all([
    drawn({ look }),
    drawn({ look, accent: "#c2410c" }),
    drawn({ look }),
  ]);
  expect(again.bytes).toEqual(plain.bytes);
  const [r = 0, , b = 0] = orange.at(700, 190);
  expect(r).toBeGreaterThan(b);
  expect(AGENT_GRADIENTS.sky).toBe(pair);
});

test("names of any length stay on their badge, clear of the logo", async () => {
  const logo = painted(64, 64, () => RED);
  const bare = await drawn({ name: " ", logo });
  for (const [name, workspace] of [
    ["International Customer Onboarding and Implementation Coordination for Enterprise", "A".repeat(100)],
    ["W".repeat(80), "Acme"],
    ["M", "Q"],
  ] as const) {
    const { box, at } = await drawn({ name, workspace, logo });
    // The badge is there, and ends 200 points on at most.
    expect(at(240, 100)).toEqual([255, 255, 255, 255]);
    expect(box(632, 0, 800, 200)).toEqual(bare.box(632, 0, 800, 200));
  }
});

test("a name no font here has is said not to be in the picture, which goes without its badge", async () => {
  const bare = (await drawn({ name: " " })).bytes;
  for (const name of [" ", "🚀", "Ada Ελένη", "ปาริชาติ", "明子"]) {
    expect({ name, says: signatureSaysNames(name, "Acme") }).toEqual({ name, says: false });
    expect((await drawn({ name })).bytes).toEqual(bare);
  }
  // An emoji beside letters is left out, and so is what would turn the name around.
  expect(signatureSaysNames("🚀 Ada 👩‍💻", "Acme 🌴")).toBe(true);
  expect((await drawn({ name: "🚀 A\u202eda 👩‍💻", workspace: "Acme 🌴" })).bytes).toEqual((await drawn()).bytes);
});

test("names in Hindi and Thai take their whole width, and Hebrew starts at the badge's right", async () => {
  // A few letters of each family `scripts/fonts/build.py` makes, laid out as it lays them.
  setFontsDir(fileURLToPath(new URL("./fixtures/names", import.meta.url)));
  try {
    /** Where the name's ink starts and ends in its line of the badge, in pixels. */
    const ink = async (name: string) => {
      const { box } = await drawn({ name });
      const dark = box(232, 50, 640, 104).flatMap((c, i) => (Math.max(...c.slice(0, 3)) < 60 ? [i % 408] : []));
      return [Math.min(...dark), Math.max(...dark)] as const;
    };
    for (const word of ["की", "का", "นำ"]) {
      const [[from, one], [, three]] = [await ink(word), await ink(word.repeat(3))];
      const [, two] = await ink(word.repeat(2));
      expect({ word, even: Math.abs(three - two - (two - one)) <= 2 }).toEqual({ word, even: true });
      expect({ word, apart: two - one >= (one - from) * 0.9 }).toEqual({ word, apart: true });
    }
    // The workspace's name under it is the longer one.
    const [from] = await ink("ל");
    expect(from).toBeGreaterThan(70);
    expect(signatureSaysNames("काम", "Acme")).toBe(false);
  } finally {
    setFontsDir(null);
  }
});

test("letters of two fonts in one name are drawn, never an empty box, and what can't be is said", async () => {
  setFontsDir(fileURLToPath(new URL("./fixtures/names", import.meta.url)));
  try {
    // Onest makes one sign of "*M*", and the Thai font has no M: as boxes, these two would be one picture.
    const [a, b] = [await drawn({ name: "นำ *M*A" }), await drawn({ name: "นำ *M*B" })];
    expect(a.bytes).not.toEqual(b.bytes);
    expect(signatureSaysNames("لا (لا)", "Acme")).toBe(true);
    for (const name of ["لا Яна", "لا שלום", "Ada لا की"])
      expect({ name, says: signatureSaysNames(name, "Acme") }).toEqual({ name, says: false });
    // One letter to a reader, 40 consonants to the badge.
    const logo = painted(64, 64, () => RED);
    const bare = await drawn({ name: " ", logo });
    const { box } = await drawn({ name: "क्".repeat(40), logo });
    expect(box(632, 0, 800, 200)).toEqual(bare.box(632, 0, 800, 200));
  } finally {
    setFontsDir(null);
  }
});

test("a photo or a logo that can't be read leaves the picture without it", async () => {
  const broken = new TextEncoder().encode("not a picture");
  const plain = (await drawn()).bytes;
  expect((await drawn({ background: { photo: "p" }, photo: broken })).bytes).toEqual(plain);
  expect((await drawn({ background: { photo: "p" } })).bytes).toEqual(plain);
  expect((await drawn({ logo: broken })).bytes).toEqual(plain);
});

test("what an agent of a deep color wears stands dark on its sky, which is light behind it", async () => {
  for (const [look, accent] of [
    [{ color: "#040818", accessory: "headset" }, null],
    [{ color: "sky", accessory: "headset" }, "#1e3a8a"],
  ] as const) {
    const { at } = await drawn({ look, accent });
    // The middle of the headset's band, over the head.
    expect(Math.max(...at(124, 15).slice(0, 3))).toBeLessThan(90);
  }
});

/* ---------- uploads ---------- */

/** Red on the left, blue on the right. */
const HALVES = painted(1600, 200, (x) => (x < 800 ? RED : BLUE));

test("an upload is cut to the picture's shape around the point", async () => {
  for (const [x, left, right] of [
    [0, RED, RED],
    [0.5, RED, BLUE],
    [1, BLUE, BLUE],
  ] as const) {
    const photo = await redrawPicture(HALVES, { x, y: 0.5, use: "photo" });
    const png = await new Bun.Image(photo?.bytes as Uint8Array).png().bytes();
    const { size, at } = pixelsOf(png);
    expect(size).toEqual([800, 200]);
    expect([near(at(20, 100), [...left]), near(at(780, 100), [...right])]).toEqual([true, true]);
    // A photo goes behind the agent, whose picture rounds its own corners.
    expect(at(0, 0)[3]).toBe(255);
  }
  const { at } = pixelsOf((await redrawPicture(HALVES, { x: 0, y: 0, use: "picture" }))?.bytes as Uint8Array);
  expect([at(0, 0)[3], at(799, 0)[3], at(0, 199)[3], at(400, 100)[3]]).toEqual([0, 0, 0, 255]);
});

/** Colors running into each other all over, as a sky does, with a photo's grain: far too many for a light PNG. */
const SKY = painted(800, 200, (x, y) => {
  const grain = (k: number) => Math.imul(Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263), k) >>> 30;
  return [250 - x * 0.24 + grain(31), 190 - x * 0.1 + grain(17), 110 + y * 0.2 + grain(23), 255];
});

test("a picture that weighs less as a PNG than as a JPEG stays exact", async () => {
  // As lines of small print: every pixel one of eight grays, with nothing to do with the one beside it.
  const gray = (x: number, y: number) =>
    36 * (Math.imul(Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263), 31) >>> 29);
  const print = painted(800, 200, (x, y) => [gray(x, y), gray(x, y), gray(x, y), 255]);
  const { bytes, contentType } = (await redrawPicture(print, { x: 0.5, y: 0.5, use: "picture" })) as DrawnPicture;
  expect(contentType).toBe("image/png");
  // Heavier than what stays a PNG in any case, or it would prove nothing.
  expect(bytes.byteLength).toBeGreaterThan(60 * 1024);
  const { at } = pixelsOf(bytes);
  expect([at(301, 77)[0], at(302, 77)[0]]).toEqual([gray(301, 77), gray(302, 77)]);
});

test("a photo stays smooth and light, alone or behind the agent", async () => {
  const alone = (await redrawPicture(SKY, { x: 0.5, y: 0.5, use: "picture" })) as DrawnPicture;
  const photo = (await redrawPicture(SKY, { x: 0.5, y: 0.5, use: "photo" }))?.bytes as Uint8Array;
  const behind = await drawn({ background: { photo: "p" }, photo });
  for (const { bytes, contentType } of [alone, behind]) {
    expect(contentType).toBe("image/jpeg");
    expect(bytes.byteLength).toBeLessThan(60 * 1024);
    const { at } = pixelsOf(await new Bun.Image(bytes).png().bytes());
    // At the end, clear of the agent, the badge and the logo: no speck stands out from the pixel beside it.
    let step = 0;
    for (let y = 4; y < 196; y++)
      for (let x = 700; x < 795; x++)
        for (let k = 0; k < 3; k++) step = Math.max(step, Math.abs((at(x, y)[k] ?? 0) - (at(x + 1, y)[k] ?? 0)));
    expect(step).toBeLessThan(8);
  }
});

test("a photo taken with the phone on its side stands upright", async () => {
  const jpeg = await new Bun.Image(painted(200, 800, (_, y) => (y < 400 ? RED : BLUE))).jpeg({ quality: 95 }).bytes();
  // EXIF orientation 6: shown turned a quarter clockwise, its top (red) at the right.
  const exif = Buffer.from("Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0", "latin1");
  const turned = Buffer.concat([
    jpeg.subarray(0, 2),
    Buffer.from([0xff, 0xe1, 0, exif.length + 2]),
    exif,
    jpeg.subarray(2),
  ]);
  const photo = await redrawPicture(turned, { x: 0.5, y: 0.5, use: "photo" });
  const { at } = pixelsOf(await new Bun.Image(photo?.bytes as Uint8Array).png().bytes());
  expect([near(at(20, 100), BLUE), near(at(780, 100), RED)]).toEqual([true, true]);
  expect(Buffer.from(photo?.bytes as Uint8Array).includes("Exif")).toBe(false);
});

test("of an animated WebP, its first frame", async () => {
  const chunk = (type: string, data: Uint8Array) => {
    const head = Buffer.from(`${type}\0\0\0\0`, "latin1");
    head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
  };
  // Width and height less 1, 3 bytes each: 400 × 100.
  const size = Buffer.from([0x8f, 1, 0, 99, 0, 0]);
  const frame = async (color: number[]) => {
    const still = await new Bun.Image(painted(400, 100, () => color)).webp({ quality: 90 }).bytes();
    // Where it stands (6 bytes), its size, 100 ms, no flags, then the still one's chunks.
    return chunk("ANMF", Buffer.concat([Buffer.alloc(6), size, Buffer.from([100, 0, 0, 0]), still.subarray(12)]));
  };
  const body = Buffer.concat([
    Buffer.from("WEBP"),
    chunk("VP8X", Buffer.concat([Buffer.from([2, 0, 0, 0]), size])),
    chunk("ANIM", Buffer.alloc(6)),
    await frame(RED),
    await frame(BLUE),
  ]);
  const file = chunk("RIFF", body);
  const photo = await redrawPicture(file, { x: 0.5, y: 0.5, use: "photo" });
  const { at } = pixelsOf(await new Bun.Image(photo?.bytes as Uint8Array).png().bytes());
  expect(near(at(400, 100), RED)).toBe(true);
  // A workspace's logo may be one too.
  expect(near((await drawn({ logo: file })).at(736, 64), RED)).toBe(true);
});

test("uploads are drawn one at a time, a heavy one's memory never beside another's", async () => {
  const done: string[] = [];
  const o = { x: 0.5, y: 0.5, use: "photo" } as const;
  const heavy = painted(3000, 2000, () => RED);
  await Promise.all([
    redrawPicture(heavy, o).then(() => done.push("heavy")),
    redrawPicture(new Uint8Array(), o).then(() => done.push("broken")),
    redrawPicture(
      painted(8, 2, () => RED),
      o,
    ).then(() => done.push("light")),
  ]);
  expect(done).toEqual(["heavy", "broken", "light"]);
});

test("nothing hidden in an upload survives: a word in the file, one behind its end, a color no one sees", async () => {
  const clear = painted(800, 200, () => [200, 10, 10, 0]);
  const text = Buffer.from("tEXtComment\0secret word", "latin1");
  const chunk = Buffer.alloc(text.length + 8);
  chunk.writeUInt32BE(text.length - 4, 0);
  text.copy(chunk, 4);
  chunk.writeUInt32BE(Bun.hash.crc32(text), text.length + 4);
  // After the header chunk (8 + 25 bytes), and after the end.
  const file = Buffer.concat([clear.subarray(0, 33), chunk, clear.subarray(33), Buffer.from("secret word")]);
  for (const use of ["picture", "photo"] as const) {
    const out = await redrawPicture(file, { x: 0.5, y: 0.5, use });
    expect(Buffer.from(out?.bytes as Uint8Array).includes("secret")).toBe(false);
    const { at } = pixelsOf(await new Bun.Image(out?.bytes as Uint8Array).png().bytes());
    expect(at(400, 100)).toEqual([255, 255, 255, 255]);
  }
});

test("what isn't a JPEG, PNG or WebP of a size to draw is refused", async () => {
  const o = { x: 0.5, y: 0.5, use: "photo" } as const;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="200"><rect width="800" height="200"/></svg>';
  const gif = Buffer.from("R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=", "base64");
  const small = painted(8, 2, () => RED);
  expect(await redrawPicture(small, o)).not.toBeNull();
  expect(await redrawPicture(await new Bun.Image(small).webp().bytes(), o)).not.toBeNull();
  for (const file of [
    new TextEncoder().encode(svg),
    gif,
    small.subarray(0, 40),
    new Uint8Array(),
    // Read as a picture, but heavier than 5 MB.
    Buffer.concat([small, Buffer.alloc(5 * 1024 * 1024)]),
    // Its header claims 100,000 × 100,000 pixels.
    Buffer.concat([small.subarray(0, 16), Buffer.from([0, 1, 0x86, 0xa0, 0, 1, 0x86, 0xa0]), small.subarray(24)]),
    // A strip: covering the picture's box would take 16,000 rows of 800.
    painted(100, 2000, () => RED),
  ])
    expect(await redrawPicture(file, o)).toBeNull();
});

test("a photo behind the agent leaves the badge white, and what it wears shows on a dark one", async () => {
  const noise = (dark: boolean) =>
    painted(800, 200, (x, y) => [x, y * 3, x * y].map((v) => (v % 90) + (dark ? 0 : 160)).concat(255));
  const band = async (dark: boolean) => {
    const photo = (await redrawPicture(noise(dark), { x: 0.5, y: 0.5, use: "photo" }))?.bytes as Uint8Array;
    const { bytes, box, at } = await drawn({ background: { photo: "p" }, photo });
    expect(bytes.byteLength).toBeLessThan(120 * 1024);
    expect(box(240, 32, 260, 160).every((c) => c.every((v) => v > 245))).toBe(true);
    // The middle of the headset's band, over the head.
    return at(124, 15).slice(0, 3);
  };
  expect(Math.min(...(await band(true)))).toBeGreaterThan(150);
  expect(Math.max(...(await band(false)))).toBeLessThan(90);
});

// The last one: a process loads the rasterizer once.
test("without a rasterizer there is no picture", async () => {
  setSvgRasterizer(null);
  expect(await signaturePicture(ADA)).toBeNull();
});
