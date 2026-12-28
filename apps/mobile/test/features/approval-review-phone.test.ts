import { describe, expect, test } from "bun:test";
import { approvalPhase, PHASE_STATUS } from "@agenteschat/client/lib/approval-card";
import { askKindWords } from "@agenteschat/client/lib/approval-words";
import { approvalDoingLine } from "../../src/features/activity/logic";
import { approvalAsksMe } from "../../src/features/chat/logic";
import { approval, translator } from "./fixtures";

describe("the phone's request, read in the order it is decided (ADR 0273)", () => {
  test("Atividade says what the agent wants to do: its name on line 1, the action under it, the sentence read aloud", async () => {
    const pt = await translator("pt-BR");
    expect(approvalDoingLine(pt, "Ada", "atualizar a descrição do PR #128", "pt-BR")).toEqual({
      title: "Ada",
      action: "Quer atualizar a descrição do PR #128",
      whole: "Ada quer atualizar a descrição do PR #128",
    });
    const en = await translator("en");
    expect(approvalDoingLine(en, "Ada", "merge PR #42", "en")).toEqual({
      title: "Ada",
      action: "Wants to merge PR #42",
      whole: "Ada wants to merge PR #42",
    });
    // Its name not known yet: what it wants still reads as a sentence.
    expect(approvalDoingLine(pt, "", "juntar o PR #42", "pt-BR").whole).toBe("Quer juntar o PR #42");
  });

  test("only an approval addressed to me asks for my approval", async () => {
    const t = await translator("pt-BR");
    const request = approval({ id: "merge", canDecide: true });
    expect(askKindWords(t, "approval", approvalAsksMe(request))).toBe("Pede sua aprovação");
    expect(askKindWords(t, "approval", approvalAsksMe(request, true))).toBe("Pede aprovação");
    expect(askKindWords(t, "approval", approvalAsksMe({ canDecide: false }))).toBe("Pede aprovação");
  });

  test("the phases the web and the phone read a request by live in the client, one word each", () => {
    expect(approvalPhase(approval({ id: "p" }))).toBe("waiting");
    const now = Date.now();
    const refused = approval({ id: "r", status: "refused", decidedAt: new Date(now).toISOString() });
    expect(approvalPhase(refused, now)).toBe("refused");
    const ran = approval({ id: "a", status: "approved", decidedAt: new Date(now).toISOString(), executedAt: "x" });
    expect(PHASE_STATUS[approvalPhase(ran, now) as Exclude<ReturnType<typeof approvalPhase>, "waiting">]).toBe(
      "approved",
    );
  });
});
