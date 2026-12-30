import { afterEach, describe, expect, test } from "bun:test";
import {
  createWikiFolder,
  createWikiPage,
  deleteWikiPages,
  followWikiFolder,
  getWikiPage,
  listWikiFolders,
  listWikiPages,
  moveWikiFolder,
  moveWikiPages,
  restoreWikiPages,
  setWikiFolderAudience,
  setWikiPageAudience,
  setWikiPageLock,
  setWikiPagesAudience,
  type WikiActor,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const person = (userId: string): WikiActor => ({ type: "person", userId });
const deps = () => ({ db: f.db, pubsub: f.pubsub, search: f.context });
const code = (e: unknown) => (e as { code?: string }).code;
const page = (title: string, folder = "") =>
  createWikiPage(deps(), person(f.owner.id), f.org.id, { title, folder, body: "" });
const places = async (userId = f.owner.id) =>
  Object.fromEntries((await listWikiPages(f.db, person(userId), f.org.id)).map((p) => [p.title, p.folder]));
const folders = async (userId = f.owner.id) => (await listWikiFolders(f.db, userId, f.org.id)).map((x) => x.folder);
const move = (from: string, to: string, userId = f.owner.id) => moveWikiFolder(deps(), userId, f.org.id, from, to);

describe("a folder made before its first page", () => {
  test("stays in sight empty, is made once, and goes with the folder", async () => {
    f = await setup();
    await createWikiFolder(deps(), f.owner.id, f.org.id, " Vendas / Propostas ");
    expect(await listWikiFolders(f.db, f.owner.id, f.org.id)).toEqual([
      { folder: "Vendas/Propostas", made: true, access: null },
    ]);
    const again = await createWikiFolder(deps(), f.owner.id, f.org.id, "Vendas/Propostas").catch(code);
    expect(again).toBe("wiki.folder_exists");
    // Its parent is a folder too, so it isn't made again over it.
    expect(await createWikiFolder(deps(), f.owner.id, f.org.id, "Vendas").catch(code)).toBe("wiki.folder_exists");
    expect(await createWikiFolder(deps(), f.owner.id, f.org.id, " / ").catch(code)).toBe("wiki.folder_required");
    await move("Vendas", "Comercial");
    expect(await folders()).toEqual(["Comercial/Propostas"]);
    expect(await deleteWikiPages(deps(), f.owner.id, f.org.id, { folder: "Comercial" })).toEqual({
      deleted: 0,
      kept: 0,
    });
    expect(await folders()).toEqual([]);
  });

  test("inside a limited folder, only who is in it makes one or sees it", async () => {
    f = await setup();
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    await page("Salários", "Pessoas");
    await setWikiFolderAudience(deps(), f.owner.id, f.org.id, "Pessoas", { roleIds: [], userIds: [f.owner.id] }, null);
    expect(await createWikiFolder(deps(), bia.id, f.org.id, "Pessoas/2027").catch(code)).toBe("wiki.no_access");
    await createWikiFolder(deps(), f.owner.id, f.org.id, "Pessoas/2027");
    expect(await folders()).toEqual(["Pessoas", "Pessoas/2027"]);
    expect(await folders(bia.id)).toEqual([]);
  });

  test("made again after it was deleted, it is as limited as it was", async () => {
    f = await setup();
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    await page("Salários", "Pessoas");
    await setWikiFolderAudience(deps(), f.owner.id, f.org.id, "Pessoas", { roleIds: [], userIds: [f.owner.id] }, null);
    await deleteWikiPages(deps(), f.owner.id, f.org.id, { folder: "Pessoas" });
    const state = async () => (await listWikiFolders(f.db, f.owner.id, f.org.id)).map((x) => [x.folder, x.made]);
    expect(await state()).toEqual([["Pessoas", false]]);
    await createWikiFolder(deps(), f.owner.id, f.org.id, "Pessoas");
    expect(await state()).toEqual([["Pessoas", true]]);
    await page("Férias", "Pessoas");
    expect(await places(bia.id)).toEqual({});
  });
});

describe("renaming and moving a folder", () => {
  test("takes its subfolders and pages, the trash's too, and leaves a look-alike alone", async () => {
    f = await setup();
    const guide = await page("Guia", "Suporte");
    await page("Reembolso", "Suporte/Respostas");
    await page("Outra", "Suportex");
    const old = await page("Antiga", "Suporte/Respostas");
    await deleteWikiPages(deps(), f.owner.id, f.org.id, { ids: [old.id] });
    expect(await move("Suporte", "Atendimento")).toEqual({ folder: "Atendimento", moved: 2, kept: 0 });
    expect(await places()).toEqual({ Guia: "Atendimento", Reembolso: "Atendimento/Respostas", Outra: "Suportex" });
    await restoreWikiPages(deps(), f.owner.id, f.org.id, [old.id]);
    expect((await places()).Antiga).toBe("Atendimento/Respostas");
    // The text is the same, so whoever has the page open still saves, and it doesn't come up as just edited.
    const after = await getWikiPage(f.db, person(f.owner.id), f.org.id, guide.id);
    expect([after.version, after.updatedAt]).toEqual([guide.version, guide.updatedAt]);
    expect(await move("Atendimento", "Operação/Atendimento")).toMatchObject({ moved: 3 });
    expect((await places()).Reembolso).toBe("Operação/Atendimento/Respostas");
  });

  test("not into itself, onto another folder, nor one that isn't there", async () => {
    f = await setup();
    await page("Guia", "Suporte");
    await page("Preços", "Vendas/Tabelas");
    expect(await move("Suporte", "Suporte/Velho").catch(code)).toBe("wiki.folder_into_itself");
    expect(await move("Suporte", "Vendas").catch(code)).toBe("wiki.folder_exists");
    expect(await move("Suporte", "").catch(code)).toBe("wiki.folder_required");
    expect(await move("Marketing", "Mídia").catch(code)).toBe("wiki.folder_missing");
    const deep = Array.from({ length: 8 }, (_, i) => `n${i}`).join("/");
    expect(await move("Vendas", deep).catch(code)).toBe("wiki.folder_depth");
    expect(await places()).toEqual({ Guia: "Suporte", Preços: "Vendas/Tabelas" });
  });

  test("the access goes with it: out of a limited folder it stays limited, into one it is cut to fit", async () => {
    f = await setup();
    const ana = await addMember(f.db, f.org.id, "admin", "ana");
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    const caio = await addMember(f.db, f.org.id, "member", "caio");
    await page("Contrato", "Financeiro/Contratos");
    await page("Folha", "Financeiro");
    await page("Aberta", "Geral");
    const only = (...userIds: string[]) => ({ roleIds: [], userIds });
    await setWikiFolderAudience(deps(), ana.id, f.org.id, "Financeiro", only(ana.id, bia.id), null);

    await move("Financeiro/Contratos", "Contratos", ana.id);
    expect(await places(caio.id)).toEqual({ Aberta: "Geral" });
    expect(await places(bia.id)).toMatchObject({ Contrato: "Contratos" });
    const kept = await getWikiPage(f.db, person(ana.id), f.org.id, "contrato");
    expect(kept.audienceFolder).toBe("Contratos");
    // A page made there later is as limited as the ones that came.
    const later = await createWikiPage(deps(), person(ana.id), f.org.id, {
      title: "Aditivo",
      folder: "Contratos",
      body: "",
    });
    expect(later.audience?.userIds.sort()).toEqual([ana.id, bia.id].sort());

    await setWikiFolderAudience(deps(), ana.id, f.org.id, "Geral", only(ana.id, caio.id), null);
    await move("Contratos", "Geral/Contratos", ana.id);
    expect(await places(bia.id)).toEqual({ Folha: "Financeiro" });
    expect(await places(caio.id)).toEqual({ Aberta: "Geral" });
    expect((await getWikiPage(f.db, person(ana.id), f.org.id, "contrato")).audience?.userIds).toEqual([ana.id]);
  });

  test("pages one may not change stay behind, still limited, and are counted", async () => {
    f = await setup();
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    await page("Livre", "Processos");
    await page("Trancada", "Processos");
    await page("Escondida", "Processos");
    await setWikiPageLock(deps(), f.owner.id, f.org.id, "trancada", true);
    await setWikiPageAudience(deps(), f.owner.id, f.org.id, "escondida", { roleIds: [], userIds: [f.owner.id] });
    // The hidden one isn't told to whom doesn't see it.
    expect(await move("Processos", "Rotinas", bia.id)).toEqual({ folder: "Rotinas", moved: 1, kept: 1 });
    expect(await places()).toEqual({ Livre: "Rotinas", Trancada: "Processos", Escondida: "Processos" });
    expect(await move("Processos", "Outra", bia.id).catch(code)).toBe("wiki.edit_limited");
  });
});

test("chosen pages move together, and the ones that can't say why", async () => {
  f = await setup();
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  const [a, b, c] = [await page("A", "X"), await page("B"), await page("C", "Y")];
  await page("Fechada", "Cofre");
  await setWikiPageLock(deps(), f.owner.id, f.org.id, "c", true);
  await setWikiFolderAudience(deps(), f.owner.id, f.org.id, "Cofre", { roleIds: [], userIds: [f.owner.id] }, null);
  const ids = [a.id, b.id, c.id];
  expect(await moveWikiPages(deps(), bia.id, f.org.id, ids, "Y/Z")).toEqual({ moved: 2, kept: 1, failed: [] });
  expect(await places()).toMatchObject({ A: "Y/Z", B: "Y/Z", C: "Y" });
  const refused = await moveWikiPages(deps(), bia.id, f.org.id, [a.id], "Cofre");
  expect(refused).toEqual({ moved: 0, kept: 0, failed: [{ id: a.id, title: "A", code: "wiki.no_access" }] });
  expect((await places()).A).toBe("Y/Z");
});

test("a page takes its folder's access again, and chosen pages share one access or each its folder's", async () => {
  f = await setup();
  const ana = await addMember(f.db, f.org.id, "admin", "ana");
  const only = (...userIds: string[]) => ({ roleIds: [], userIds });
  const both = [ana.id, f.owner.id].sort();
  const [folha, livre] = [await page("Folha", "Financeiro"), await page("Livre")];
  await setWikiFolderAudience(deps(), ana.id, f.org.id, "Financeiro", only(ana.id, f.owner.id), null);
  await setWikiPageAudience(deps(), ana.id, f.org.id, folha.id, only(ana.id));
  const own = await getWikiPage(f.db, person(ana.id), f.org.id, folha.id);
  expect([own.audienceFolder, own.audience?.userIds]).toEqual([null, [ana.id]]);
  const back = await followWikiFolder(deps(), ana.id, f.org.id, folha.id);
  expect([back.audienceFolder, back.audience?.userIds.sort()]).toEqual(["Financeiro", both]);

  const ids = [folha.id, livre.id];
  const open = { audience: null, agentIds: null, editors: null, agentEditorIds: null };
  // Open to everyone is wider than the folder, so that page keeps what it had.
  expect(await setWikiPagesAudience(deps(), ana.id, f.org.id, ids, open)).toEqual({
    changed: 1,
    kept: 0,
    failed: [{ id: folha.id, title: "Folha", code: "wiki.audience_wider_than_folder" }],
  });
  await setWikiPagesAudience(deps(), ana.id, f.org.id, ids, { ...open, audience: only(ana.id) });
  const list = async () =>
    (await listWikiPages(f.db, person(ana.id), f.org.id)).map((p) => [
      p.title,
      p.audienceFolder,
      p.audience?.userIds.sort(),
    ]);
  expect((await list()).sort()).toEqual([
    ["Folha", null, [ana.id]],
    ["Livre", null, [ana.id]],
  ]);
  await setWikiPagesAudience(deps(), ana.id, f.org.id, ids, { follow: true });
  expect((await list()).sort()).toEqual([
    ["Folha", "Financeiro", both],
    ["Livre", null, undefined],
  ]);
});
