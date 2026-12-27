# 0149. Velocidade: a per-agent speed setting

- Status: Accepted (built)
- Date: 2026-11-05
- Extends: ADR 0041 (accounts and effort), ADR 0086 ("Configuração avançada"), ADR 0121 (long work)
- Code: db `packages/db/src/schema/agents.ts` (`agents.brain_speed`, migration `0225_agent_speed.sql`); `packages/providers/src/plans.ts`, `packages/engine/src/brains/select.ts`, `apps/server/runner/brain-codex.ts`, `brain-codex-app.ts`

## Context

People on a ChatGPT plan want some agents to answer faster. OpenAI's Fast mode serves the same model faster and spends the plan's limits at 2.5× the standard rate.

## Decision

- `agents.brain_speed` (`standard`, `fast`), off by default, next to the effort. Not on `right_hand_brains`: the right hand has no such setting. A new agent never inherits it (`setupOfAgent` leaves it out); "Usar em outros agentes" carries it.
- It applies when `speedFits` says so (`packages/providers/src/plans.ts`): Codex on a ChatGPT sign-in, with a model on `FAST_MODE_MODELS`. Anywhere else the control hides, nothing is sent and the value stays.
- It applies to replies in conversations only (`brainSpeedFor`). A routine, background or long work (`run.background`, `run.workId`), a run a routine started or called, an issue being worked on, a mission and an agent consulted from any of those stay at standard speed: they would spend the plan 2.5× with nobody waiting. A conversation turn that is already running when it moves to the background ends at the speed it started with.
- The turn carries `speed` from protocol 46 (`SPEED_PROTOCOL`). `codex exec`: `-c service_tier="fast" -c features.fast_mode=true`, and every other turn `-c features.fast_mode=false`. `codex app-server`: `serviceTier` on every `turn/start`, `null` otherwise. Both routes need the explicit "standard": a thread keeps its tier across turns, and on `exec resume` leaving `service_tier` out doesn't clear it.
- With no account the turn runs on the computer's own Codex, which may hold an API key: the runner asks `codex login status` and goes on at standard speed unless it says ChatGPT. The control still shows there, since the server doesn't know.
- A turn that failed at that speed before anything happened goes again once at standard speed from `runCodexTurn` (both routes). What a real refusal says is unknown, so this takes any failure the provider gave, not a dropped connection, a plan's limit or a lost sign-in. If the standard turn answers, the reply says so under it (`meta.speedFallback`) and that run's later turns don't ask again. The refused prompt stays in Codex's thread, so that turn's words reach the model twice. Codex itself drops the tier for a model that doesn't list it, without a word: nothing to do there.

## What was checked

With codex-cli 0.165.0 and 0.166.0 against a local fake provider, no account: `service_tier="fast"` goes out as `service_tier: "priority"`, an unlisted model goes out without it, a 400 comes back in `turn.failed` (exec) and `error` (app-server) with the provider's words, and `runCodexTurn` itself on both routes answers a refused turn at standard speed, on a new and a resumed thread. No turn has run on a real plan, so what a real refusal says is unknown.

## Later

Claude's fast mode, API keys and Ultrafast: a new value in `BRAIN_SPEEDS` and a new branch in `speedFits`.

## Addendum (2026-12-27): the speed sits beside the model

Fast mode was in "Mais opções", at the end of the agent's AI settings: whoever changed an agent to ChatGPT, or chose another of its models, never saw that the plan can answer faster.

- **Where it is**: a "Velocidade" choice, Padrão or Rápida, under the model and the effort wherever one agent's model is picked: "Quem pensa", the agent's AI section on the web and the phone's AI screen. Choosing it says what it costs in the ⓘ (2.5× of the plan's limits). It left "Mais opções", so there is one place for it.
- **It shows for the model being picked, before it is saved** (`choiceSpeedFits` in `packages/client/src/lib/brain-advanced.ts`, over `speedFits`): choose a ChatGPT model that has it and the row is there, choose one that doesn't and it goes. The value stays as it was, as before.
- **Off by default, still**: no change of model turns it on. A pick carries a speed only when the person touched it (`AiChoice.speed`).
- **Not for the right hand nor for a change to several agents at once**, as before: the first has no such setting, the second has no one speed to show.

Measured on a real ChatGPT Pro plan the same day: sixteen everyday requests took 198 seconds at standard speed and 155 to 164 on Fast.
