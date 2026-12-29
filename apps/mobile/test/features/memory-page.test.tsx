import { expect, test } from "bun:test";
import { LODI_ID, withRightHand } from "../../../web/test/fake-api";
import { ADA_ID, ATLAS_ID, asked, controls, meWithRole, phone, press, seedState, show, type, words } from "../render";

const { MemoryPage } = await import("../../src/features/memory/MemoryPage");
const { MemoryScreen } = await import("../../src/features/memory/MemoryScreen");
const { PickerHost } = await import("../../src/features/shared/PickerSheet");

const SMALL_PRS = "João prefere PRs pequenos";

test("what the agents learned stands by what it is, and a press opens it", async () => {
  await show(<MemoryScreen />);
  const said = words();
  const at = ["Lessons and preferences", SMALL_PRS, "Facts and decisions", "Internet Explorer"].map((w) =>
    said.indexOf(w),
  );
  expect(at).not.toContain(-1);
  expect(at).toEqual(at.toSorted((a, b) => a - b));
  await press(/^João prefere PRs/);
  expect(phone.opened).toEqual([`/memory/mem-2?agent=${ADA_ID}`]);
});

test("one tells the right hand something to keep, for every agent", async () => {
  const { state } = await show(<MemoryScreen />, { state: withRightHand(seedState()) });
  await press("Share something to remember");
  await type("Share something to remember", "Rafael prefers email");
  await press("Send");
  const [[, , sent] = []] = asked(state, "chat.post");
  expect(sent).toMatchObject({ body: "Save this for every agent to remember: Rafael prefers email" });
  expect(asked(state, "dms.open").at(-1)?.at(-1)).toMatchObject({ agentId: LODI_ID });
});

test("one agent's alone, picked from the bar, and the way back to everyone's", async () => {
  const state = seedState();
  const [first] = state.memories;
  if (!first) throw new Error("no memory to give away");
  state.memories = [{ ...first, id: "m-atlas", agentId: ATLAS_ID, text: "Ships on Mondays" }, ...state.memories];
  const page = (agent?: string) => (
    <>
      <MemoryScreen agent={agent} />
      <PickerHost />
    </>
  );
  await show(page(), { state });
  await press("More options");
  await press("Agent");
  await press("Atlas");
  expect(words()).toContain("Ships on Mondays");
  expect(words()).not.toContain(SMALL_PRS);
  await press("Atlas");
  await press("All agents");
  expect(words()).toContain(SMALL_PRS);

  state.memories = state.memories.filter((m) => m.agentId === ADA_ID);
  await show(page(ATLAS_ID), { state });
  expect(words()).toContain("No memories from this agent.");
  await press("All agents");
  expect(words()).toContain(SMALL_PRS);
});

test("a memory says where it came from and what it said before, and only who may sets it right", async () => {
  const state = seedState();
  await show(<MemoryPage id="mem-3" />, { state });
  expect(words()).toContain("It used to say: Deploy em produção só depois das 18h.");
  await press("Correct it");
  await type(/Ada/, "Deploys go out after 7 pm");
  await press("Save");
  expect(words()).toContain("Deploys go out after 7 pm");
  await press("More options");
  expect(controls()).toContain("Forget this");

  meWithRole(state, []);
  for (const agent of state.agents) agent.ownerUserId = "u-joao";
  await show(<MemoryPage id="mem-3" />, { state });
  expect(words()).toContain("Used 4 times");
  expect(controls()).not.toContain("Correct it");
  expect(controls()).not.toContain("More options");
});
