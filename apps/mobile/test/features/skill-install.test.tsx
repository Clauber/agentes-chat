import { afterEach, describe, expect, test } from "bun:test";
import { SKILL_ZIP_BYTES } from "@agenteschat/client/lib/files";
import { SEVERAL_SKILLS } from "../../../web/test/fakes/skills";
import { reposOfTheApp, reposOfTheAppToAsk } from "../../pictures/skills";
import { files, Stacked } from "../native";
import {
  ADA_ID,
  ATLAS_ID,
  asked,
  controls,
  meWithRole,
  ORG_ID,
  phone,
  press,
  seedState,
  settle,
  show,
  swipeBack,
  tell,
  type,
  words,
} from "../render";

const { SkillsScreen } = await import("../../src/features/skills/SkillsScreen");
const { openedFromCard } = await import("../../src/features/skills/install");
const { default: Install } = await import("../../app/(app)/(main)/settings/skills/new");
const { default: Skill } = await import("../../app/(app)/(main)/settings/skills/[id]");

const LINK = "https://github.com/acme/skills/tree/main/deploy";
const REPO = "https://github.com/acme/skills";

/** Skills and the pages opened from it, each over the last. */
const skills = (options: Parameters<typeof show>[1] = {}) =>
  show(
    <Stacked first={<SkillsScreen />} screens={{ "/settings/skills/new": Install, "/settings/skills/[id]": Skill }} />,
    options,
  );
const bring = async (how: string) => {
  await press("New");
  await press(how);
};
/** What the tray that gives a skill to agents says under its title. */
const WHO = "Each agent turned on uses it whenever a task calls for it.";
afterEach(() => openedFromCard({ url: "", agentId: "" }));

describe("a link on GitHub", () => {
  test("on the clipboard, it goes at once to what it holds, and words that are no link are refused there", async () => {
    await skills();
    phone.copied.push("the deploy one");
    await bring("Bring from a GitHub link");
    await press("Paste");
    expect(words()).toContain("Use a GitHub link");
    await type("GitHub link", "");
    phone.copied.push(`Look at ${LINK}, it's good`);
    await press("Paste");
    await settle();
    expect(words()).toContain("Antes de qualquer deploy.");
  });

  test("a repository the workspace's GitHub reaches is found by its name", async () => {
    const state = seedState();
    const named = (name: string) => ({ fullName: `acme/${name}`, private: name === "site" });
    state.githubRepos = {
      connected: true,
      accounts: [{ login: "acme", type: "Organization", repositories: ["api", "site", "skills"].map(named) }],
      truncated: false,
    } as never;
    await skills({ state });
    await bring("Bring from a GitHub link");
    expect(controls()).toContain("acme/site, Private");
    // With an account connected none of theirs is missing.
    expect(controls()).not.toContain("Connect a GitHub account");
    await type("GitHub link", "skil");
    expect(controls().filter((name) => name.startsWith("acme/"))).toEqual(["acme/skills"]);
    await press("Continue");
    await settle();
    expect(words()).toContain("This link holds 4 skills.");
  });

  test("through the app alone, the repositories say why some are missing, and an account is connected from there", async () => {
    const state = seedState();
    reposOfTheApp(state);
    await skills({ state });
    await bring("Bring from a GitHub link");
    const why = "only repositories where the agentes.chat app is installed show here";
    expect(words()).toContain(why);
    // Looked for and not found, that is why. A link is read whatever is listed.
    await type("GitHub link", "wiki");
    expect(words()).toContain(why);
    await type("GitHub link", LINK);
    expect(words()).not.toContain(why);
    await type("GitHub link", "");
    await press("Connect a GitHub account");
    await settle();
    expect(asked(state, "connectors.startOAuth").length).toBe(1);
  });

  test("a page that connecting goes on to isn't left under the tray", async () => {
    const state = seedState();
    reposOfTheApp(state);
    await show(<Stacked first={<SkillsScreen />} screens={{ "/connectors/connect": () => null }} />, {
      state,
      // This server signs in to GitHub with a key alone, which a page of its own asks for.
      server: (api) => {
        const { catalog } = api.connectors;
        api.connectors.catalog = async (...args) => {
          const all = await catalog(...args);
          return { ...all, connectors: all.connectors.map((def) => ({ ...def, oauthConfigured: false })) };
        };
      },
    });
    await bring("Bring from a GitHub link");
    await press("Connect a GitHub account");
    await settle();
    expect(phone.opened.at(-1)).toMatch(/^\/connectors\/connect\?def=github/);
    await swipeBack();
    expect(controls()).toContain("New");
    expect(controls()).not.toContain("Paste");
  });

  test("who doesn't manage apps reads whom to ask for the missing ones", async () => {
    const state = seedState();
    reposOfTheAppToAsk(state);
    await skills({ state });
    await bring("Bring from a GitHub link");
    expect(words()).toContain("ask whoever manages apps");
    expect(controls()).not.toContain("Connect a GitHub account");
  });

  test("the one it holds is read before it comes in, and its own page takes this one's place", async () => {
    const { state } = await skills();
    phone.copied.push(LINK);
    await bring("Bring from a GitHub link");
    await press("Paste");
    await settle();
    expect(words()).toContain("Antes de qualquer deploy.");
    expect(asked(state, "skills.importPicked")).toEqual([]);
    await press("Install");
    await settle();
    expect(asked(state, "skills.importPicked")).toEqual([[ORG_ID, LINK, ["skills/deploy"]]]);
    expect(words()).toContain("deploy installed.");
    await press(/^Atlas/);
    expect(asked(state, "skills.setForAgent").at(-1)?.[1]).toBe(ATLAS_ID);
    await press("Close");
    await swipeBack();
    expect(controls()).toContain("deploy, Atlas");
  });

  test("of several, the ones picked come in, and one that can't says why", async () => {
    const { state } = await show(<Install />, { params: { url: REPO } });
    expect(words()).toContain("Can't be installed. The description must have 1 to 1024 characters.");
    expect(controls()).toContain("Install (off)");
    await press("Select all");
    await press(/^review/);
    await press("Install 2 skills");
    expect(asked(state, "skills.importPicked")).toEqual([[ORG_ID, REPO, ["skills/deploy", "skills/triage"]]]);
    expect(words()).toContain("2 skills installed.");
    expect(phone.back).toBe(1);
  });

  test("a private repository nobody here reads asks for GitHub, and nothing is offered to install", async () => {
    await show(<Install />, { params: { url: "https://github.com/acme/secret" } });
    expect(words()).toContain("acme/secret looks private or doesn't exist.");
    expect(controls().filter((name) => name.startsWith("Install"))).toEqual([]);
  });

  test("it is turned on for the agent whose card opened it, unless one says no", async () => {
    openedFromCard({ url: LINK, agentId: ADA_ID });
    const params = { url: LINK, agent: ADA_ID };
    const first = await show(<Install />, { params });
    await press("Install");
    expect(asked(first.state, "skills.importPicked").at(-1)).toEqual([ORG_ID, LINK, ["skills/deploy"], ADA_ID]);
    const second = await show(<Install />, { params });
    await press(/Ada/);
    await press("Install");
    expect(asked(second.state, "skills.importPicked").at(-1)).toEqual([ORG_ID, LINK, ["skills/deploy"]]);
  });

  test("installed for the agent whose card opened it, it doesn't ask who will know it: only when one said no", async () => {
    const card = { url: LINK, agent: ADA_ID };
    const from = () =>
      show(<Stacked first={<Install />} screens={{ "/settings/skills/[id]": Skill }} />, { params: card });
    openedFromCard({ url: LINK, agentId: ADA_ID });
    await from();
    await press("Install");
    await settle();
    expect(controls()).toContain("Who knows it, Ada");
    expect(words()).not.toContain(WHO);
    await from();
    await press(/Ada/);
    await press("Install");
    await settle();
    expect(words()).toContain(WHO);
  });

  test("a .zip an agent sent asks who will know it, as a link does", async () => {
    await show(<Stacked first={<Install />} screens={{ "/settings/skills/[id]": Skill }} />, {
      params: { file: "file-kit", name: "kit.zip" },
    });
    await press("Install");
    await settle();
    expect(words()).toContain("Agents with deploy");
  });

  test("an address from outside that names an agent turns nothing on for them", async () => {
    await show(<Install />, { params: { url: LINK, agent: ADA_ID } });
    expect(words()).toContain("Antes de qualquer deploy.");
    expect(words()).not.toContain("Ada");
  });
});

describe("a .zip of the phone", () => {
  /** The file the phone's picker gives next. */
  const file = (name: string, holds = "one", size = 2048) => {
    files.set(`cache/${name}`, holds);
    phone.picks = [{ uri: `cache/${name}`, name, size }] as never;
  };

  test("with one skill comes in at once", async () => {
    const { state } = await skills();
    file("kit.zip");
    await bring("Upload a .zip");
    expect(asked(state, "skills.import")).toEqual([]);
    await press("Install");
    await settle();
    expect(asked(state, "skills.import")).toEqual([[ORG_ID, { zipBase64: btoa("one") }]]);
    expect(words()).toContain("Skill enviada installed.");
    expect(words()).toContain("Agents with Skill enviada");
  });

  test("with several lists them, and another file starts with none of them picked", async () => {
    const { state } = await skills();
    file("kit.zip", SEVERAL_SKILLS);
    await bring("Upload a .zip");
    await press("Install");
    await press(/^deploy/);
    file("other.zip", SEVERAL_SKILLS);
    await press(/^kit.zip/);
    await press("Install");
    expect(controls()).toContain("Install (off)");
    await press(/^triage/);
    await press("Install 1 skill");
    expect(asked(state, "skills.importPickedZip")).toEqual([[ORG_ID, ["skills/triage"]]]);
    await settle();
    expect(words()).toContain("Agents with triage");
  });

  test("too big for a skill says so at once, with a link as the way in", async () => {
    const { state } = await skills();
    file("video.zip", "one", SKILL_ZIP_BYTES + 1);
    await bring("Upload a .zip");
    expect(words()).toMatch(/video\.zip is .*A skill's \.zip can be up to/);
    await press("Use a GitHub link");
    phone.copied.push(LINK);
    await press("Paste");
    await settle();
    expect(words()).toContain("Antes de qualquer deploy.");
    expect(asked(state, "skills.import").map(([, input]) => Object.keys(input as object))).toEqual([["url", "list"]]);
  });

  test.each([
    ["one skill", "one", "Skill enviada installed.", "Enviada em .zip."],
    ["several", SEVERAL_SKILLS, "This .zip holds 3 skills.", "Antes de qualquer deploy."],
  ])("with %s goes on when one leaves, and says what came of it with a way there", async (_, holds, said, there) => {
    let arrive = () => {};
    await skills({
      server: (api) => {
        const send = api.skills.import;
        api.skills.import = async (...what) => {
          await new Promise<void>((done) => {
            arrive = done;
          });
          return send(...what);
        };
      },
    });
    file("kit.zip", holds);
    await bring("Upload a .zip");
    await press("Install");
    await swipeBack();
    await tell(() => arrive());
    expect(words()).toContain(said);
    // Still on the list, where one went back to.
    expect(controls()).toContain("New");
    await press("Open");
    await settle();
    expect(words()).toContain(there);
  });

  test("of someone who doesn't manage agents is a skill of their own", async () => {
    const state = seedState();
    meWithRole(state, []);
    await skills({ state });
    file("kit.zip");
    await bring("Upload a .zip");
    expect(controls().filter((name) => name.startsWith("Who it's for"))).toEqual([]);
    await press("Install");
    expect(asked(state, "skills.import").at(-1)?.[1]).toMatchObject({ personal: true });
  });
});

test("an address with nothing to install leads to Skills", async () => {
  await show(<Install />, { params: { url: "https://example.com/acme/skills" } });
  expect(phone.opened).toEqual(["/settings/skills"]);
});
