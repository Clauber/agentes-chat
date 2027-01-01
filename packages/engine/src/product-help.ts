import { serverText } from "@agenteschat/i18n";
import { AGENT_PAGE, type AgentPageFacts, type AgentPagePart, missingPart, waysTo } from "@agenteschat/i18n/agent-page";
import { DOCS_SITE, docsUrl } from "@agenteschat/i18n/docs";
import { HELP, HELP_PAGES, type HelpBlock, type HelpDocument, type HelpSlug } from "@agenteschat/i18n/help";
import type { AppLocale } from "@agenteschat/i18n/locale";
import { SETTINGS_MAP, type SettingsMapEntry } from "@agenteschat/i18n/settings-map";
import { type AgentPageDeps, agentPageFacts } from "./agent-page";
import { agentsByHandle, getAgent } from "./agents";
import { hidesAgentPage } from "./audience";
import { getMembership } from "./organizations";
import { placeName } from "./places";
import { lineLocale, personBehindCall } from "./requester";
import type { ToolDefinition, ToolSource } from "./tools/types";

type Edition = Exclude<(typeof HELP_PAGES)[HelpSlug], "both">;

/** At most this many help sections, and as many settings, per answer: enough to answer, little enough to stay cheap. */
const MAX_SECTIONS = 3;
/** The `page` that searches the settings map alone. */
const SETTINGS_PAGE = "settings";
/** The `agent` that is none in particular. */
const ANY_AGENT = "any";

// Keep the extension distinct from the very common Portuguese noun "agentes".
const wordsOf = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .match(/\.agentes(?![\p{L}\p{N}.])|[\p{L}\p{N}]{2,}/gu) ?? [];

/**
 * Words a question is asked with, not about: "how do I change", "onde fica", "wie schalte ich". Matched, they put a
 * setting that shares only them first. The languages agents are asked in most; in the others a rare word still weighs
 * more than these.
 */
const ASKING = new Set(
  wordsOf(`
    a about an and any are at be can change could disable do does enable find for from get go have how i in into
    is it its make me mode my need of off on or our put see set setting settings should show some switch that
    the their them there this to turn up use want what when where which will with would you your
    ajustar ajuste alterar ao aos as ativar ativo botar colocar com como configuracao configurar da das de
    desativar desativo desligar desligo desse deste do dos ele em encontro esse esta este eu faco fazer fica
    ficam isso ligar ligo meu meus minha minhas modo muda mudar mudo na nas no nos num numa onde os ou para pela
    pelo pode poder por posso pra pro quais qual quando que quem quero se sem seu sua tem ter tirar trocar troco
    um uma vejo ver
    abschalten aktivieren als am an andere andern auf aus ausschalten bei das deaktivieren dein deine deinem
    deinen deiner dem den der des die ein eine einem einen einer eines einschalten einstellen einstellung finde
    fur gibt habe ich im in ist kann konnen mache machen man mein meine meinem meinen meiner mit mochte modus
    oder schalte schalten sehe sehen sein stelle stellen und vom von was welche wenn wer wie will wo zu zum zur
    activar cambiar cambio como con cual cuando del desactivar donde el en es esta hacer hago la las lo los mi
    mis para poner por puedo que quien quiero se si su tu un una ver y
    activer au aux avec ce ces changer comment couper dans de des desactiver du est et je la le les ma mes modifier mon
    ou par peut peux pour quel quelle qui sur un une voir
    al alla attivare cambiare che chi come con cosa da dal del della disattivare dove e gli ho i il io la le lo
    mia mio nel nella per posso si sono su un una
  `),
);

/** "My…", in the same languages: what a person keeps for themselves comes first, never the workspace's. */
const MINE = new Set(
  wordsOf("my meu minha meus minhas mein meine meinem meinen meiner mi mis mon ma mes mio mia miei"),
);
/** Where the settings a person keeps for themselves stand. */
const MY_PATHS = new Set(["settings.section.account", "settings.section.appearance"]);
/** "Who can…", in the same languages. */
const WHO = new Set(["who", "quem", "wer", "quien", "qui", "chi"]);

function blockText(b: HelpBlock) {
  if (typeof b === "string") return b;
  if ("list" in b) return b.list.map((l) => `- ${l}`).join("\n");
  // A copyable SKILL.md can have its own fenced examples inside the guide's code block.
  const fence = b.code.includes("```") ? "````" : "```";
  return `${fence}\n${b.code}\n${fence}`;
}

/** The pages' links between themselves, made public addresses an agent can hand a person. */
const publicLinks = (text: string, locale: AppLocale) =>
  text
    .replace(
      /\]\(\/help\/([a-z-]+)(?:#([\w-]+))?\)/g,
      (_, slug: string, id?: string) => `](${docsUrl(locale, slug, id)})`,
    )
    .replace(/\]\((\/[^)\s]*)\)/g, (_, path: string) => `](${DOCS_SITE}${path})`);

/** A setting's words in `at`, a name's `{{name}}` as "…". */
const words = (at: AppLocale, key: string) => serverText(at, key).replace(/\{\{\s*\w+\s*\}\}/g, "…");

/** The key of what an entry is called: its control, else its card, else its screen. */
const nameOf = (e: SettingsMapEntry) => e.title ?? e.card ?? (e.path.at(-1) as string);

/** A name's words, a `{{name}}` in it as one nobody asks for: "Connect …" is less the answer to "connect" than "Connect". */
const nameWords = (name: string) => [...wordsOf(name), ...(name.includes("…") ? ["…"] : [])];

const isAgentPage = (e: SettingsMapEntry) => e.screen === "right_hand" || e.screen.startsWith("agent:");

/** What a person opens first: an agent's page, the right hand's, Settings, or the entry's own screen. */
const startOf = (e: SettingsMapEntry) =>
  e.screen.startsWith("agent:")
    ? ["palette.agentPage"]
    : e.screen === "right_hand"
      ? ["settings.section.right_hand"]
      : e.path[0]?.startsWith("settings.")
        ? ["shell.settings"]
        : [];

/** Where a setting is, as a person clicks to it: Settings › Appearance › Sidebar › Agents in the list. */
function settingPath(at: AppLocale, e: SettingsMapEntry, path = e.path) {
  return [...startOf(e), ...path, ...(e.card ? [e.card] : []), ...(e.title ? [e.title] : [])]
    .filter((k, i, keys) => k !== keys[i - 1])
    .map((k) => words(at, k))
    .join(" › ");
}

/** Whose page `product_help` answers about, as the person who asked sees it; null: no agent in particular. */
export interface HelpPage {
  /** Its @handle. */
  handle: string;
  /** The agent that asks is the one it is about. */
  own: boolean;
  facts: AgentPageFacts;
}

/** "It shows only …", for what can hide on an agent's page and nobody looked at one: each way to it, joined. */
const showsOnly = (when: readonly (readonly AgentPagePart[])[]) =>
  `It shows only ${when.map((parts) => parts.map((p) => AGENT_PAGE[p].needs).join(", and ")).join(", or ")}.`;

/** What it waits for on a page that has it (`SettingsMapEntry.note`). */
const NOTES: Record<NonNullable<SettingsMapEntry["note"]>, string> = {
  chosen: "It shows there once the choice beside it that it depends on is made.",
  filled: "It shows there only while there is something for it to show.",
  app: "It is inside the row of an app, a mailbox or a database the agent uses, so only while it uses one.",
};

/** Parts nobody has on the right hand's page, or that its person hasn't now: `ownServers` says how it works instead. */
const SERVER_PARTS: readonly AgentPagePart[] = ["toolServers", "rightHandServers"];

const ownServers = ({ rightHandServers }: AgentPageFacts) =>
  rightHandServers
    ? "The right hand uses its person's tool servers by itself, with nothing to turn on: the ones that agents which answer them use on the computer it thinks on. What needs any other goes to an agent that uses it."
    : "The right hand uses its person's tool servers by itself only while it thinks with Claude Code on a computer where agents that answer them use some. Where it thinks for this person now it has none: what needs one goes to an agent that uses it.";

/** Places the question matched that aren't on that page, by name and never by path, so nobody is sent there. */
const missingText = (names: readonly string[], part: AgentPagePart, { handle, facts }: HelpPage) =>
  [
    `## Not on @${handle}'s page for this person: ${names.join(" · ")}`,
    `Don't send them there. ${showsOnly([[part]])}`,
    ...(facts.rightHand && SERVER_PARTS.includes(part) ? [ownServers(facts)] : []),
  ].join("\n");

/** The right hand's two kinds of instructions (ADR 0137): one person's, and the workspace's, which has a tab too. */
const OWN_INSTRUCTIONS = "rightHand.instructions.mine";
const EVERYONES_INSTRUCTIONS = "rightHand.instructions.everyone";
/** Rows only its page has: asked about any other agent's instructions, they would answer before that agent's own. */
const RIGHT_HAND_INSTRUCTIONS = new Set<string | undefined>([OWN_INSTRUCTIONS, EVERYONES_INSTRUCTIONS]);
/** Rules people gave an agent, a card of its Memory: on the right hand's page the asking person's are that first row. */
const GIVEN_RULES = "agentPage.memory.rules";
const OWN_ROW = SETTINGS_MAP.find((e) => e.title === OWN_INSTRUCTIONS);
const everyones = (e: SettingsMapEntry, page: HelpPage | null) =>
  e.title === EVERYONES_INSTRUCTIONS ||
  (!!page?.facts.rightHand && (e.screen === "agent:instructions" || e.screen === "agent:skills"));

/** A settings map entry as product_help answers it: its path, choices, help line, who may and how to open it. */
function settingText(at: AppLocale, e: SettingsMapEntry, page: HelpPage | null) {
  const agents = e.screen.startsWith("agent:");
  const parts = waysTo(e);
  return [
    `## ${settingPath(at, e)}`,
    ...(e.personalPath ? [`In a personal workspace: ${settingPath(at, e, e.personalPath)}`] : []),
    ...(e.choices ? [`Choices: ${e.choices.map((k) => words(at, k)).join(" · ")}`] : []),
    ...(e.hint ? [words(at, e.hint)] : []),
    ...(e.may
      ? [`Needs the permission: ${e.may.join(", ")}.`]
      : everyones(e, page)
        ? ["Needs: an administrator of the workspace. Everyone's right hand follows it, whoever it answers."]
        : agents
          ? ["Needs: the agent's owner, one of its editors, or the permission manage_agents."]
          : []),
    ...(e.title === OWN_INSTRUCTIONS
      ? [
          "Each person's own: everybody may write them, administrators or not, and nobody else sees them. The right hand follows them only where it answers that person. What they ask it to always do in their conversation with it is kept there too.",
        ]
      : []),
    ...(agents && page ? [`On @${page.handle}'s page.`] : []),
    ...(!page && parts.length ? [showsOnly(parts)] : []),
    ...(e.note ? [NOTES[e.note]] : []),
    ...(e.webOnly ? ["Not on the phone app by this name."] : []),
    ...(e.screen === "message" ? ["In the menu of a message they sent."] : []),
    ...(e.page
      ? [
          `Opens with \`offer_open_page\` page "${e.page}"${e.page === "agent" || e.page === "channel" ? ` (with the ${e.page})` : ""}, no \`why\`: your text says the path.`,
        ]
      : []),
  ].join("\n");
}

interface Candidate {
  key: string;
  kind: "help" | "setting";
  /** Its own name, then what it stands under (its page, its card and its screen), then the rest of its words. */
  heading: string[];
  under: string[];
  body: string[];
  /** The settings map's entry, for a setting. */
  entry?: SettingsMapEntry;
  /** What a setting can be set to, each choice's words. */
  choices?: string[][];
  /** Whose it is, when not the workspace's: the asking person's own, or one agent's. */
  of?: "me" | "agent";
  render: () => string;
}

/** How well a question's word and one of a candidate's agree: the same, its start, its ending changed, inside a compound. */
function agree(asked: string, word: string): number {
  if (asked === word) return 1;
  if (word.startsWith(asked)) return 0.9;
  let same = 0;
  while (same < asked.length && asked[same] === word[same]) same++;
  const shorter = Math.min(asked.length, word.length);
  // "sound" and "sounds", "invite" and "invitations", "größer" and "Größe".
  if (same >= 3 && same >= shorter - (shorter > 5 ? 2 : 1)) return 0.8;
  return asked.length >= 5 && word.includes(asked) ? 0.6 : 0;
}
/** How much of `words` was asked for, up to all of it. */
const share = (asked: number, words: string[]) =>
  Math.min(1, asked / Math.max(1, words.filter((w) => !ASKING.has(w)).length));
const agreement = (asked: string, words: string[]) => words.reduce((best, w) => Math.max(best, agree(asked, w)), 0);

/**
 * The help pages' best sections for `query`, and the settings map's best places (scripts/settings-map.ts: every
 * settings screen, card and control, made from the web app's source), in `locale` with English beside it (an agent may
 * ask in either), each help section with its public link. `page` keeps the search to one page (`settings`: the map).
 * Only what `edition` has: a Cloud agent never answers from the self-host install, nor a self-hosted one from the
 * Cloud's managed computer. `whose`: the page it is about, for whom; a place that isn't on it is named as missing, never with its
 * path. With none, a place that can hide says what it shows only for.
 * ponytail: a word match (rarer words weigh more, a name's words most, the words a question is asked with none); the
 * hybrid search in `search.ts` over the pages if agents miss sections that are there.
 */
export function productHelp(
  query: string,
  locale: AppLocale,
  edition: Edition,
  page?: string,
  whose: HelpPage | null = null,
): string {
  const asked = [...new Set(wordsOf(query))];
  const asksOf = new Set(
    asked.flatMap((w) => (MINE.has(w) ? ["me" as const] : w.startsWith("agent") ? ["agent" as const] : [])),
  );
  const rightHands = whose ? whose.facts.rightHand : !asksOf.has("agent");
  const who = asked.some((w) => WHO.has(w));
  const about = asked.filter((w) => !ASKING.has(w));
  const wanted = about.length ? about : asked;
  const all = (Object.keys(HELP_PAGES) as HelpSlug[]).filter(
    (s) => HELP_PAGES[s] === "both" || HELP_PAGES[s] === edition,
  );
  const slugs = page === SETTINGS_PAGE ? [] : all.includes(page as HelpSlug) ? [page as HelpSlug] : all;
  const settings = !page || page === SETTINGS_PAGE || !all.includes(page as HelpSlug);
  const locales = locale === "en" ? ["en" as const] : [locale, "en" as const];
  const candidates: Candidate[] = locales.flatMap((at) => [
    ...slugs.flatMap((slug) => {
      const doc = HELP[at][slug] as HelpDocument | undefined;
      return (doc?.sections ?? []).map((section) => ({
        key: `${slug}#${section.id}`,
        kind: "help" as const,
        heading: wordsOf(section.heading),
        under: wordsOf(doc?.title ?? ""),
        body: wordsOf(section.blocks.map(blockText).join(" ")),
        render: () =>
          [
            `## ${doc?.title} › ${section.heading}`,
            `Link: ${docsUrl(at, slug, section.id)}`,
            publicLinks(section.blocks.map(blockText).join("\n\n"), at),
          ].join("\n"),
      }));
    }),
    ...(settings ? SETTINGS_MAP : [])
      .filter((e) => !e.edition || e.edition === edition)
      .filter((e) => rightHands || !RIGHT_HAND_INSTRUCTIONS.has(e.title))
      .map((e) => ({ e, entry: (whose?.facts.rightHand && e.card === GIVEN_RULES && OWN_ROW) || e }))
      .map(({ e, entry }) => ({
        key: `setting#${SETTINGS_MAP.indexOf(entry)}`,
        kind: "setting" as const,
        // A role's permission is the answer to who may do something. Where it's done comes first otherwise.
        heading: e.title?.startsWith("permissions.") && !who ? [] : nameWords(words(at, nameOf(e))),
        under: wordsOf(
          [...startOf(e), ...e.path, ...(e.card ? [e.card] : []), nameOf(e)].map((k) => words(at, k)).join(" "),
        ),
        body: wordsOf([...(e.hint ? [e.hint] : []), ...(e.choices ?? [])].map((k) => words(at, k)).join(" ")),
        choices: e.choices?.map((k) => wordsOf(words(at, k)).filter((w) => !ASKING.has(w))),
        ...(MY_PATHS.has(e.path[0] ?? "")
          ? { of: "me" as const }
          : e.screen.startsWith("agent:")
            ? { of: "agent" as const }
            : {}),
        entry,
        // As their screen reads, whichever language the question matched it in.
        render: () => settingText(locale, entry, whose),
      })),
  ]);
  // A word few candidates hold says more about which one is meant ("VPS" more than "agent").
  const weight = new Map(
    wanted.map((w) => {
      const holding = candidates.filter((c) =>
        [c.heading, c.under, c.body].some((words) => agreement(w, words) > 0),
      ).length;
      return [w, Math.log((candidates.length + 1) / (holding + 1)) + 0.1];
    }),
  );
  const best = new Map<string, Candidate & { score: number }>();
  for (const c of candidates) {
    // Asked for one of its choices and nothing else, a setting is almost named by it: "Is there a dark mode?" is the
    // theme's Dark, before a setting with "dark" among other words of its name and after one named that alone.
    const chosen = c.choices?.find(
      (of) =>
        of.length > 0 &&
        of.every((word) => wanted.some((w) => agree(w, word) >= 0.8)) &&
        wanted.every((w) => agreement(w, [...c.heading, ...of]) >= 0.8),
    );
    let score = 0;
    let named = 0;
    let placed = 0;
    for (const w of wanted) {
      const inName = Math.max(agreement(w, c.heading), 0.9 * agreement(w, chosen ?? []));
      const above = agreement(w, c.under);
      named += inName;
      placed += above;
      score +=
        (weight.get(w) ?? 0) * Math.max((c.kind === "setting" ? 3 : 2) * inName, 2 * above, agreement(w, c.body));
    }
    // Of two settings that hold the asked words, the one whose name, then whose place, says little else is meant.
    if (c.kind === "setting") score *= 1 + 0.5 * share(named, c.heading) + 0.2 * share(placed, c.under);
    if (c.of && asksOf.has(c.of)) score *= 1.1;
    // The person's language comes first, so it wins a tie with English.
    if (score > 0 && score > (best.get(c.key)?.score ?? 0)) best.set(c.key, { ...c, score });
  }
  const ranked = [...best.values()].sort((a, b) => b.score - a.score);
  // On the right hand's page those come before a right this person lacks: with it they'd find no such row either.
  const first = whose?.facts.rightHand ? SERVER_PARTS : [];
  const off = ({ entry }: Candidate) => (entry && whose ? missingPart(entry, whose.facts, first) : null);
  const there = ranked.filter((h) => !off(h));
  const found = (["help", "setting"] as const).map((kind) =>
    there.filter((h) => h.kind === kind).slice(0, MAX_SECTIONS),
  );
  // What the question matched better than the settings it gets, and isn't there by any path: by what keeps it away.
  const least = found[1]?.at(-1)?.score ?? 0;
  // By its words, not its key: a place of the same name that is on that page is the one to say.
  const said = new Set(
    there.flatMap(({ entry }) =>
      entry && isAgentPage(entry) && (whose?.facts.rightHand || entry.screen !== "right_hand")
        ? [words(locale, nameOf(entry))]
        : [],
    ),
  );
  const missing = new Map<AgentPagePart, { score: number; names: string[] }>();
  for (const h of ranked) {
    const part = off(h);
    const name = h.entry && words(locale, nameOf(h.entry));
    // The tab those instructions are on is there for whoever hasn't this row to it.
    if (!part || !name || h.score < least || said.has(name) || h.entry?.title === EVERYONES_INSTRUCTIONS) continue;
    said.add(name);
    const group = missing.get(part) ?? { score: h.score, names: [] };
    missing.set(part, { ...group, names: [...group.names, name].slice(0, MAX_SECTIONS) });
  }
  const hits: Pick<(typeof ranked)[number], "score" | "render" | "entry">[] = [
    ...found.flat(),
    ...[...missing].map(([part, { score, names }]) => ({
      score,
      render: () => missingText(names, part, whose as HelpPage),
    })),
  ].sort((a, b) => b.score - a.score);
  if (!hits.length) {
    const pages = all.map((slug) => `${slug} (${HELP.en[slug]?.title})`);
    return `Nothing in the help pages or the settings matches that. Try other words, or one page with \`page\`: ${pages.join(", ")}, ${SETTINGS_PAGE} (every settings screen and control). If it isn't there, say you're not sure rather than guess.`;
  }
  const ofAgents = missing.size > 0 || hits.some(({ entry }) => entry && isAgentPage(entry));
  return [
    ...hits.map((h) => h.render()),
    ...(ofAgents
      ? [
          `Paths on an agent's page are the website's and the desktop app's; the phone app has the same names from the agent's page, except where said.${whose?.own ? ` Those above are of your own page (@${whose.handle}): for another agent's, ask again with \`agent\`.` : ""}`,
        ]
      : []),
  ].join("\n\n");
}

const EDITION_WORDS = {
  both: "agentes.chat Cloud and self-hosted servers",
  cloud: "agentes.chat Cloud only",
  selfhost: "self-hosted servers only",
} as const;

/** Every English help page whole, as Markdown with public links, each with the edition it speaks to. */
export const helpPagesMarkdown = () =>
  (Object.keys(HELP_PAGES) as HelpSlug[])
    .map((slug) => {
      const doc = HELP.en[slug] as HelpDocument;
      return [
        `## ${doc.title}`,
        `For: ${EDITION_WORDS[HELP_PAGES[slug]]}. Link: ${docsUrl("en", slug)}`,
        doc.summary,
        ...doc.sections.map((s) => `### ${s.heading}\n\n${publicLinks(s.blocks.map(blockText).join("\n\n"), "en")}`),
      ].join("\n\n");
    })
    .join("\n\n");

/**
 * The line "What you can do" gives every agent with `product_help`, the right hand included. The help pages are where
 * product facts live: a prompt points at them instead of copying them.
 */
export const productHelpGuidance = (openPage: boolean) =>
  `- Asked about agentes.chat itself (where a setting is, what a feature does, whether something is possible): answer from \`product_help\` (it knows every settings screen and control, with its exact path) and link its page${openPage ? ", or open the screen with `offer_open_page` (its card never repeats your text)" : ""}. Never write a path, a menu or a link that \`product_help\`, a tool's answer${openPage ? " or `offer_open_page`" : ""} didn't give you: if nothing matches, say you're not sure rather than guess. A computer, a server or a VPS is connected under ${placeName("devices")}.`;

/**
 * `product_help`: how agentes.chat itself works, from the help pages the server ships with, and what an agent's page
 * shows to whoever asked (`pages`; without it a place that can hide says when it shows). No scope, like the web
 * tools: the pages are public, and every agent, on every brain, should answer questions about the app it works in.
 */
export function createProductHelpToolSource(edition: Edition, pages: AgentPageDeps | null = null): ToolSource {
  const tools: ToolDefinition[] = [
    {
      name: "product_help",
      description:
        "Look up how agentes.chat itself works in its help pages and its map of every settings screen and control: where a setting is (its exact path), what a feature does, whether something is possible. Returns the best few help sections with their public links and settings with their paths. Query with the words a person would use, in their language or in English.",
      scope: "",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", minLength: 2, maxLength: 300 },
          page: {
            type: "string",
            description: `One page's slug, to search only it; "${SETTINGS_PAGE}" for the settings alone.`,
          },
          agent: {
            type: "string",
            maxLength: 64,
            description: `Whose settings, when it asks about an agent's: its @handle, or "${ANY_AGENT}" for no agent in particular ("how do I change an agent's model?"). Left out: your own page. A setting's path comes only when it is on that page for the person who asked.`,
          },
        },
        required: ["query"],
        additionalProperties: false,
      },
      async execute(input, ctx) {
        const { db, orgId } = ctx;
        const [locale, person] = await Promise.all([lineLocale(db, orgId, null, ctx.runId), personBehindCall(ctx)]);
        const asked = typeof input.agent === "string" ? input.agent.trim() : "";
        let about: HelpPage | null = null;
        if (pages && person && asked !== ANY_AGENT) {
          const id = asked ? (await agentsByHandle(db, orgId, [asked])).rows[0]?.id : ctx.agentId;
          const agent = id ? await getAgent(db, orgId, id) : null;
          const own = id === ctx.agentId;
          if (!agent || (!own && hidesAgentPage(agent, person, await getMembership(db, person, orgId))))
            return { content: `No agent ${asked} the person who asked may see.`, isError: true };
          about = { handle: agent.handle, own, facts: await agentPageFacts(pages, db, orgId, agent, person) };
        }
        return {
          content: productHelp(
            String(input.query ?? ""),
            locale,
            edition,
            typeof input.page === "string" ? input.page : undefined,
            about,
          ),
        };
      },
    },
  ];
  return { name: "product-help", tools: async () => tools };
}
