import { describe, expect, test } from "bun:test";
import { foldTalk, TALK_LINE_CHARS, talksToAgent } from "../src/lib/agent-talk";

const AGENTS: Record<string, string> = { iris: "a-iris", theo: "a-theo" };
const agentOf = (handle: string) => AGENTS[handle];
const msg = (over: { type?: "agent" | "person"; id?: string; body?: string; meta?: Record<string, unknown> }) => ({
  author: { type: over.type ?? "agent", id: over.id ?? "a-iris" },
  body: over.body ?? "Pronto.",
  meta: over.meta ?? {},
});

const LONG = [
  "@Theo Olhei o servidor e o banco. Resumo: o pool do pgbouncer está esgotado desde o deploy do v2.41.",
  "",
  "**O que vi:**",
  "",
  "- Deploy do v2.41 às 18h02; na infra nada mudou.",
  "- O pool do pgbouncer está em 20 de 20 desde as 18h10 e não desce.",
  "- 312 conexões em espera no pico das 20h40; antes do deploy, nunca passou de 4.",
  "- A p95 do /checkout foi de 180 ms para 1,4 s; os outros endpoints estão normais.",
  "- CPU e memória do db-prod-1 estão em 35% e 52%, longe do limite.",
  "",
  "```sql",
  "SELECT client_addr, state FROM pg_stat_activity",
  "WHERE application_name = 'checkout';",
  "```",
  "",
  "Os 5 primeiros estão em idle in transaction há 41 a 47 min: é código que abre transação e não fecha.",
  "",
  "Reiniciar o pgbouncer alivia por umas horas, mas volta. A correção é no código do v2.41.",
].join("\n");

describe("talksToAgent", () => {
  test("a run another agent's message started (`toAgent`), or one the router brought in after it (`joined`)", () => {
    expect(talksToAgent(msg({ meta: { toAgent: "a-theo" } }), agentOf)).toBe(true);
    expect(talksToAgent(msg({ meta: { joined: true } }), agentOf)).toBe(true);
    // The report of work another agent handed it, copied to the person's conversation.
    expect(talksToAgent(msg({ meta: { handedReport: { fromMessageId: "m1" } } }), agentOf)).toBe(true);
    // Its own notice woke it: not another agent.
    expect(talksToAgent(msg({ meta: { toAgent: "a-iris" } }), agentOf)).toBe(false);
  });

  test("a message that opens by mentioning another agent; a mention further in, or of itself, isn't one", () => {
    expect(talksToAgent(msg({ body: "@Theo, achei o problema." }), agentOf)).toBe(true);
    expect(talksToAgent(msg({ body: "  @theo achei." }), agentOf)).toBe(true);
    expect(talksToAgent(msg({ body: "Pedi pra @theo ver o código." }), agentOf)).toBe(false);
    expect(talksToAgent(msg({ body: "@iris aqui." }), agentOf)).toBe(false);
    expect(talksToAgent(msg({ body: "@theoó aqui." }), agentOf)).toBe(false);
    expect(talksToAgent(msg({ body: "@walter pronto." }), agentOf)).toBe(false);
  });

  test("people's messages never fold", () => {
    const person = msg({ type: "person", id: "u1", body: "@Theo olha isso", meta: { toAgent: "a-theo" } });
    expect(talksToAgent(person, agentOf)).toBe(false);
  });
});

describe("foldTalk", () => {
  test("a short message stays whole", () => {
    expect(foldTalk("@Theo pronto, subi a correção.", TALK_LINE_CHARS.web)).toBeNull();
  });

  test("a long one: its first paragraph as written, and about how many lines more", () => {
    // "O que vi:" stays with the list it opens.
    const fold = foldTalk(LONG, TALK_LINE_CHARS.web);
    expect(fold?.lead).toBe(
      "@Theo Olhei o servidor e o banco. Resumo: o pool do pgbouncer está esgotado desde o deploy do v2.41.",
    );
    expect(fold?.more).toBeGreaterThanOrEqual(12);
  });

  test("a short first paragraph goes on into the prose and the list after it, about three lines in all", () => {
    const rest = ["", "Os recibos:", "", ...Array.from({ length: 14 }, (_, i) => `- Recibo ${i + 1}, enviado`)];
    const report = (after: string) => ["Saíram 11 dos 12.", "", after, ...rest].join("\n");
    const left = "Falta o de **junho**: o banco recusou a conta.";
    expect(foldTalk(report(left), TALK_LINE_CHARS.web)?.lead).toBe(`Saíram 11 dos 12.\n\n${left}`);
    expect(foldTalk(report("- Falta junho\n- Falta a nota\n- Enviado o resto"), TALK_LINE_CHARS.web)?.lead).toBe(
      "Saíram 11 dos 12.\n\n- Falta junho\n- Falta a nota",
    );
    // One that goes on past those lines is cut at a word, with no mark left open.
    const long = `**Falta o de junho, que o banco recusou** porque a conta do cliente mudou em maio, e ${"mais ".repeat(80)}`;
    const phone = foldTalk(report(long), TALK_LINE_CHARS.phone)?.lead;
    expect(phone).toBe(
      "Saíram 11 dos 12.\n\n**Falta o de junho, que o banco recusou** porque a conta do cliente mudou em maio…",
    );
    for (const mark of ["**", "__", "*", "_", "~~"]) {
      const marked = `${mark}Falta o de junho, que o banco recusou porque a conta do cliente mudou em maio e ninguém viu${mark}.`;
      const lead = foldTalk(report(marked), TALK_LINE_CHARS.phone)?.lead;
      expect(lead?.endsWith(` mudou em maio e${mark}…`)).toBe(true);
    }
  });

  test("what only opens the rest is hidden with it, but never leaves the fold with nothing or one short line", () => {
    const rest = Array.from({ length: 14 }, (_, i) => `- Recibo ${i + 1}, enviado`).join("\n");
    const phone = (start: string) => foldTalk(`${start}\n${rest}`, TALK_LINE_CHARS.phone)?.lead;
    expect(phone("Saíram 11 dos 12.\nFalta o de junho.\n\n**Os outros:**\n")).toBe(
      "Saíram 11 dos 12.\nFalta o de junho.",
    );
    const item =
      "- Reli os contratos das três lojas: o que muda em janeiro, o que vence em março e o que já dá para encerrar:";
    expect(phone(item)).toBe(item);
    expect(phone("- Um:\n- Dois:\n- Três:")).toBe("- Um:\n- Dois:\n- Três:");
    const second = "O de junho ficou, porque o banco recusou a conta do cliente. Os outros:";
    expect(phone(`Saíram 11 dos 12.\n\n${second}\n`)).toBe(`Saíram 11 dos 12.\n\n${second}`);
    // In the order it was written.
    expect(phone("- Resumo:\n\nSaíram 11 dos 12.\n")).toBe("- Resumo:\n\nSaíram 11 dos 12.\n\n- Recibo 1, enviado");
  });

  test("a cut never goes through a link, and counts the words it shows, not its address", () => {
    const rest = `\n\n${Array.from({ length: 14 }, (_, i) => `- Recibo ${i + 1}, enviado`).join("\n")}`;
    const phone = (after: string) => foldTalk(`Saíram 11 dos 12.\n\n${after}${rest}`, TALK_LINE_CHARS.phone)?.lead;
    const address = "https://example.com/recibos/2026/12/junho-que-voltou-do-banco";
    const more = "e ".repeat(80);
    expect(phone(`Falta junho: veja o [recibo](${address}), que o banco recusou, ${more}`)).toContain(
      `[recibo](${address}), que o banco recusou`,
    );
    expect(
      phone(
        `Falta o de junho, que o banco recusou, veja [o recibo que voltou e a conta nova dele](${address}) ${more}`,
      ),
    ).toBe("Saíram 11 dos 12.\n\nFalta o de junho, que o banco recusou, veja…");
    expect(
      phone(`Falta o de junho, que o banco recusou, veja **[o recibo que voltou e a conta nova dele](${address})**`),
    ).toBe("Saíram 11 dos 12.\n\nFalta o de junho, que o banco recusou, veja…");
    // An address with brackets, and asterisks that are code's own.
    const city = "[o recibo que voltou](https://example.com/Rio_(cidade))";
    expect(phone(`Falta o de junho, que o banco recusou, veja ${city} ${more}`)).toContain(city);
    const glob = "Falta junho. Reli `recibos/**/*.pdf` e o banco recusou, porque a conta do cliente mudou em maio.";
    expect(phone(glob)?.endsWith(" porque a conta do cliente…")).toBe(true);
    // An item that is one long link is shown whole, not as a bullet with nothing after it.
    const item = `- [O recibo de junho, que o banco recusou porque a conta mudou em maio, e a conta nova do cliente](${address})`;
    expect(phone(item)).toBe(`Saíram 11 dos 12.\n\n${item}`);
  });

  test("a short first paragraph stays alone before a heading, code or a table", () => {
    const list = Array.from({ length: 14 }, (_, i) => `- item ${i}`).join("\n");
    for (const after of ["## O que falta", "```\nSELECT 1;\n```", "| a | b |\n| --- | --- |\n| 1 | 2 |"])
      expect(foldTalk(`Saíram 11 dos 12.\n\n${after}\n\n${list}`, TALK_LINE_CHARS.web)?.lead).toBe("Saíram 11 dos 12.");
  });

  test("the same text folds sooner on a phone, with more lines behind", () => {
    const medium = [
      "@Theo O deploy do v2.41 foi às 18h02 e o pool está em 20 de 20 desde as 18h10, sem descer.",
      "",
      "As conexões presas são todas do checkout, em idle in transaction há mais de 40 minutos.",
      "",
      "Reiniciar alivia por umas horas; a correção é no código do v2.41, onde o carrinho abre conexão por item.",
      "",
      "CPU e memória do db-prod-1 estão em 35% e 52%, longe do limite, então o servidor não é o gargalo.",
      "",
      "Se quiser, eu acompanho o pool e aviso se passar de 18 de 20 antes da correção subir.",
    ].join("\n");
    expect(foldTalk(medium, TALK_LINE_CHARS.web)).toBeNull();
    const phone = foldTalk(medium, TALK_LINE_CHARS.phone);
    expect(phone?.lead.startsWith("@Theo O deploy")).toBe(true);
    expect(phone?.more).toBeGreaterThanOrEqual(4);
  });

  test("one huge paragraph: cut at a word, with an ellipsis", () => {
    const words = Array.from({ length: 400 }, (_, i) => `palavra${i}`).join(" ");
    const fold = foldTalk(words, TALK_LINE_CHARS.web);
    expect(fold?.lead.endsWith("…")).toBe(true);
    expect((fold?.lead.length ?? 0) <= 361).toBe(true);
    expect(fold?.lead.includes("palavra0 palavra1")).toBe(true);
  });

  test("opening with a heading or a list: the lines that say something; with code, the first line of prose", () => {
    const items = Array.from({ length: 14 }, (_, i) => `- item ${i}`);
    const list = ["- **Pool** em 20 de 20", ...items].join("\n");
    const first = "- **Pool** em 20 de 20\n- item 0\n- item 1";
    expect(foldTalk(list, TALK_LINE_CHARS.web)?.lead).toBe(first);
    expect(foldTalk(`## O banco\n\n${list}`, TALK_LINE_CHARS.web)?.lead).toBe(first);
    expect(foldTalk(`\`\`\`sql\nSELECT 1;\n\`\`\`\n\n${list}`, TALK_LINE_CHARS.web)?.lead).toBe("Pool em 20 de 20");
  });
});
