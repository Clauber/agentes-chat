import { useCallback, useState } from "react";
import { useAgentSky } from "@/sky/agent-sky";
import { type ArtPlace, Dock } from "@/ui";
import { useWriting } from "../new/useWriting";
import type { WriteKind } from "../new/write";
import { agentLook } from "../shared/logic";
import { SkyPage } from "../shared/SkyPage";
import { AgentFacts } from "./AgentFacts";
import { AgentGate } from "./AgentGate";
import { AgentComputer } from "./page/AgentComputer";
import { AgentDoes } from "./page/AgentDoes";
import { AgentHead, AgentHeadSmall } from "./page/AgentHead";
import { AgentMonth } from "./page/AgentMonth";
import { AgentNow } from "./page/AgentNow";
import { AgentRows } from "./page/AgentRows";
import { AgentUses } from "./page/AgentUses";
import { AgentWaiting } from "./page/AgentWaiting";
import { SKY, TAKES } from "./page/head";
import { Parts } from "./page/Part";
import { RightHandRows } from "./page/RightHandRows";
import { useAgentLook } from "./page/useAgentLook";
import { useAgentPageMenu } from "./page/useAgentPageMenu";
import { useAgentRights } from "./rights";

/**
 * An agent's page: its sky with the agent large on its name, what a person does with it in one touch, and what matters
 * about it from now to later. What it is on, its computer and what waits on the person come first; then what it does,
 * what it may use and what is set about it, changed in place by whoever may; its month last. What is rare is behind
 * the bar's ⋯, and what is long on a screen of its own. Its foot has nothing: a task or a routine begun with it is
 * written there, in a glass that comes for it and leaves.
 *
 * A person sees the parts the agent's owner lets them (`useAgentRights`): someone it doesn't answer, what it is on now
 * and nothing of how it works; who only edits agents, a teammate's private one by its facts. A new agent's checklist is
 * its conversation's (ADR 0155 §2), never here: it read as a to-do list about the page's subject.
 */
export function AgentProfileScreen({ id }: { id: string }) {
  return (
    <AgentGate id={id}>
      <Profile id={id} />
    </AgentGate>
  );
}

function Profile({ id }: { id: string }) {
  const { agent, details, facts, rightHand } = useAgentRights(id);
  const sky = useAgentSky(agentLook(agent).color);
  const { dress, trying } = useAgentLook(id);
  const [dressed, setDressed] = useState(0);
  // It is dressed where it stands large: the page goes back up to it.
  const actions = useAgentPageMenu(id, (it) => {
    setDressed((n) => n + 1);
    dress(it);
  });
  const { shape, write } = useWriting();
  const begin = useCallback((kind: WriteKind) => write(kind, { who: [{ type: "agent", id }] }), [write, id]);
  const head = useCallback(
    (at: ArtPlace, arrived: boolean) => <AgentHead id={id} at={at} arrived={arrived} trying={trying} onWrite={begin} />,
    [id, trying, begin],
  );
  // The right hand answers everyone: its own page never keeps to what it is on now.
  const whole = details || rightHand;
  return (
    <>
      <SkyPage
        look={sky}
        tall={SKY.tall}
        melt={SKY.melt}
        takes={TAKES}
        head={head}
        small={<AgentHeadSmall id={id} />}
        actions={actions}
        toTop={dressed}
      >
        <Parts>
          {facts && !details && !rightHand && agent ? (
            <AgentFacts agent={agent} />
          ) : (
            <>
              <AgentNow agentId={id} />
              <AgentComputer agentId={id} watched={details} />
              <AgentWaiting agentId={id} watched={details} />
              {whole ? <AgentDoes agentId={id} /> : null}
              {details ? <AgentUses agentId={id} /> : null}
              {rightHand && agent ? <RightHandRows agent={agent} /> : details ? <AgentRows agentId={id} /> : null}
              {details && !rightHand ? <AgentMonth agentId={id} /> : null}
            </>
          )}
        </Parts>
      </SkyPage>
      <Dock shape={shape} />
    </>
  );
}
