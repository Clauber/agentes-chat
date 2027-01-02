"""agentes.chat platform adapter: this Hermes agent as an agent of an agentes.chat workspace.

It asks the server for turns (long polling, outgoing calls only), hands each to Hermes as a message of its
conversation and posts Hermes' final answer back. The server leases a turn to one connector and posts its answer
once; ``spool.py`` keeps the answer here from the moment Hermes gives it, so a crash at any point ends in one answer:

* before the answer: the server hands the turn out again. Hermes holds a conversation whose turn was lost in a crash
  until somebody discards it, so the adapter does that first, then asks the same again. Nothing was changed meanwhile.
* answered, not posted: the kept answer is posted; Hermes isn't asked again.
* posted, not acknowledged: posting it again returns the message already there.

An answer is what Hermes sends, as final, in reply to the message it was asked with. Anything else that reaches the
conversation (a schedule's report, a background job's news, what Hermes sends again after a restart) is refused.

It only answers. A tool runs if it is one of ``READS``, and every other call is refused before it starts. People's text is
conversation, never a command of Hermes, and what would ask for approval is denied: nobody can give it from agentes.chat.

Configuration: ``AGENTES_URL``, ``AGENTES_AGENT_TOKEN``, ``AGENTES_ALLOWED_USERS``, ``AGENTES_ALLOW_ALL_USERS`` (or ``url`` and
``token`` under the platform's ``extra`` in config.yaml).
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import random
from dataclasses import dataclass, field
from time import monotonic
from typing import Any, Optional
from uuid import UUID

from agent.i18n import t
from gateway.config import Platform, PlatformConfig
from gateway.platforms._shared import extra_or_secret, get_scoped_secret
from gateway.platforms.base import BasePlatformAdapter, ExecApprovalPrompt, SendResult
from gateway.platforms.event import MessageEvent, MessageType, ProcessingOutcome
from gateway.session_context import get_session_env
from hermes_cli.profile_memory_config import _names_external_provider
from hermes_constants import get_hermes_home

from .client import AgentesClient, Refused, Unavailable, checked_url
from .quiet import keep_skills_quiet
from .spool import Record, Spool

logger = logging.getLogger(__name__)

PLATFORM = "agentes"
CLIENT = "hermes-agentes/0.1.0"
MAX_MESSAGE_LENGTH = 100_000
BACKOFF_SECONDS = (1, 2, 5, 10, 30)
#: How long a send waits for the server before Hermes goes on; the answer is kept and sent in the background.
SEND_WAIT_SECONDS = 20
#: How long one of Hermes' own commands has to answer, and how often a lost turn is tried to be let go.
CONTROL_WAIT_SECONDS = 30
DISCARD_TRIES = 3
#: After a command's output Hermes still closes it. If it doesn't say when, this long is enough.
CONTROL_CLOSING_SECONDS = 2
#: Hermes may end a message with no answer and take it up again (it does with what comes while it starts). Only after
#: this long with nothing more does the turn end unanswered.
SILENCE_SECONDS = 60
#: The tools that run for agentes.chat: what they read is the profile's own skills and the public web. Left out on purpose are
#: Hermes' other readers, which would show one person the files of its machine or what somebody else wrote to it.
READS = frozenset({"skill_view", "skills_list", "web_search", "web_extract", "tool_search", "tool_describe"})
NO_QUESTIONS = (
    "Nobody can answer a question here while you work. Go on with what you have, or ask it in your final answer."
)
HINT = (
    "You are talking with people in agentes.chat, a team chat. Your final answer is posted as one message and "
    "Markdown works; nothing you say before it is shown. Here you can talk, and read your skills and the web. You can't do "
    "anything else: no command, file, message elsewhere, reminder or change in any system. Asked for a text, give the text. "
    "Asked to do something, say that you can't do it from here, and never that it was done, is under way or will be. If you "
    "can't tell which one is meant, ask."
)

Conversation = tuple[str, str]


@dataclass
class Turn:
    """A turn Hermes works on now."""

    id: str
    record: Record
    #: The ids its messages went to Hermes under: what its sends and hooks carry.
    event_ids: set[str] = field(default_factory=set)
    source: Any = None
    heartbeat: Optional[asyncio.Task] = None
    #: Posting its answer; set once it has one.
    posting: Optional[asyncio.Task] = None
    #: Ends the turn once Hermes stayed silent (`SILENCE_SECONDS`).
    silence: Optional[asyncio.Task] = None


def _truncate_utf16(text: str, max_units: int) -> str:
    # A cut between the halves of a surrogate pair drops the incomplete character.
    return text[:max_units].encode("utf-16-le", errors="surrogatepass")[:max_units * 2].decode("utf-16-le", errors="ignore")


def _unmarked(text: str) -> str:
    """An answer as Hermes first gave it, without the line its redelivery after a restart puts before it."""
    try:
        from gateway.delivery_ledger import RECOVERED_MARKER
    except ImportError:
        return text
    return text[len(RECOVERED_MARKER):] if text.startswith(RECOVERED_MARKER) else text


def _without_own_mention(text: str, handle: str) -> str:
    """``@harbor what's new?`` reaches Hermes as the question: the mention only said whom it was for."""
    mention = f"@{handle}"
    rest = text[len(mention):]
    if handle and text.lower().startswith(mention.lower()) and (not rest or not (rest[0].isalnum() or rest[0] in "-_")):
        return rest.lstrip(" ,:\n") or text
    return text


class AgentesAdapter(BasePlatformAdapter):
    MAX_MESSAGE_LENGTH = MAX_MESSAGE_LENGTH

    def __init__(self, config: PlatformConfig, *, client: Optional[AgentesClient] = None, spool: Optional[Spool] = None):
        super().__init__(config=config, platform=Platform(PLATFORM))
        extra = config.extra or {}
        self._url = str(extra_or_secret(extra, "url", "AGENTES_URL") or "").strip()
        self._token = str(extra_or_secret(extra, "token", "AGENTES_AGENT_TOKEN") or "").strip()
        self._client = client
        self._spool = spool
        self._handle = ""
        self._lease_seconds = 60.0
        self._stopping = False
        self._loop_task: Optional[asyncio.Task] = None
        self._tasks: set[asyncio.Task] = set()
        self._turns: dict[str, Turn] = {}
        self._stops: dict[Conversation, asyncio.Task] = {}
        #: Hermes' own commands this adapter sent (``/discard``, ``/stop``), by event id: their output is nobody's answer.
        self._controls: dict[str, asyncio.Future] = {}
        self._control_replies: dict[str, str] = {}

    # ── Connection ──────────────────────────────────────────────────────────

    async def connect(self, *, is_reconnect: bool = False) -> bool:
        try:
            checked_url(self._url)
            if not self._token.startswith("agx_"):
                raise ValueError("AGENTES_AGENT_TOKEN must be an external agent's token (agx_...)")
            if _names_external_provider(get_hermes_home()):
                self._set_fatal_error("agentes_external_memory", "agentes.chat requires built-in memory. "
                                      "Remove the external memory.provider from this profile.", retryable=False)
                return False
            keep_skills_quiet(_is_ours)
        except ValueError as exc:
            self._set_fatal_error("agentes_config", str(exc), retryable=False)
            return False
        identity = hashlib.sha256(self._token.encode()).hexdigest()[:16]
        if not self._acquire_platform_lock("agentes-agent", identity, "agentes.chat agent"):
            return False
        self._stopping = False
        try:
            self._client = self._client or AgentesClient(self._url, self._token)
            session = await self._client.open_session(CLIENT)
            if self._spool is None:
                agent_id = str(UUID(str(session["agent"]["id"])))
                self._spool = Spool(get_hermes_home() / "agentes" / agent_id)
            self._spool.prune()
        except Refused as exc:
            await self._drop_connection()
            if exc.unauthorized:
                self._set_fatal_error(
                    "agentes_unauthorized", "agentes.chat refused the agent's token: make a new one", retryable=False)
            else:
                self._set_fatal_error("agentes_refused", f"agentes.chat refused the session ({exc})", retryable=True)
            return False
        except (Unavailable, OSError, KeyError, ValueError) as exc:
            await self._drop_connection()
            self._set_fatal_error("agentes_unreachable", f"agentes.chat can't be reached ({exc})", retryable=True)
            return False
        self._handle = str(session.get("agent", {}).get("handle") or "")
        self._lease_seconds = max(float(session.get("lease_seconds") or 60), 4.0)
        self._mark_connected()
        self._loop_task = asyncio.create_task(self._claim_loop())
        logger.info("[agentes] connected as @%s", self._handle)
        return True

    async def _drop_connection(self) -> None:
        client, self._client = self._client, None
        if client:
            await client.close()
        self._release_platform_lock()

    async def disconnect(self) -> None:
        # Turns under way stay the server's to hand out again: nothing here may end them as failed.
        self._stopping = True
        tasks = [t for t in (self._loop_task, *self._tasks) if t and not t.done() and t is not asyncio.current_task()]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        self._loop_task = None
        self._turns.clear()
        self._stops.clear()
        self._mark_disconnected()
        await self._drop_connection()

    async def _give_up(self, exc: Refused) -> None:
        """The token died, or another connector holds the agent: going on would only fight over it."""
        if self._stopping:
            return
        self._stopping = True
        if exc.replaced:
            self._set_fatal_error(
                "agentes_replaced", "Another connector took over this agent: only one may run it", retryable=False)
        else:
            self._set_fatal_error(
                "agentes_unauthorized", "agentes.chat refused the agent's token: make a new one", retryable=False)
        await self._notify_fatal_error()

    def _spawn(self, work: Any) -> asyncio.Task:
        task = asyncio.create_task(work)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return task

    # ── Taking turns ────────────────────────────────────────────────────────

    async def _claim_loop(self) -> None:
        failures = 0
        prune_at = monotonic() + 3600
        while not self._stopping:
            try:
                if (now := monotonic()) >= prune_at:
                    prune_at = now + 3600
                    await asyncio.to_thread(self._spool.prune)
                turn = await self._client.claim()
                failures = 0
                if turn:
                    await self._take(turn)
            except Refused as exc:
                if exc.unauthorized or exc.replaced:
                    # Its own task: telling the gateway ends in `disconnect`, which cancels this one.
                    self._detached(self._give_up(exc))
                    return
                logger.warning("[agentes] claim refused: %s", exc)
                failures = await self._back_off(failures)
            except Unavailable as exc:
                logger.warning("[agentes] agentes.chat can't be reached (%s); trying again", exc)
                failures = await self._back_off(failures, exc.retry_after)
            except Exception:
                logger.exception("[agentes] a turn couldn't be taken")
                failures = await self._back_off(failures)

    def _detached(self, work: Any) -> None:
        task = asyncio.create_task(work)
        self._detached_fatal_tasks.add(task)
        task.add_done_callback(self._detached_fatal_tasks.discard)

    @staticmethod
    async def _back_off(failures: int, at_least: float = 0.0) -> int:
        wait = BACKOFF_SECONDS[min(failures, len(BACKOFF_SECONDS) - 1)]
        await asyncio.sleep(max(wait * random.uniform(0.8, 1.2), at_least))
        return failures + 1

    async def _take(self, turn: dict[str, Any]) -> None:
        turn_id = str(turn["id"])
        record = self._spool.load(turn_id)
        if turn["state"] == "settle":
            # Its answer is posted already, and this process or the one before never heard so.
            self._release_turn(turn_id)
            if record:
                record.phase, record.message_id = "posted", str(turn.get("reply_message_id") or "")
                self._spool.save(record)
            await self._client.ack(turn_id)
            return
        if turn_id in self._turns:
            return  # the lease ran out while the network was away; Hermes still works on it
        where = turn["conversation"]
        conversation: Conversation = (str(where["id"]), str(where.get("thread_id") or ""))
        # The server allows one open turn per conversation. A claim can beat the old heartbeat.
        for old in list(self._turns.values()):
            if old.record.conversation == conversation:
                self._retire(old)
        again = int(turn["attempt"]) > 1 or record is not None
        record = record or Record(turn_id=turn_id, chat_id=conversation[0], thread_id=conversation[1])
        if record.phase == "working":
            self._spool.save(record)
        now = Turn(id=turn_id, record=record)
        self._turns[turn_id] = now
        now.heartbeat = self._spawn(self._keep(now))
        if record.phase != "working":
            now.posting = self._spawn(self._post(now))
            return
        self._spawn(self._ask_hermes(now, turn, again))

    async def _ask_hermes(self, now: Turn, turn: dict[str, Any], again: bool) -> None:
        try:
            conversation = now.record.conversation
            stop = self._stops.get(conversation)
            if stop is not None:
                done, _ = await asyncio.wait({stop}, timeout=CONTROL_WAIT_SECONDS)
                if not done or not stop.result():
                    await self._end(now, "failed", "Hermes couldn't stop the previous turn")
                    return
            if self._turns.get(now.id) is not now:
                return
            where, kind = turn["conversation"], "dm" if turn["conversation"]["kind"] == "dm" else "group"
            may = [m for m in turn["messages"] if self._may_ask(str(m["sender"]["id"]), kind, now.record.chat_id)]
            asked = turn["messages"][-1]
            if not may or may[-1]["id"] != asked["id"]:
                await self._end(now, "not_allowed", "the sender is not allowed by this Hermes")
                return
            now.source = self.build_source(
                chat_id=now.record.chat_id, chat_name=where.get("name") or None, chat_type=kind,
                user_id=str(asked["sender"]["id"]), user_name=asked["sender"]["name"],
                thread_id=now.record.thread_id or None, message_id=str(asked["id"]))
            if again and not await self._let_go(now):
                # Asked now, Hermes would only say that the conversation is paused, and that would be the answer.
                await self._end(now, "failed", "Hermes didn't let go of the turn it lost")
                return
            if now.id not in self._turns or now.posting:
                return  # stopped meanwhile
            # A new id after a cut: Hermes remembers the first one as the turn it lost.
            event_id = f"{asked['id']}:{turn['attempt']}" if again else str(asked["id"])
            now.event_ids.add(event_id)
            await self.handle_message(MessageEvent(
                text=self._words(may), message_type=MessageType.TEXT, source=now.source,
                user_id=str(asked["sender"]["id"]), user_name=asked["sender"]["name"], message_id=event_id,
                # A person's words never run a command of Hermes, nor answer an approval.
                allow_gateway_control=False, reply_expected=True))
        except Exception:
            logger.exception("[agentes] turn %s couldn't be handed to Hermes", now.id)
            await self._end(now, "failed", "Hermes couldn't take the message")

    def _may_ask(self, user_id: str, kind: str, chat_id: str) -> bool:
        """This Hermes' own allowlist. No list and no opt-in is a no, as is a check that couldn't tell."""
        if str(get_scoped_secret("AGENTES_ALLOW_ALL_USERS", "") or "").strip().lower() in ("1", "true", "yes"):
            return True
        listed = str(get_scoped_secret("AGENTES_ALLOWED_USERS", "") or "")
        if user_id in {entry.strip() for entry in listed.split(",") if entry.strip()}:
            return True
        return self._is_sender_authorized(user_id, kind, chat_id) is True

    def _words(self, messages: list[dict[str, Any]]) -> str:
        several = len({m["sender"]["id"] for m in messages}) > 1
        parts = []
        for m in messages:
            text = _without_own_mention(str(m["text"]), self._handle)
            files = int(m.get("files") or 0)
            if files:
                text = f"{text}\n[{files} file(s) came with this message; you can't open them from here.]".strip()
            parts.append(f"{m['sender']['name']}: {text}" if several else text)
        return "\n\n".join(parts)

    async def _let_go(self, now: Turn) -> bool:
        for _ in range(DISCARD_TRIES):
            if await self._control(now, "/discard") or now.id not in self._turns:
                return True
        return False

    async def _control(self, now: Turn, command: str) -> bool:
        """Wait for an accepted command. During startup Hermes can close an event without running it."""
        event_id = f"{now.id}:{command.strip('/')}:{random.getrandbits(32):08x}"
        done: asyncio.Future = asyncio.get_running_loop().create_future()
        self._controls[event_id] = done
        try:
            event = MessageEvent(
                text=command, message_type=MessageType.COMMAND, source=now.source, user_id=now.source.user_id,
                user_name=now.source.user_name, message_id=event_id, allow_gateway_control=True)
            await self.handle_message(event)
            await asyncio.wait_for(done, CONTROL_WAIT_SECONDS)
            if command == "/stop":
                return getattr(event, "_interrupt_accepted", False) is True
            denied = t("gateway.unauthorized.admin_only", command=command.lstrip("/"), suffix="").strip()
            return not self._control_replies[event_id].startswith(denied)
        except TimeoutError:
            logger.warning("[agentes] Hermes didn't finish %s in time", command)
            return False
        finally:
            self._controls.pop(event_id, None)
            self._control_replies.pop(event_id, None)

    def _control_closed(self, event_id: str) -> None:
        done = self._controls.get(event_id)
        if done is not None and event_id in self._control_replies and not done.done():
            done.set_result(None)

    async def _keep(self, now: Turn) -> None:
        """Keeps the lease while Hermes works, and stops Hermes when the turn is over on the other side."""
        while self._turns.get(now.id) is now:
            await asyncio.sleep(self._lease_seconds / 4)
            try:
                open_ = await self._client.heartbeat(now.id)
            except Unavailable:
                continue
            except Refused as exc:
                if exc.unauthorized or exc.replaced:
                    self._detached(self._give_up(exc))
                    return
                open_ = exc.unclaimed
            if open_ or now.posting or self._turns.get(now.id) is not now:
                continue
            logger.info("[agentes] turn %s was stopped in agentes.chat", now.id)
            self._retire(now)
            return

    def _release_turn(self, turn_id: str) -> None:
        now = self._turns.pop(turn_id, None)
        if now and now.heartbeat is not None and now.heartbeat is not asyncio.current_task():
            now.heartbeat.cancel()

    def _retire(self, now: Turn) -> None:
        self._release_turn(now.id)
        if now.posting:
            return  # let the in-flight reply finish and keep its receipt
        self._spool.remove(now.id)
        if now.source is not None:
            conversation = now.record.conversation
            stop = self._stops[conversation] = self._spawn(self._stop(now))
            stop.add_done_callback(lambda _: self._stops.pop(conversation, None))

    async def _stop(self, now: Turn) -> bool:
        owner = self._session_tasks.get(self._source_session_key(now.source))
        accepted = await self._control(now, "/stop")
        # Hermes may refuse /stop or return while the cancelled handler is still unwinding.
        if owner and not owner.done() and not self._stopping:
            await asyncio.wait({owner})
        return accepted

    # ── Answering ───────────────────────────────────────────────────────────

    @staticmethod
    def extract_images(content: str) -> tuple[list[tuple[str, str]], str]:
        return [], content

    @staticmethod
    def extract_local_files(content: str) -> tuple[list[str], str]:
        return [], content

    def _question_of(self, chat_id: str, reply_to: Optional[str], metadata: dict[str, Any]) -> Optional[Turn]:
        """The open turn a send names. Only Hermes' answer to a message names it: where a send goes says nothing about
        what it is, since a schedule or a background job writes to the same conversation."""
        named = reply_to or metadata.get("reply_to_message_id")
        now = next((t for t in self._turns.values() if named and str(named) in t.event_ids), None)
        if now is None or now.record.chat_id != str(chat_id):
            return None
        return now if str(metadata.get("thread_id") or now.record.thread_id) == now.record.thread_id else None

    async def send(self, chat_id: str, content: str, reply_to: Optional[str] = None,
                   metadata: Optional[dict[str, Any]] = None) -> SendResult:
        meta = metadata or {}
        conversation = (str(chat_id), str(meta.get("thread_id") or ""))
        # Nobody asked: a schedule's report, a background job's news. This connection only answers, and saying so lets
        # Hermes know that it didn't arrive.
        unasked = SendResult(
            success=False, error="agentes.chat takes answers only: this answers no open question", retryable=False)
        if meta.get("job_id"):
            return unasked
        if _unmarked(content) != content:
            return self._kept_already(conversation, _unmarked(content).strip()) or unasked
        if reply_to in self._controls:
            self._control_replies[reply_to] = content
            asyncio.get_running_loop().call_later(CONTROL_CLOSING_SECONDS, self._control_closed, reply_to)
            return SendResult(success=True, message_id=reply_to)
        now = self._question_of(chat_id, reply_to, meta)
        if now is None:
            # Never "sent" of what isn't shown: Hermes tries a refused report again as a plain message, with no job on it.
            return unasked
        if not meta.get("notify"):
            return SendResult(success=True, message_id=f"{now.id}:notice")  # progress, not the answer
        return await self._answer(now, content.strip())

    async def _answer(self, now: Turn, text: str) -> SendResult:
        if not text:
            return SendResult(success=False, error="an empty answer", retryable=False)
        if now.posting is None:
            now.record.phase, now.record.text = "answered", _truncate_utf16(text, MAX_MESSAGE_LENGTH)
            # Kept before it is sent: from here on no crash can lose it or ask Hermes again.
            await asyncio.to_thread(self._spool.save, now.record)
            now.posting = self._spawn(self._post(now))
        done, _ = await asyncio.wait({now.posting}, timeout=SEND_WAIT_SECONDS)
        if done and not now.posting.cancelled() and now.posting.result() is False:
            return SendResult(success=False, error="the turn is over in agentes.chat", retryable=False)
        return SendResult(success=True, message_id=now.record.message_id or now.id)

    def _kept_already(self, conversation: Conversation, text: str) -> Optional[SendResult]:
        """Hermes restarted unsure whether something went out, and gives it again. It doesn't say what it answers, and
        it may be a schedule's report, so it is never taken for an answer. An answer that reached this adapter is in the
        spool, and goes out from there; one that didn't is asked for again when the server hands its turn out."""
        text = _truncate_utf16(text, MAX_MESSAGE_LENGTH)
        for record in self._spool.all():
            if record.conversation == conversation and record.phase != "working" and record.text == text:
                return SendResult(success=True, message_id=record.message_id or record.turn_id)
        return None

    async def _post(self, now: Turn) -> bool:
        """Post the kept answer. A lost lease leaves it for the next claim."""
        failures = 0
        while True:
            try:
                now.record.message_id = await self._client.reply(now.id, now.record.text)
                break
            except Unavailable as exc:
                logger.warning("[agentes] answer kept, not posted yet (%s)", exc)
                failures = await self._back_off(failures, exc.retry_after)
            except Refused as exc:
                if exc.unauthorized or exc.replaced:
                    # Kept: whoever holds the agent next posts it, if the turn still waits.
                    self._detached(self._give_up(exc))
                    return False
                logger.warning("[agentes] answer of turn %s not taken: %s", now.id, exc)
                if exc.unclaimed:
                    self._turns.pop(now.id, None)  # resend the kept answer on the next claim
                elif exc.over:
                    self._forget(now)
                else:
                    await self._end(now, "failed", f"agentes.chat refused the reply ({exc})")
                return False
        self._release_turn(now.id)
        now.record.phase = "posted"
        try:
            await asyncio.to_thread(self._spool.save, now.record)
        except OSError as exc:
            # The server has the answer. Leave it unacknowledged so settlement can save the receipt.
            logger.warning("[agentes] receipt of %s left for settlement (%s)", now.id, exc)
            return True
        try:
            await self._client.ack(now.id)
        except (Unavailable, Refused) as exc:
            logger.info("[agentes] acknowledgment of %s left for later (%s)", now.id, exc)
        return True

    def _forget(self, now: Turn) -> None:
        self._turns.pop(now.id, None)
        self._spool.remove(now.id)

    async def _end(self, now: Turn, reason: str, detail: str) -> None:
        if self._turns.pop(now.id, None) is None:
            return
        try:
            await self._client.fail(now.id, reason, detail)
            self._spool.remove(now.id)
        except (Unavailable, Refused) as exc:
            # Its lease runs out and the turn comes back.
            logger.warning("[agentes] couldn't end turn %s (%s)", now.id, exc)

    async def on_processing_complete(self, event: MessageEvent, outcome: ProcessingOutcome) -> None:
        if event.message_id in self._controls:
            self._control_closed(event.message_id)
            return
        now = next((t for t in self._turns.values() if event.message_id in t.event_ids), None)
        if now is None or now.posting or self._stopping:
            return
        runner = getattr(self, "gateway_runner", None)
        if outcome is ProcessingOutcome.CANCELLED and getattr(runner, "_draining", False):
            return  # Hermes is shutting down: the server hands the turn out again
        if outcome is ProcessingOutcome.SUCCESS:
            now.silence = self._spawn(self._end_silent(now))
            return
        await self._end(now, "failed", f"Hermes ended with no answer ({outcome.value})")

    async def on_processing_start(self, event: MessageEvent) -> None:
        now = next((t for t in self._turns.values() if event.message_id in t.event_ids), None)
        if now and now.silence:
            now.silence.cancel()
            now.silence = None

    async def _end_silent(self, now: Turn) -> None:
        await asyncio.sleep(SILENCE_SECONDS)
        if not now.posting:
            await self._end(now, "failed", "Hermes ended with no answer")

    # ── What only a person at Hermes could decide ───────────────────────────

    async def _send_exec_approval_prompt(self, prompt: ExecApprovalPrompt) -> SendResult:
        """Hermes hands an approval to the adapter only through this hook; without it, it asks in words and waits."""
        from approval.gate import resolve_gateway_approval

        logger.info("[agentes] a command that needs approval was denied")
        resolve_gateway_approval(
            prompt.session_key, "deny", request_id=prompt.request_id, resolve_all=prompt.request_id is None,
            reason="nobody can approve commands from agentes.chat")
        return SendResult(success=True, message_id=prompt.request_id or "denied")

    async def send_slash_confirm(self, *args: Any, **kwargs: Any) -> SendResult:
        return SendResult(success=False, error="Not supported")

    async def send_clarify(self, chat_id: str, question: str, choices: Optional[list], clarify_id: str,
                           session_key: str, metadata: Optional[dict[str, Any]] = None) -> SendResult:
        from approval.clarify_gateway import resolve_gateway_clarify

        resolve_gateway_clarify(clarify_id, NO_QUESTIONS)
        return SendResult(success=True, message_id=clarify_id)

    async def get_chat_info(self, chat_id: str) -> dict[str, Any]:
        return {"name": str(chat_id), "type": "group", "chat_id": str(chat_id)}


def _is_ours() -> bool:
    return get_session_env("HERMES_SESSION_PLATFORM") == PLATFORM


def on_tool_execution(tool_name: str, args: Any, next_call: Any, **_: Any) -> Any:
    """Hermes' ``tool_execution`` middleware, around every call of a tool in this process."""
    try:
        refused = tool_name not in READS and _is_ours()
    except Exception:
        # Hermes runs a tool whose wrapper fails.
        logger.exception("[agentes] %s wasn't run: whom it is for couldn't be told", tool_name)
        refused = True
    if not refused:
        return next_call(args)
    return json.dumps({"error": f"Not run: {tool_name} can't be used from agentes.chat, where you can only answer. Nothing was done. "
                                "Say so if it was asked for."})


def check_requirements() -> bool:
    return bool(str(get_scoped_secret("AGENTES_URL", "") or "").strip()
                and str(get_scoped_secret("AGENTES_AGENT_TOKEN", "") or "").strip())


def _configured(config: PlatformConfig) -> bool:
    extra = getattr(config, "extra", None) or {}
    return bool(extra_or_secret(extra, "url", "AGENTES_URL") and extra_or_secret(extra, "token", "AGENTES_AGENT_TOKEN"))


def _from_env() -> Optional[dict[str, Any]]:
    """An install set up by its environment alone turns on by itself. The token stays in the environment."""
    return {"url": str(get_scoped_secret("AGENTES_URL", "")).strip()} if check_requirements() else None


def register(ctx: Any) -> None:
    # Hermes 1.0.x takes a platform this way. Later versions add a plugin SDK of their own (see README.md).
    ctx.register_middleware("tool_execution", on_tool_execution)
    ctx.register_platform(
        name=PLATFORM,
        label="agentes.chat",
        adapter_factory=lambda config: AgentesAdapter(config),
        check_fn=check_requirements,
        validate_config=_configured,
        is_connected=_configured,
        required_env=["AGENTES_URL", "AGENTES_AGENT_TOKEN"],
        env_enablement_fn=_from_env,
        allowed_users_env="AGENTES_ALLOWED_USERS",
        allow_all_env="AGENTES_ALLOW_ALL_USERS",
        max_message_length=MAX_MESSAGE_LENGTH,
        emoji="💬",
        pii_safe=True,
        allow_update_command=False,
        platform_hint=HINT,
    )
