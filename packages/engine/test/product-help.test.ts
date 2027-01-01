import { afterEach, describe, expect, test } from "bun:test";
import { LOCAL_MCP_PROTOCOL, OWN_MCP_PROTOCOL } from "@agenteschat/adapters";
import { and, eq, schema } from "@agenteschat/db";
import { en, serverText } from "@agenteschat/i18n";
import { helpDocument } from "@agenteschat/i18n/help";
import { LOCALE_CODES } from "@agenteschat/i18n/locale";
import { type ModelRequest, systemText } from "@agenteschat/providers";
import {
  type Brain,
  type BrainTurn,
  createJobHandlers,
  createProductHelpToolSource,
  drainOutbox,
  IMPORT_LIMITS,
  insertMessage,
  MAIL_LIMITS,
  MAX_ACTIVE_ROUTINES,
  openPersonAgentDm,
  PRODUCT_TOUR,
  postPersonMessage,
  productHelp,
  productHelpGuidance,
  RIGHT_HAND,
  setAgentComputerTarget,
  type ToolContext,
} from "../src";
import { caches } from "../src/cache";
import { MAX_LINES } from "../src/routine-events";
import { addMember, type Fixture, setup } from "./fixtures";
import { pairMachine, RUNNER } from "./machine-fixtures";

let f: Fixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

const links = (answer: string) => [...answer.matchAll(/^Link: (\S+)$/gm)].map((m) => m[1]);

test("the tour names where roles, the Vault, the language and the theme are, by the settings' own names", () => {
  const { roles, vault, account, appearance } = en.settings.section;
  for (const place of [roles.toLowerCase(), `the ${vault}`, `language (${account})`, `theme (${appearance})`])
    expect(PRODUCT_TOUR).toContain(place);
});

describe("product_help: the help pages for agents", () => {
  test("the .agentes extension finds the package skill, including in Portuguese", () => {
    for (const edition of ["cloud", "selfhost"] as const) {
      const result = productHelp(".agentes", "pt-BR", edition);
      expect(links(result)[0]).toBe("https://agentes.chat/pt/docs/agent-packages#skill");
      expect(result).toContain("name: create-agent-package");
      expect(productHelp("manifest.json mcps", "en", edition, "agent-packages")).toContain("agents");
    }
  });
  test("finds the sections a question is about, with their public links, at most three", () => {
    const vps = productHelp("connect a VPS server", "en", "cloud");
    expect(links(vps)[0]).toBe("https://agentes.chat/docs/computers#web");
    expect(vps).toContain("**A server or VPS**");
    expect(links(vps).length).toBeLessThanOrEqual(3);
    // The person's language first, English beside it for a query in English.
    expect(links(productHelp("como trocar a conta de IA de um agente", "pt-BR", "cloud"))[0]).toBe(
      "https://agentes.chat/pt/docs/ai-plans#switch",
    );
    expect(links(productHelp("Devin one sign-in per agent", "pt-BR", "cloud"))).toContain(
      "https://agentes.chat/docs/ai-plans#per-agent",
    );
  });

  test("a refund, past payments and a plan with no workspace left are answered with the payments page", () => {
    const asked = {
      en: [
        "how do I get a refund",
        "I want my money back",
        "see my payments",
        "cancel the plan of a deleted workspace",
      ],
      "pt-BR": [
        "quero reembolso",
        "quero meu dinheiro de volta",
        "ver meus pagamentos",
        "cancelar o plano de um workspace apagado",
      ],
    };
    for (const [locale, questions] of Object.entries(asked) as [keyof typeof asked, string[]][])
      for (const question of questions)
        expect({ question, answer: productHelp(question, locale, "cloud") }).toEqual({
          question,
          answer: expect.stringContaining(
            `https://billing.agentes.chat/${locale === "pt-BR" ? "reembolso, " : "refund, "}`,
          ),
        });
  });

  test("how to share a personal skill and how to ask for a team skill in chat", () => {
    const pt = productHelp("como compartilhar minha skill pessoal com o time pelo chat?", "pt-BR", "cloud");
    expect(links(pt)[0]).toBe("https://agentes.chat/pt/docs/overview#skills");
    expect(pt).toContain("Todo o time");
    const en = productHelp("create a team skill in chat", "en", "selfhost");
    expect(links(en)[0]).toBe("https://agentes.chat/docs/overview#skills");
    expect(en).toContain("Just me");
  });

  test("where departments are managed and how duplicates are merged, in Portuguese and English", () => {
    expect(links(productHelp("onde ficam os setores? tem setor duplicado", "pt-BR", "cloud"))[0]).toBe(
      "https://agentes.chat/pt/docs/overview#sectors",
    );
    expect(links(productHelp("merge two duplicate departments", "en", "selfhost"))[0]).toBe(
      "https://agentes.chat/docs/overview#sectors",
    );
  });

  test("agents under a heading per department, deleting a workspace, a hold and shared limits each have their section", () => {
    const first = (query: string) => links(productHelp(query, "en", "cloud"))[0];
    expect(productHelp("agents under a heading per department in the sidebar", "en", "cloud")).toContain("**Apart**");
    expect(first("delete a workspace")).toBe("https://agentes.chat/docs/overview#delete-workspace");
    expect(first("the workspace is on hold")).toBe("https://agentes.chat/docs/overview#hold");
    expect(first("limits the whole workspace shares")).toBe("https://agentes.chat/docs/overview#shared-limits");
  });

  test("listing agents by department is said for a personal workspace too, by its setting's name, in every language", () => {
    for (const code of LOCALE_CODES) {
      const page = JSON.stringify(helpDocument("overview", code));
      const setting = `${serverText(code, "settings.title")}\u00a0›\u00a0${serverText(code, "settings.section.appearance")}`;
      expect({ code, says: page.includes(`**${setting}**`) }).toEqual({ code, says: true });
    }
  });

  test("the numbers the help and the settings say are the code's, in every language", () => {
    const digits = (text: string) => text.replace(/(\d)[.,\s\u00a0\u202f](?=\d{3})/g, "$1");
    for (const code of LOCALE_CODES) {
      const shared = digits(
        JSON.stringify(helpDocument("overview", code).sections.find((s) => s.id === "shared-limits")),
      );
      const { sentByWorkspace, newPeopleByWorkspace, sentByAgent, newPeopleByAgent } = MAIL_LIMITS;
      const numbers = [sentByWorkspace, newPeopleByWorkspace, sentByAgent, newPeopleByAgent, MAX_ACTIVE_ROUTINES];
      expect({ code, missing: numbers.filter((n) => !new RegExp(`\\b${n}(?!\\d)`).test(shared)) }).toEqual({
        code,
        missing: [],
      });
      const exported = digits(JSON.stringify(helpDocument("import", code).sections.find((s) => s.id === "export")));
      expect({ code, notes: exported.includes(String(IMPORT_LIMITS.notes)) }).toEqual({ code, notes: true });
      for (const key of ["routines.webhook.groupByHelp", "routines.webhook.groupByOn"])
        expect({ code, key, lines: serverText(code, key).includes(String(MAX_LINES)) }).toEqual({
          code,
          key,
          lines: true,
        });
    }
  });

  test("a page keeps the search to it, and links between pages become public addresses", () => {
    const answer = productHelp("Devin sign-in per agent", "en", "cloud", "ai-plans");
    expect(links(answer).every((l) => l?.startsWith("https://agentes.chat/docs/ai-plans#"))).toBe(true);
    expect(answer).toContain("(https://agentes.chat/docs/workspace-computer)");
    expect(answer).not.toContain("](/help/");
  });

  test("only the pages of the server's edition", () => {
    const cloud = links(productHelp("install the server with Docker", "en", "cloud"));
    expect(cloud.some((l) => l?.includes("/install-on-a-server"))).toBe(false);
    expect(links(productHelp("install the server with Docker", "en", "selfhost"))[0]).toContain("/install-on-a-server");
    expect(links(productHelp("workspace computer", "en", "selfhost", "workspace-computer"))).not.toContain(
      "https://agentes.chat/docs/workspace-computer",
    );
  });

  test("a setting's exact path, its choices and the page that opens it, from the settings map", () => {
    const pt = productHelp("como coloco os agentes em seções separadas na barra lateral?", "pt-BR", "cloud");
    expect(pt).toContain("## Configurações › Aparência › Barra lateral › Agentes na lista");
    expect(pt).toContain("Choices: Com as pessoas · Separados");
    expect(pt).toContain('`offer_open_page` page "appearance"');
    const theme = productHelp("dark theme", "en", "selfhost", "settings");
    expect(theme).toContain("## Settings › Appearance › On this device › Theme\nChoices: System · Light · Dark");
    expect(links(theme)).toEqual([]);
    // Who may, and a personal workspace's own words for its sections.
    const gifs = productHelp("agents send GIFs and stickers on their own", "en", "cloud", "settings");
    expect(gifs).toContain("Needs the permission: configure.");
    expect(gifs).toContain("In a personal workspace: Settings › About you ›");
    // An agent's page: under its card, and who may change it.
    const costly = productHelp("ask before costly work", "en", "cloud", "settings");
    expect(costly).toContain("## Agent page › Settings › Work nobody asked for › Ask before costly work");
    expect(costly).toContain("Needs: the agent's owner, one of its editors, or the permission manage_agents.");
  });

  /** What people ask most, by the place that answers it (its label keys, from the first a person opens). */
  const ASKED: [string[], string, string, string][] = [
    [
      ["shell.settings", "settings.section.appearance", "settings.sounds.title"],
      "How do I turn off sounds?",
      "Como desligo os sons?",
      "Wie schalte ich die Töne aus?",
    ],
    [
      ["shell.settings", "settings.section.appearance", "settings.account.device", "shell.theme"],
      "Is there a dark mode?",
      "Tem modo escuro?",
      "Gibt es ein dunkles Design?",
    ],
    [
      ["shell.settings", "settings.section.appearance", "settings.account.device", "shell.darkTone"],
      "How do I make the dark theme black?",
      "Como deixo o tema escuro preto?",
      "Wie mache ich das dunkle Design schwarz?",
    ],
    [
      ["shell.settings", "settings.section.account", "shell.language"],
      "How do I change the language?",
      "Como mudo o idioma?",
      "Wie ändere ich die Sprache?",
    ],
    [
      ["shell.settings", "settings.section.account", "shell.profileTitle", "shell.timezone"],
      "Where do I change my time zone?",
      "Onde mudo meu fuso horário?",
      "Wo ändere ich meine Zeitzone?",
    ],
    [
      ["shell.settings", "settings.section.account", "shell.addPassword"],
      "How do I change my password?",
      "Como troco minha senha?",
      "Wie ändere ich mein Passwort?",
    ],
    [
      ["shell.settings", "settings.section.account", "shell.profileTitle", "auth.yourName"],
      "Where do I change my name?",
      "Onde mudo meu nome?",
      "Wo ändere ich meinen Namen?",
    ],
    [
      [
        "shell.settings",
        "settings.section.appearance",
        "settings.account.chat.title",
        "settings.account.chat.textSize",
      ],
      "Can I make the text bigger?",
      "Dá para aumentar o texto?",
      "Kann ich den Text größer machen?",
    ],
    [
      ["shell.settings", "settings.section.account", "settings.section.notifications"],
      "How do I turn off notifications?",
      "Como desligo as notificações?",
      "Wie schalte ich Benachrichtigungen aus?",
    ],
    [
      [
        "shell.settings",
        "settings.section.appearance",
        "settings.account.chat.title",
        "settings.account.chat.wallpaper.title",
      ],
      "How do I change the chat background?",
      "Como mudo o fundo da conversa?",
      "Wie ändere ich den Hintergrund der Unterhaltung?",
    ],
    [
      ["shell.settings", "settings.section.membersPersonal", "members.inviteTitle"],
      "How do I invite people?",
      "Como convido pessoas?",
      "Kann ich Personen einladen?",
    ],
    [
      ["shell.settings", "settings.section.account", "deleteAccount.menu"],
      "How do I delete my account?",
      "Como apago minha conta?",
      "Wie lösche ich mein Konto?",
    ],
    [
      ["shell.settings", "settings.group.org", "deleteOrg.card.title"],
      "How do I delete the workspace?",
      "Como apago o workspace?",
      "Wie lösche ich den Workspace?",
    ],
    [
      ["shell.settings", "settings.group.org", "orgLogo.label"],
      "How do I change the workspace logo?",
      "Como mudo o logo do workspace?",
      "Wie ändere ich das Logo des Workspace?",
    ],
    [
      ["shell.settings", "settings.group.org", "settings.name"],
      "Where do I change the workspace's name?",
      "Onde mudo o nome do workspace?",
      "Wo ändere ich den Namen des Workspace?",
    ],
    [
      ["shell.settings", "settings.section.devices", "devices.connectComputer"],
      "How do I connect a computer?",
      "Como conecto um computador?",
      "Wie verbinde ich einen Computer?",
    ],
    [
      ["palette.agentPage", "agentPage.tabs.overview", "agent.howWorks", "agentPage.work.brain.planModel"],
      "How do I change an agent's model?",
      "Como troco o modelo de um agente?",
      "Wie ändere ich das Modell eines Agenten?",
    ],
    [
      ["palette.agentPage", "agentPage.tabs.settings", "agentPage.settings.budget", "newAgent.budget"],
      "Where do I set an agent's monthly budget?",
      "Onde defino o orçamento mensal de um agente?",
      "Wo lege ich das Monatsbudget eines Agenten fest?",
    ],
    [
      ["palette.agentPage", "agentPage.tabs.overview", "agentPage.ficha.with", "audience.section"],
      "Who can talk to an agent?",
      "Quem pode falar com um agente?",
      "Wer darf mit einem Agenten schreiben?",
    ],
    [
      ["taskManager.title", "taskManager.pause.button"],
      "Who can pause all agents?",
      "Quem pode pausar todos os agentes?",
      "Wer kann alle Agenten pausieren?",
    ],
    [
      ["contextMenu.label", "contextMenu.edit"],
      "How do I edit a message?",
      "Como edito uma mensagem?",
      "Wie bearbeite ich eine Nachricht?",
    ],
    [
      ["shell.sidebarMenu.channelSettings", "channel.settingsNav.permissions", "newChannel.visibility"],
      "How do I change who sees a channel?",
      "Como mudo quem vê um canal?",
      "Wie ändere ich, wer einen Kanal sieht?",
    ],
    [
      ["shell.settings", "settings.section.billing"],
      "Where do I change my plan?",
      "Onde mudo meu plano?",
      "Wo ändere ich meinen Tarif?",
    ],
  ];

  test.each(ASKED)("%p comes first for the plain question, in English, Portuguese and German", (path, ...asked) => {
    for (const [i, locale] of (["en", "pt-BR", "de"] as const).entries()) {
      const place = path.map((k) => serverText(locale, k).replace(/\{\{\s*\w+\s*\}\}/g, "…")).join(" › ");
      const question = asked[i] as string;
      for (const page of [undefined, "settings"])
        expect({ question, first: productHelp(question, locale, "cloud", page).split("\n")[0] }).toEqual({
          question,
          first: `## ${place}`,
        });
    }
  });

  test("a setting reads as the person's own screen, whatever language it was asked in", () => {
    expect(productHelp("turn off sounds", "de", "cloud", "settings")).toStartWith(
      "## Einstellungen › Darstellung › Töne",
    );
    const pause = productHelp("who can pause all agents", "en", "cloud", "settings");
    expect(pause).toContain("Needs the permission: administrator.");
    expect(pause).toContain('`offer_open_page` page "task_manager"');
  });

  test("a setting of the other edition is never answered", () => {
    expect(productHelp("voice messages speech to text key", "en", "cloud", "settings")).not.toContain(
      "Settings › Workspace › Voice",
    );
    expect(productHelp("voice messages speech to text key", "en", "selfhost", "settings")).toContain(
      "Settings › Workspace › Voice",
    );
  });

  test("nothing found: it lists the pages and says not to guess", () => {
    const answer = productHelp("zzzz qqqq", "en", "cloud");
    expect(links(answer)).toEqual([]);
    expect(answer).toContain("ai-plans (AI plans and accounts)");
    expect(answer).not.toContain("install-on-a-server");
    expect(answer).toContain("say you're not sure rather than guess");
  });

  test("the tool answers in the language of the person behind the run", async () => {
    const fx = await setup({ toolSources: [createProductHelpToolSource("selfhost")] });
    f = fx;
    await fx.db.update(schema.users).set({ locale: "pt-BR" }).where(eq(schema.users.id, fx.owner.id));
    const msg = await insertMessage(fx.db, {
      orgId: fx.org.id,
      channelId: fx.general.id,
      author: { type: "person", userId: fx.owner.id },
      body: "@dev onde conecto um servidor?",
    });
    const [run] = await fx.db
      .insert(schema.agentRuns)
      .values({
        orgId: fx.org.id,
        agentId: fx.agent.id,
        channelId: fx.general.id,
        threadRootId: msg.id,
        triggerMessageId: msg.id,
        trigger: "mention",
        hop: 1,
        status: "running",
      })
      .returning();
    if (!run) throw new Error("no run");
    const ctx: ToolContext = {
      db: fx.db,
      orgId: fx.org.id,
      agentId: fx.agent.id,
      runId: run.id,
      channelId: fx.general.id,
      threadRootId: msg.id,
      triggerMessageId: msg.id,
    };
    const r = await fx.tools?.invoke(ctx, {
      toolUseId: "tu_help",
      name: "product_help",
      input: { query: "conectar servidor VPS" },
    });
    if (r?.type !== "result") throw new Error(`expected a result, got ${r?.type}`);
    expect(links(r.output.content)[0]).toBe("https://agentes.chat/pt/docs/computers#web");
  });

  test("the prompt's line points at the tool, offers the screen only with its tool, and names where a VPS goes", () => {
    expect(productHelpGuidance(true)).toContain("`offer_open_page`");
    expect(productHelpGuidance(false)).not.toContain("offer_open_page");
    expect(productHelpGuidance(false)).toContain("a server or a VPS is connected under Settings › Devices");
  });

  test("the overview page answers where a screen or a setting is, in the person's language", () => {
    expect(links(productHelp("where are the Vault passwords", "en", "cloud"))).toContain(
      "https://agentes.chat/docs/overview#settings",
    );
    expect(links(productHelp("onde vejo as rotinas", "pt-BR", "selfhost"))).toContain(
      "https://agentes.chat/pt/docs/overview#where",
    );
  });
});

describe("a place on an agent's page is said only when it is there", () => {
  const TOOLS = en.agentPage.toolServers.title.replace("{{machine}}", "…");
  const SWITCH = en.agentPage.computer.ownMcp.title;
  const ADD = en.agentPage.toolServers.add;

  const world = async () => {
    const fx = await setup({
      rightHand: true,
      toolSources: [createProductHelpToolSource("selfhost", { picksComputers: true })],
    });
    f = fx;
    await fx.db.update(schema.users).set({ locale: "en" });
    const [lodi] = await fx.db.select().from(schema.agents).where(eq(schema.agents.builtin, RIGHT_HAND));
    if (!lodi) throw new Error("no right hand");
    /** What `agent` hears asking for the person, and the paths of it. */
    const ask = async (query: string, input: Record<string, unknown> = {}, agent = lodi, person = fx.owner.id) => {
      const channelId = (await openPersonAgentDm(fx.db, fx.org.id, person, agent.id)).id;
      const msg = await insertMessage(fx.db, {
        orgId: fx.org.id,
        channelId,
        author: { type: "person", userId: person },
        body: query,
      });
      const at = { orgId: fx.org.id, agentId: agent.id, channelId, threadRootId: msg.id, triggerMessageId: msg.id };
      const [run] = await fx.db
        .insert(schema.agentRuns)
        .values({ ...at, trigger: "dm", hop: 1, status: "running" })
        .returning();
      const r = await fx.tools?.invoke({ db: fx.db, ...at, runId: run?.id ?? "" } as ToolContext, {
        toolUseId: "tu_help",
        name: "product_help",
        input: { query, page: "settings", ...input },
      });
      if (r?.type !== "result") throw new Error(`expected a result, got ${r?.type}`);
      const text = r.output.content;
      return { text, paths: [...text.matchAll(/^## (.* › .*)$/gm)].map((m) => m[1] as string) };
    };
    /** The owner's agent on their computer, whose program lists its servers. */
    const on = async () => {
      const deps = { db: fx.db, pubsub: fx.pubsub };
      const pc = await pairMachine(deps, fx.owner.id, fx.org.id, {
        name: "Studio",
        ...RUNNER,
        protocol: LOCAL_MCP_PROTOCOL,
      });
      await setAgentComputerTarget(deps, fx.owner.id, fx.org.id, fx.agent.id, pc.machineId);
      caches.agents.clear();
    };
    return { fx, lodi, ask, on };
  };

  test("the right hand never gets the path to a switch its page hasn't", async () => {
    const { fx, lodi, ask } = await world();
    const bia = await addMember(fx.db, fx.org.id, "member", "bia");
    await fx.db.update(schema.users).set({ locale: "en" });
    for (const person of [fx.owner.id, bia.id])
      for (const query of ["where do I turn on your tool servers?", "use your MCP servers", "add a tool server"]) {
        const { text, paths } = await ask(query, {}, lodi, person);
        for (const row of [TOOLS, SWITCH, ADD]) expect(paths.join("\n")).not.toContain(row);
        expect(text).toContain("Not on @lodi's page for this person");
        // The row is nobody's there: never kept from them by a right someone else has.
        expect(text).not.toContain("It shows only to the agent's owner");
        expect(text).toContain("Where it thinks for this person now it has none");
      }
  });

  test("asked how to change its instructions, the right hand leads with the person's own and says whose the others are", async () => {
    const { fx, lodi, ask } = await world();
    const bia = await addMember(fx.db, fx.org.id, "member", "bia");
    for (const [locale, query] of [
      ["en", "how do I change your instructions?"],
      ["pt-BR", "como mudo as suas instruções?"],
      ["de", "Wie ändere ich deine Anweisungen?"],
    ] as const) {
      await fx.db.update(schema.users).set({ locale });
      const mine = serverText(locale, "rightHand.instructions.mine");
      const tab = serverText(locale, "agentPage.tabs.instructions");
      for (const person of [fx.owner.id, bia.id]) {
        const { text, paths } = await ask(query, {}, lodi, person);
        expect(paths[0]).toEndWith(` › ${mine}`);
        expect(paths.some((p) => p.includes(` › ${tab}`))).toBe(true);
        expect(text).toContain("everybody may write them, administrators or not");
        expect(text).toContain("Needs: an administrator of the workspace.");
        expect(text).not.toContain("manage_agents");
      }
    }
  });

  test("asked how to change an ordinary agent's instructions, product_help leads with that agent's page and names none of the right hand's", async () => {
    const { fx, ask } = await world();
    for (const [locale, own, its] of [
      ["en", "how do I change your instructions?", "how do I change this agent's instructions?"],
      ["pt-BR", "como mudo as suas instruções?", "como mudo as instruções desse agente?"],
      ["de", "Wie ändere ich deine Anweisungen?", "Wie ändere ich die Anweisungen dieses Agenten?"],
    ] as const) {
      await fx.db.update(schema.users).set({ locale });
      for (const { text, paths } of [
        await ask(own, {}, fx.agent),
        await ask(its, { agent: "@dev" }),
        await ask("how do I change an agent's instructions?", { agent: "any" }),
      ]) {
        expect(paths[0]).toContain(` › ${serverText(locale, "agentPage.tabs.instructions")}`);
        for (const row of ["rightHand.instructions.mine", "rightHand.instructions.everyone"])
          expect(paths.filter((p) => p.endsWith(` › ${serverText(locale, row)}`))).toEqual([]);
        expect(text).toContain("Needs: the agent's owner, one of its editors");
        // The card's help line there, not the one it has on the right hand's page.
        expect(text).toContain(serverText(locale, "agent.instructionsHelp").replace(/\{\{\w+\}\}/g, "…"));
        expect(text).not.toContain(serverText(locale, "rightHand.instructions.everyoneNote").split("}}")[1] as string);
      }
    }
  });

  test("asked for the rules a person gave it, the right hand answers with their own instructions", async () => {
    const { fx, lodi, ask } = await world();
    const bia = await addMember(fx.db, fx.org.id, "member", "bia");
    for (const [locale, query] of [
      ["en", "where are the rules I gave you?"],
      ["en", "rules people gave"],
      ["pt-BR", "onde estão as regras que eu te dei?"],
      ["de", "Wo sind die Regeln, die ich dir gegeben habe?"],
    ] as const) {
      await fx.db.update(schema.users).set({ locale });
      for (const person of [fx.owner.id, bia.id]) {
        const { text, paths } = await ask(query, {}, lodi, person);
        expect(paths[0]).toEndWith(` › ${serverText(locale, "rightHand.instructions.mine")}`);
        expect(text).not.toContain(serverText(locale, "agentPage.memory.rulesNote"));
      }
    }
    // Another agent's stay in its Memory.
    await fx.db.update(schema.users).set({ locale: "en" });
    const { paths } = await ask("rules people gave", { agent: fx.agent.handle });
    expect(paths[0]).toEndWith(` › ${en.agentPage.memory.rules}`);
  });

  test("the right hand's own row is for who has servers there, and says nothing of another agent's", async () => {
    const { fx, lodi, ask, on } = await world();
    await on();
    const machineId = (await fx.db.select().from(schema.machines))[0]?.id ?? "";
    const mcpServers = [{ name: "notes", type: "stdio" as const }];
    await fx.db
      .update(schema.machines)
      .set({ protocol: RUNNER.protocol, executors: { claude: { version: "2.1.0", mcpServers } } });
    await fx.db
      .insert(schema.rightHandBrains)
      .values({ orgId: fx.org.id, userId: fx.owner.id, brain: "claude_code", machineId });
    const bia = await addMember(fx.db, fx.org.id, "member", "bia");
    await fx.db.update(schema.users).set({ locale: "en" });
    const row = `Right hand › Settings › ${TOOLS}`;
    const his = await ask("where do I turn on your tool servers?");
    expect(his.paths).toContain(row);
    for (const gone of [SWITCH, ADD]) expect(his.paths.join("\n")).not.toContain(gone);
    expect(his.text).not.toMatch(/Not on @lodi's page.*Tool servers/);
    const hers = await ask("where do I turn on your tool servers?", {}, lodi, bia.id);
    expect(hers.paths).not.toContain(row);
    expect(hers.text).toContain("uses its person's tool servers by itself");
    const dev = await ask("tool servers", { agent: "@dev" }, undefined, bia.id);
    expect(dev.paths.join("\n")).not.toContain(TOOLS);
  });

  test("another agent's page, by its computer: none, one whose program is current, one that is old", async () => {
    const { fx, ask, on } = await world();
    const about = () => ask("use your MCP servers, tool servers", { agent: "@dev" });
    expect((await about()).paths.join("\n")).not.toContain(TOOLS);
    await on();
    const now = (await about()).paths.join("\n");
    expect(now).toContain(`Agent page › Apps › ${TOOLS}`);
    expect(now).not.toContain(SWITCH);
    await fx.db.update(schema.machines).set({ protocol: OWN_MCP_PROTOCOL });
    const old = (await about()).paths.join("\n");
    expect(old).toContain(`${TOOLS} › ${SWITCH}`);
    expect(old).not.toContain(ADD);
  });

  test("a member hears of no row that only the agent's owner has, nor of an agent they may not see", async () => {
    const { fx, ask, on } = await world();
    await on();
    const bia = await addMember(fx.db, fx.org.id, "member", "bia");
    await fx.db.update(schema.users).set({ locale: "en" });
    const dev = { agent: "@dev" };
    const hers = await ask("tool servers", dev, undefined, bia.id);
    expect(hers.paths.join("\n")).not.toContain(TOOLS);
    await fx.db.update(schema.agents).set({ audienceMode: "owner" }).where(eq(schema.agents.id, fx.agent.id));
    caches.agents.clear();
    expect((await ask("tool servers", dev, undefined, bia.id)).text).toBe(
      "No agent @dev the person who asked may see.",
    );
  });

  test("whoever its page opens for hears of it, though it answers only its owner", async () => {
    const { fx, ask } = await world();
    const [admin, editor] = [
      await addMember(fx.db, fx.org.id, "admin", "ana"),
      await addMember(fx.db, fx.org.id, "member", "eva"),
    ];
    await fx.db.update(schema.users).set({ locale: "en" });
    await fx.db
      .update(schema.agents)
      .set({ audienceMode: "owner", editorUserIds: [editor.id] })
      .where(eq(schema.agents.id, fx.agent.id));
    caches.agents.clear();
    const dev = { agent: "@dev" };
    expect((await ask("how do I change its model?", dev, undefined, admin.id)).paths.join("\n")).toContain(
      "Agent page › Overview › How … works › Model",
    );
    const { text, paths } = await ask("model, instructions, avoid", dev, undefined, editor.id);
    expect(paths.join("\n")).toContain("Agent page › Instructions");
    expect(text).toContain("On @dev's page.");
  });

  test("adding an app: for who manages it, or who has a mailbox of their own it doesn't use yet", async () => {
    const { fx, ask } = await world();
    const bia = await addMember(fx.db, fx.org.id, "member", "bia");
    await fx.db.update(schema.users).set({ locale: "en" });
    await fx.db.update(schema.agents).set({ ownerUserId: bia.id }).where(eq(schema.agents.id, fx.agent.id));
    caches.agents.clear();
    const adds = async (person: string) => {
      const { text, paths } = await ask("where do I add an app to the agent?", { agent: "@dev" }, undefined, person);
      const path = paths.some((p) => p.startsWith("Agent page › Apps") && p.endsWith("Add an app"));
      expect(text.includes("Not on @dev's page for this person: Add an app")).toBe(!path);
      return path;
    };
    expect(await adds(fx.owner.id)).toBe(true);
    expect(await adds(bia.id)).toBe(false);
    await fx.db
      .insert(schema.mailAccounts)
      .values({ orgId: fx.org.id, provider: "imap", via: "imap", createdByUserId: bia.id });
    expect(await adds(bia.id)).toBe(true);
  });

  test("a place that is there isn't also said missing under the same name", async () => {
    const { ask } = await world();
    for (const page of ["settings", undefined]) {
      const { text, paths } = await ask("where do I pick the computer you work on?", { page });
      expect(paths).toContain("Right hand › Settings › Computer");
      expect(text).not.toMatch(/Not on @lodi's page.*Computer/);
      expect(text).not.toContain("Settings › Right hand");
    }
    // The right hand's own row of that name is no answer about another agent.
    const other = await ask("which computer does it work on?", { agent: "@dev" });
    expect(other.text).toMatch(/On @dev's page|Not on @dev's page.*Computer/);
  });

  test("about no agent in particular: the path, and whom it shows for", async () => {
    const { ask } = await world();
    const { text, paths } = await ask("tool servers", { agent: "any" });
    expect(paths.join("\n")).toContain(TOOLS);
    expect(text).toContain("and for an agent on a computer a person connected");
    const model = await ask("How do I change an agent's model?", { agent: "any" });
    expect(model.paths[0]).toBe("Agent page › Overview › How … works › Model");
  });
});

describe("every agent knows the app it works in", () => {
  /** Asks for the help pages once, then answers. */
  const lookUp = (req: ModelRequest) =>
    JSON.stringify(req.messages.at(-1)?.content).includes("tool_result")
      ? { chunks: ["In Settings › Vault."] }
      : { chunks: [], toolUses: [{ name: "product_help", input: { query: "Vault passwords" } }] };

  const ask = (fx: Fixture, channelId: string, body: string) =>
    postPersonMessage({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id, channelId, { body });

  test("an API agent and the right hand: the product in the prompt, the help pages as a tool even with no scopes", async () => {
    const fx = await setup({ rightHand: true, reply: lookUp, toolSources: [createProductHelpToolSource("cloud")] });
    f = fx;
    // No scope at all: the help pages are public, so taking every scope away keeps them.
    await fx.db.delete(schema.agentScopes).where(eq(schema.agentScopes.orgId, fx.org.id));
    const [lodi] = await fx.db
      .select()
      .from(schema.agents)
      .where(and(eq(schema.agents.orgId, fx.org.id), eq(schema.agents.builtin, RIGHT_HAND)));
    if (!lodi) throw new Error("no right hand");
    await ask(fx, fx.general.id, "@dev where do I keep the passwords?");
    await ask(fx, (await openPersonAgentDm(fx.db, fx.org.id, fx.owner.id, lodi.id)).id, "where do I keep passwords?");
    await drainOutbox(fx.db, fx.handlers);
    const firsts = fx.provider.calls.filter((c) => !JSON.stringify(c.request.messages).includes("tool_result"));
    const answers = fx.provider.calls.filter((c) =>
      JSON.stringify(c.request.messages.at(-1)?.content).includes("tool_result"),
    );
    expect(firsts).toHaveLength(2);
    expect(answers).toHaveLength(2);
    for (const call of firsts) {
      expect(systemText(call.request.system)).toContain(
        `on agentes.chat, a workspace where people and AI agents work together. ${PRODUCT_TOUR}`,
      );
      expect(systemText(call.request.system)).toContain("answer from `product_help`");
      expect(call.request.tools?.map((t) => t.name)).toContain("product_help");
    }
    for (const call of answers)
      expect(JSON.stringify(call.request.messages.at(-1)?.content)).toContain(
        "https://agentes.chat/docs/overview#settings",
      );
  });

  test("a computer brain: the same product in its system text, and the help pages among its tools", async () => {
    const fx = await setup({ toolSources: [createProductHelpToolSource("selfhost")] });
    f = fx;
    await fx.db.delete(schema.agentScopes).where(eq(schema.agentScopes.orgId, fx.org.id));
    const seen: { system: string; tools: string[] }[] = [];
    const brain: Brain = {
      kind: "claude_code",
      async *run(turn: BrainTurn) {
        seen.push({ system: turn.system, tools: turn.tools.map((t) => t.name) });
        yield { type: "done", text: "Settings › Vault." };
      },
    };
    await ask(fx, fx.general.id, "@dev where do I keep the passwords?");
    await drainOutbox(fx.db, createJobHandlers({ ...fx.jobDeps, brains: { model: () => brain } }));
    expect(seen[0]?.system).toContain(PRODUCT_TOUR);
    expect(seen[0]?.tools).toContain("product_help");
  });
});
