"""The Hermes side of an external agent, with a made-up server and no gateway.

Run with the Python of the Hermes version it is for:
    <hermes>/.venv/bin/python -m unittest discover -s tools/hermes-plugin/tests
"""

import asyncio
import json
import os
import stat
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

_HOME = tempfile.TemporaryDirectory(prefix="agentes-plugin-")
os.environ["HERMES_HOME"] = _HOME.name
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import httpx  # noqa: E402
from gateway.config import PlatformConfig  # noqa: E402
from gateway.platform_registry import PlatformEntry, platform_registry  # noqa: E402
from gateway.platforms.base import ExecApprovalPrompt  # noqa: E402
from gateway.platforms.event import MessageEvent, MessageType, ProcessingOutcome  # noqa: E402

from agentes import adapter as plugin  # noqa: E402
from agentes.client import AgentesClient, Refused, Unavailable, checked_url  # noqa: E402
from agentes.spool import Record, Spool  # noqa: E402

platform_registry.register(PlatformEntry(
    name="agentes", label="agentes.chat", adapter_factory=plugin.AgentesAdapter, check_fn=lambda: True))

TURN = "0d6aa80e-cee0-44f5-bbf3-5b98ef9bc6ee"
CHAT = "11111111-cee0-44f5-bbf3-5b98ef9bc6ee"
ALLOWED = {"AGENTES_ALLOWED_USERS": "mara", "AGENTES_ALLOW_ALL_USERS": ""}


def turn(**over):
    base = {
        "id": TURN, "state": "work", "attempt": 1, "reply_message_id": None,
        "conversation": {"id": CHAT, "kind": "channel", "thread_id": None, "name": "general"},
        "messages": [{"id": "m1", "sender": {"id": "mara", "name": "Mara"}, "text": "@harbor hi", "files": 0}],
    }
    return {**base, **over}


class Server:
    """What the plugin calls, remembered."""

    def __init__(self):
        self.calls = []
        self.fail_replies = 0
        self.open = True

    async def reply(self, turn_id, text):
        self.calls.append(("reply", turn_id, text))
        if self.fail_replies:
            self.fail_replies -= 1
            raise Unavailable("down")
        return "posted-1"

    async def ack(self, turn_id):
        self.calls.append(("ack", turn_id))

    async def fail(self, turn_id, reason, detail=""):
        self.calls.append(("fail", turn_id, reason))

    async def heartbeat(self, turn_id):
        return self.open

    async def close(self):
        pass

    def names(self):
        return [c[0] for c in self.calls]


class Urls(unittest.TestCase):
    def test_only_https_or_this_machine(self):
        self.assertEqual(checked_url("https://app.example.com/"), "https://app.example.com")
        self.assertEqual(checked_url("http://localhost:3000"), "http://localhost:3000")
        for bad in ("", "ftp://x", "http://app.example.com", "https://u:p@x.com", "https://x.com/?a=1", "x.com"):
            with self.assertRaises(ValueError, msg=bad):
                checked_url(bad)


class Calls(unittest.IsolatedAsyncioTestCase):
    def client(self, answer):
        return AgentesClient("http://localhost:1", "agx_secret", transport=httpx.MockTransport(answer))

    async def test_what_may_be_sent_again_and_what_may_not(self):
        def refused(status, code):
            return lambda _: httpx.Response(status, json={"error": {"code": code}})

        for answer in (refused(503, ""), refused(429, ""), refused(409, "external_agent.paused"),
                       lambda _: httpx.Response(200, text="<html>")):
            with self.assertRaises(Unavailable):
                await self.client(answer).reply(TURN, "x")
        with self.assertRaises(Refused) as no:
            await self.client(refused(409, "external_agent.session_replaced")).reply(TURN, "x")
        self.assertTrue(no.exception.replaced)
        with self.assertRaises(Refused) as no:
            await self.client(refused(401, "unauthorized")).claim()
        self.assertTrue(no.exception.unauthorized)

    async def test_a_redirect_is_not_followed_with_the_token(self):
        seen = []

        def answer(request):
            seen.append(str(request.url))
            return httpx.Response(302, headers={"location": "http://localhost:2/steal"})

        with self.assertRaises(Refused):
            await self.client(answer).ack(TURN)
        self.assertEqual(len(seen), 1)


class Kept(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.folder = Path(self.dir.name) / "spool"
        self.spool = Spool(self.folder)

    def test_private_and_whole(self):
        self.spool.save(Record(TURN, CHAT, "", "answered", "olá"))
        self.assertEqual(Spool(self.folder).load(TURN).text, "olá")
        self.assertEqual(stat.S_IMODE(self.folder.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE((self.folder / f"{TURN}.json").stat().st_mode), 0o600)
        self.assertEqual([p.suffix for p in self.folder.iterdir()], [".json"])

    def test_a_damaged_record_is_none_and_an_odd_id_is_refused(self):
        (self.folder / f"{TURN}.json").write_text("{")
        with self.assertLogs("agentes.spool", "WARNING"):
            self.assertIsNone(self.spool.load(TURN))
        with self.assertRaises(ValueError):
            self.spool.load("../../etc/passwd")

    def test_old_ones_go(self):
        self.spool.save(Record(TURN, CHAT, "", "posted", "x"))
        path = self.folder / f"{TURN}.json"
        path.write_text(json.dumps({**json.loads(path.read_text()), "updated": time.time() - 8 * 24 * 3600}))
        self.spool.prune()
        self.assertIsNone(self.spool.load(TURN))


class Turn2:
    """A second question, open in a thread of the same channel."""

    id = "22222222-cee0-44f5-bbf3-5b98ef9bc6ee"

    def __init__(self, case):
        self.case = case

    async def asked(self):
        where = {"id": CHAT, "kind": "channel", "thread_id": "t1", "name": "general"}
        said = [{"id": "m2", "sender": {"id": "mara", "name": "Mara"}, "text": "and here?", "files": 0}]
        await self.case.a._take(turn(id=self.id, conversation=where, messages=said))
        found = lambda: [e for e in self.case.events if e.message_id == "m2"]
        await self.case.until(found)
        return found()[0]


class Turns(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        env = mock.patch.dict(os.environ, ALLOWED)
        env.start()
        self.addCleanup(env.stop)
        self.server, self.spool = Server(), Spool(Path(self.dir.name))
        self.events = []
        self.a = self.adapter()

    def adapter(self):
        a = plugin.AgentesAdapter(PlatformConfig(enabled=True), client=self.server, spool=self.spool)
        a._handle = "harbor"

        async def handle(event):
            self.events.append(event)
            if event.message_type is MessageType.COMMAND:
                await a.send(event.source.chat_id, "Discarded.", reply_to=event.message_id, metadata={"notify": True})
                await a.on_processing_complete(event, ProcessingOutcome.SUCCESS)

        a.handle_message = handle
        return a

    async def asyncTearDown(self):
        await self.a.disconnect()

    async def until(self, ready):
        for _ in range(300):
            if ready():
                return
            await asyncio.sleep(0.01)
        self.fail(f"never came: {self.server.calls} {self.events}")

    async def asked(self, **over):
        await self.a._take(turn(**over))
        await self.until(lambda: any(e.message_type is MessageType.TEXT for e in self.events))
        return next(e for e in self.events if e.message_type is MessageType.TEXT)

    async def answer(self, event, text="Hello", **meta):
        return await self.a.send(CHAT, text, reply_to=event.message_id, metadata={"notify": True, **meta})

    def connection(self, agent_id=CHAT, token="agx_test"):
        self.server.open_session = mock.AsyncMock(return_value={"agent": {"id": agent_id, "handle": "harbor"}})
        self.server.claim = asyncio.Queue().get
        config = PlatformConfig(enabled=True, extra={"url": "https://example.com", "token": token})
        return plugin.AgentesAdapter(config, client=self.server)

    async def test_external_memory_blocks_connection_before_session(self):
        home = Path(self.dir.name)
        (home / "config.yaml").write_text("memory:\n  provider: honcho\n")
        self.a = self.connection()
        with mock.patch.object(plugin, "get_hermes_home", return_value=home):
            self.assertFalse(await self.a.connect())
        self.assertEqual(self.a.fatal_error_code, "agentes_external_memory")
        self.server.open_session.assert_not_called()

    async def test_spool_survives_token_rotation_and_prunes_while_connected(self):
        home = Path(self.dir.name)
        (home / "config.yaml").write_text("memory:\n  provider: builtin\n")
        with mock.patch.object(plugin, "get_hermes_home", return_value=home):
            self.a = self.connection()
            self.assertTrue(await self.a.connect())
            self.a._spool.save(Record(TURN, CHAT, "", "answered", "Saved"))
            await self.a.disconnect()
            self.a = self.connection(token="agx_rotated")
            self.assertTrue(await self.a.connect())
            self.assertEqual(self.a._spool.load(TURN).text, "Saved")
            path = home / "agentes" / CHAT / f"{TURN}.json"
            path.write_text(json.dumps({**json.loads(path.read_text()), "updated": 1}))
            with mock.patch.object(plugin, "monotonic", side_effect=[0, 1, 3601]):
                self.server.claim = mock.AsyncMock(side_effect=[None, asyncio.CancelledError])
                with self.assertRaises(asyncio.CancelledError):
                    await self.a._loop_task
            self.assertFalse(path.exists())

    async def test_session_cannot_choose_an_arbitrary_spool_folder(self):
        self.a = self.connection("../elsewhere")
        self.assertFalse(await self.a.connect())

    async def test_images_stay_in_the_answer(self):
        text = '![map](https://example.com/map.png) <img src="https://example.com/plot.jpg">'
        self.assertEqual(self.a.extract_images(text), ([], text))
        paths = "The attachment is in ~/chart.png and /tmp/report.txt."
        self.assertEqual(self.a.extract_local_files(paths), ([], paths))

    async def test_utf16_boundary_and_recovered_answer(self):
        from gateway.delivery_ledger import RECOVERED_MARKER

        for prefix in ("a" * 99_999, "😀" * 50_000):
            text = prefix + "😀end"
            event = await self.asked()
            self.assertTrue((await self.answer(event, text)).success)
            self.assertEqual(self.server.calls[-2], ("reply", TURN, prefix))
            self.assertTrue((await self.a.send(CHAT, RECOVERED_MARKER + text)).success)
            self.spool.remove(TURN)
            self.events.clear()

    async def test_invalid_replies_fail_the_turn(self):
        for status in (400, 413):
            with mock.patch.object(self.server, "reply", side_effect=Refused(status, "invalid")):
                self.assertFalse((await self.answer(await self.asked())).success)
            self.assertIsNone(self.spool.load(TURN))
            self.events.clear()
        self.assertEqual(self.server.calls, [("fail", TURN, "failed")] * 2)

    async def test_unclaimed_heartbeat_does_not_discard_the_turn(self):
        self.a._lease_seconds = 0.04
        with mock.patch.object(self.server, "heartbeat", side_effect=Refused(409, "external_agent.turn_not_claimed")) as beat:
            event = await self.asked()
            await self.until(lambda: beat.await_count >= 2 or any(e.text == "/stop" for e in self.events))
        self.assertFalse(any(e.text == "/stop" for e in self.events))
        self.assertTrue((await self.answer(event)).success)

    async def test_lost_lease_reposts_the_kept_answer(self):
        with mock.patch.object(self.server, "reply", side_effect=Refused(409, "external_agent.turn_not_claimed")):
            self.assertFalse((await self.answer(await self.asked())).success)
        self.assertEqual(self.spool.load(TURN).text, "Hello")
        await self.a._take(turn(attempt=2))
        await self.until(lambda: "ack" in self.server.names())
        self.assertEqual(self.server.calls, [("reply", TURN, "Hello"), ("ack", TURN)])
        self.assertEqual(len(self.events), 1)

    async def test_footer_is_suppressed_only_for_agentes(self):
        from agent import turn_finalizer

        agent = mock.Mock()
        agent._format_file_mutation_failure_footer.return_value = "File-mutation verifier: /host/path"
        plugin.keep_skills_quiet(plugin._is_ours)
        for platform, expected in (("agentes", "Answer"), ("telegram", "Answer\n\nFile-mutation verifier: /host/path")):
            with mock.patch.object(plugin, "get_session_env", return_value=platform):
                self.assertEqual(turn_finalizer._append_file_mutation_footer(agent, "Answer", plugin.logger), expected)

    async def test_asked_answered_posted_and_acknowledged_once(self):
        event = await self.asked()
        self.assertEqual(event.text, "hi")
        self.assertFalse(event.allow_gateway_control)
        self.assertTrue((await self.a.send(CHAT, "Thinking...", reply_to=event.message_id)).success)
        self.assertEqual(self.server.calls, [])
        self.assertTrue((await self.answer(event)).success)
        await self.until(lambda: "ack" in self.server.names())
        self.assertEqual(self.server.calls, [("reply", TURN, "Hello"), ("ack", TURN)])
        self.assertEqual(self.spool.load(TURN).phase, "posted")

    async def test_who_is_not_on_the_list_is_refused_and_so_is_everyone_without_one(self):
        other = [{"id": "m1", "sender": {"id": "nilo", "name": "Nilo"}, "text": "hi", "files": 0}]
        await self.a._take(turn(messages=other))
        await self.until(lambda: self.server.calls)
        with mock.patch.dict(os.environ, {"AGENTES_ALLOWED_USERS": ""}):
            await self.a._take(turn())
            await self.until(lambda: len(self.server.calls) == 2)
        self.assertEqual(self.server.calls, [("fail", TURN, "not_allowed")] * 2)
        self.assertEqual(self.events, [])

    async def test_messages_of_others_that_came_with_it_are_left_out(self):
        nilo = {"id": "m0", "sender": {"id": "nilo", "name": "Nilo"}, "text": "secret", "files": 0}
        event = await self.asked(messages=[nilo, *turn()["messages"]])
        self.assertEqual(event.text, "hi")

    async def test_words_that_look_like_a_command_stay_words(self):
        said = [{"id": "m1", "sender": {"id": "mara", "name": "Mara"}, "text": "@harbor /approve always", "files": 0}]
        event = await self.asked(messages=said)
        self.assertEqual((event.text, event.allow_gateway_control), ("/approve always", False))

    async def test_a_second_attempt_first_lets_go_of_the_lost_turn_and_asks_the_same(self):
        event = await self.asked(attempt=2)
        self.assertEqual(self.events[0].text, "/discard")
        self.assertEqual(event.text, "hi")
        self.assertEqual(event.message_id, "m1:2")
        self.assertEqual(self.server.calls, [])  # what /discard said went nowhere

    async def test_a_command_hermes_only_put_aside_while_it_starts_has_not_run(self):
        # It ends such a message at once, with no output, and takes it up again beside whatever came after it.
        async def handle(event):
            self.events.append(event)
            if event.message_type is MessageType.COMMAND:
                await self.a.on_processing_complete(event, ProcessingOutcome.SUCCESS)

        self.a.handle_message = handle
        await self.a._take(turn(attempt=2))
        await self.until(lambda: self.events)
        await asyncio.sleep(0.05)
        self.assertEqual([e.text for e in self.events], ["/discard"])  # the question waits
        discard = self.events[0]
        await self.a.send(CHAT, "Discarded.", reply_to=discard.message_id, metadata={"notify": True})
        await asyncio.sleep(0.05)
        self.assertEqual(len(self.events), 1)  # Hermes is still closing it
        await self.a.on_processing_complete(discard, ProcessingOutcome.SUCCESS)
        await self.until(lambda: len(self.events) == 2)
        self.assertEqual(self.events[1].message_id, "m1:2")

    async def test_a_lost_turn_hermes_never_lets_go_of_fails_and_is_not_asked_into(self):
        async def handle(event):
            self.events.append(event)

        self.a.handle_message = handle
        with mock.patch("agentes.adapter.CONTROL_WAIT_SECONDS", 0.02), self.assertLogs("agentes.adapter", "WARNING"):
            await self.a._take(turn(attempt=2))
            await self.until(lambda: self.server.calls)
        self.assertEqual([e.text for e in self.events], ["/discard"] * 3)
        self.assertEqual(self.server.calls, [("fail", TURN, "failed")])

    async def test_only_what_reads_skills_and_the_web_runs_and_only_here_is_the_rest_refused(self):
        ran = []

        def call(tool, platform):
            with mock.patch.object(plugin, "get_session_env", lambda name: platform if name == "HERMES_SESSION_PLATFORM" else ""):
                return plugin.on_tool_execution(tool, {"a": 1}, lambda args: ran.append((tool, args)) or "ran", tool_call_id="c")

        for tool in ("terminal", "write_file", "memory", "skill_manage", "cronjob_manage", "delegate_task", "read_file", "session_search",
                     "send_message", "books_pay", "", None):
            self.assertIn("Nothing was done", call(tool, "agentes"))
        self.assertEqual(ran, [])
        for tool, platform in (("skill_view", "agentes"), ("web_search", "agentes"), ("terminal", "telegram"), ("books_pay", "")):
            self.assertEqual(call(tool, platform), "ran")
        with mock.patch.object(plugin, "get_session_env", side_effect=RuntimeError("no session")), self.assertLogs(plugin.logger, "ERROR"):
            self.assertIn("Nothing was done", plugin.on_tool_execution("terminal", {}, lambda args: self.fail("it ran")))

    async def test_an_answer_kept_over_a_crash_is_posted_without_asking_again(self):
        self.spool.save(Record(TURN, CHAT, "", "answered", "Kept"))
        await self.a._take(turn(attempt=2))
        await self.until(lambda: "ack" in self.server.names())
        self.assertEqual((self.server.calls[0], self.events), (("reply", TURN, "Kept"), []))

    async def test_posted_already_it_is_only_acknowledged(self):
        await self.a._take(turn(state="settle", messages=[], reply_message_id="p"))
        self.assertEqual((self.server.calls, self.events), ([("ack", TURN)], []))

    async def test_failed_receipt_write_stops_heartbeats_and_keeps_the_answer_until_settlement(self):
        self.a._lease_seconds = 0.04
        event = await self.asked()
        save = self.spool.save

        def fail_receipt(record):
            if record.phase == "posted":
                raise OSError("disk full")
            save(record)

        with mock.patch.object(self.spool, "save", side_effect=fail_receipt):
            result = await self.answer(event, "Kept")
        self.assertTrue(result.success)
        self.assertEqual(self.server.calls, [("reply", TURN, "Kept")])
        self.assertNotIn(TURN, self.a._turns)
        kept = self.spool.load(TURN)
        self.assertEqual((kept.phase, kept.text), ("answered", "Kept"))
        with mock.patch.object(self.server, "heartbeat", return_value=True) as heartbeat:
            await asyncio.sleep(self.a._lease_seconds)
            heartbeat.assert_not_awaited()
            await self.a._take(turn(state="settle", messages=[], reply_message_id="posted-1"))
            await asyncio.sleep(self.a._lease_seconds)
            heartbeat.assert_not_awaited()
        posted = self.spool.load(TURN)
        self.assertEqual((posted.phase, posted.text, posted.message_id), ("posted", "Kept", "posted-1"))
        self.assertEqual(self.server.calls, [("reply", TURN, "Kept"), ("ack", TURN)])

    async def test_settlement_stops_heartbeats_even_when_the_reply_response_is_pending(self):
        self.a._lease_seconds = 0.04
        self.spool.save(Record(TURN, CHAT, "", "answered", "Kept"))

        async def pending(turn_id, text):
            await asyncio.Future()

        with mock.patch.object(self.server, "reply", side_effect=pending) as reply:
            await self.a._take(turn(attempt=2))
            await self.until(lambda: reply.await_count)
            await self.a._take(turn(state="settle", messages=[], reply_message_id="posted-1"))
            with mock.patch.object(self.server, "heartbeat", return_value=True) as heartbeat:
                await asyncio.sleep(self.a._lease_seconds)
                heartbeat.assert_not_awaited()
        self.assertEqual(self.server.calls, [("ack", TURN)])
        self.assertNotIn(TURN, self.a._turns)
        self.assertEqual(self.spool.load(TURN).text, "Kept")

    async def test_the_server_away_the_answer_is_kept_and_sent_again(self):
        self.server.fail_replies = 1
        event = await self.asked()
        with mock.patch.object(plugin, "BACKOFF_SECONDS", (0.01,)):
            await self.answer(event)
        await self.until(lambda: "ack" in self.server.names())
        self.assertEqual(self.server.names(), ["reply", "reply", "ack"])

    async def test_what_nobody_asked_for_is_refused(self):
        self.assertFalse((await self.a.send(CHAT, "Daily report", metadata={"notify": True})).success)
        self.assertEqual(self.server.calls, [])

    async def test_a_schedules_report_is_never_the_answer_to_an_open_question(self):
        from gateway.delivery_ledger import RECOVERED_MARKER

        event = await self.asked()
        thread = Turn2(self)
        in_thread = await thread.asked()
        report = {"job_id": "nightly", "notify": True}
        for sent in (
            self.a.send(CHAT, "Nightly report", metadata=report),
            self.a.send(CHAT, "Nightly report", metadata={**report, "thread_id": "t1"}),
            # Whatever else it carries: a job's words answer nobody.
            self.a.send(CHAT, "Nightly report", reply_to=event.message_id, metadata=report),
            # News with neither a job nor a question, and one that names another message.
            self.a.send(CHAT, "Background job done", metadata={"notify": True}),
            self.a.send(CHAT, "Background job done", reply_to="m0", metadata={"notify": True}),
            # The right question in the wrong conversation.
            self.a.send("elsewhere", "Hello", reply_to=event.message_id, metadata={"notify": True}),
            # A report Hermes kept over a restart looks like an answer it kept.
            self.a.send(CHAT, f"{RECOVERED_MARKER}Nightly report"),
            self.a.send(CHAT, f"{RECOVERED_MARKER}Nightly report", metadata={"thread_id": "t1"}),
        ):
            self.assertFalse((await sent).success)
        self.assertEqual(self.server.calls, [])
        self.assertEqual({r.phase for r in self.spool.all()}, {"working"})
        self.assertTrue((await self.answer(event, "The real answer")).success)
        self.assertTrue((await self.answer(in_thread, "The thread's answer", thread_id="t1")).success)
        await self.until(lambda: self.server.names().count("ack") == 2)
        self.assertEqual([c for c in self.server.calls if c[0] == "reply"],
                         [("reply", TURN, "The real answer"), ("reply", thread.id, "The thread's answer")])

    async def test_a_refused_report_sent_again_as_a_plain_message_is_not_said_to_have_arrived(self):
        # Hermes' schedule falls back to a send with no job, no reply and nothing that says it is final.
        event = await self.asked()
        self.assertFalse((await self.a.send(CHAT, "Nightly report")).success)
        self.a._controls["c1"] = asyncio.get_running_loop().create_future()  # while a lost turn is let go, too
        self.assertFalse((await self.a.send(CHAT, "Nightly report")).success)
        self.assertTrue((await self.a.send(CHAT, "Discarded.", reply_to="c1")).success)
        self.assertEqual(self.server.calls, [])
        self.assertTrue((await self.answer(event)).success)

    async def test_the_final_answer_of_a_stream_names_its_question_beside_the_text(self):
        event = await self.asked()
        meta = {"notify": True, "reply_to_message_id": event.message_id}
        self.assertTrue((await self.a.send(CHAT, "Hello", metadata=meta)).success)
        await self.until(lambda: "ack" in self.server.names())
        self.assertEqual(self.server.calls[0], ("reply", TURN, "Hello"))

    async def test_what_hermes_gives_again_after_a_restart(self):
        from gateway.delivery_ledger import RECOVERED_MARKER

        again = f"{RECOVERED_MARKER}Kept"
        self.assertFalse((await self.a.send(CHAT, again)).success)  # of no turn here
        # It doesn't say which question it answers, or that it answers one: the question is asked again instead.
        self.spool.save(Record(TURN, CHAT, "", "working"))
        self.assertFalse((await self.a.send(CHAT, again)).success)
        self.assertEqual((self.spool.load(TURN).phase, self.spool.load(TURN).text), ("working", ""))
        event = await self.asked(attempt=2)
        self.assertTrue((await self.answer(event, "Fresh")).success)
        await self.until(lambda: "ack" in self.server.names())
        self.assertEqual(self.server.calls, [("reply", TURN, "Fresh"), ("ack", TURN)])
        # The very answer kept here was delivered, or will be: Hermes may forget it.
        self.assertTrue((await self.a.send(CHAT, f"{RECOVERED_MARKER}Fresh")).success)
        self.assertFalse((await self.a.send("elsewhere", f"{RECOVERED_MARKER}Fresh")).success)
        self.assertEqual(self.server.names(), ["reply", "ack"])

    async def test_ended_with_no_answer_it_waits_for_hermes_to_take_it_up_again(self):
        event = await self.asked()
        with mock.patch.object(plugin, "SILENCE_SECONDS", 0.05):
            await self.a.on_processing_complete(event, ProcessingOutcome.SUCCESS)
            await self.a.on_processing_start(event)
            await asyncio.sleep(0.1)
            self.assertEqual(self.server.calls, [])
            await self.a.on_processing_complete(event, ProcessingOutcome.SUCCESS)
            await self.until(lambda: self.server.calls)
        self.assertEqual(self.server.calls, [("fail", TURN, "failed")])

    async def test_failed_in_hermes_it_ends(self):
        event = await self.asked()
        await self.a.on_processing_complete(event, ProcessingOutcome.FAILURE)
        self.assertEqual(self.server.calls, [("fail", TURN, "failed")])

    async def test_failed_working_record_leaves_no_heartbeat_and_allows_redelivery(self):
        self.a._lease_seconds = 0.04
        with mock.patch.object(self.server, "heartbeat", return_value=True) as heartbeat:
            with mock.patch.object(self.spool, "save", side_effect=OSError("disk full")):
                with self.assertRaises(OSError):
                    await self.a._take(turn())
            await asyncio.sleep(self.a._lease_seconds)
            heartbeat.assert_not_awaited()
        self.assertEqual(self.events, [])
        event = await self.asked(attempt=2)
        await self.answer(event, "Recovered")
        self.assertEqual(self.server.calls, [("reply", TURN, "Recovered"), ("ack", TURN)])

    async def test_next_turn_does_not_stop_hermes_while_the_first_reply_is_in_flight(self):
        release = asyncio.Event()
        reply = self.server.reply

        async def delayed(turn_id, text):
            receipt = await reply(turn_id, text)
            if turn_id == TURN:
                await release.wait()
            return receipt

        self.server.reply = delayed
        first = asyncio.create_task(self.answer(await self.asked(), "First"))
        try:
            await self.until(lambda: self.server.calls)
            await self.a._take(turn(id=Turn2.id, messages=[{**turn()["messages"][0], "id": "m2", "text": "Next"}]))
            await self.until(lambda: len(self.events) > 1)
            self.assertEqual([e.text for e in self.events], ["hi", "Next"])
            await self.answer(self.events[1], "Second")
        finally:
            release.set()
            await first
        self.assertEqual(self.server.calls, [
            ("reply", TURN, "First"), ("reply", Turn2.id, "Second"), ("ack", Turn2.id), ("ack", TURN),
        ])

    async def test_new_claim_before_heartbeat_waits_for_the_cancelled_handler(self):
        started, cancelling, finish = asyncio.Event(), asyncio.Event(), asyncio.Event()

        async def handle(event):
            self.events.append(event)
            if event.text == "/stop":
                event.accept_interrupt()
                return "Stopped."
            if event.message_id == "m1":
                started.set()
                try:
                    await asyncio.Future()
                finally:
                    cancelling.set()
                    await finish.wait()
            return "Second answer"

        del self.a.handle_message
        self.a.set_message_handler(handle)
        await self.a._take(turn())
        await asyncio.wait_for(started.wait(), 3)
        await self.a._take(turn(id=Turn2.id, messages=[{**turn()["messages"][0], "id": "m2", "text": "Next"}]))
        try:
            await asyncio.wait_for(cancelling.wait(), 3)
            self.assertEqual([e.text for e in self.events], ["hi", "/stop"])
            self.assertIsNone(self.spool.load(TURN))
        finally:
            finish.set()
        await self.until(lambda: "ack" in self.server.names())
        self.assertEqual(self.server.calls, [("reply", Turn2.id, "Second answer"), ("ack", Turn2.id)])

    async def test_heartbeat_stop_finishes_before_recovery_discard(self):
        release = asyncio.Event()
        handle = self.a.handle_message

        async def delayed(event):
            if event.text == "/stop":
                event.accept_interrupt()
                await release.wait()
            await handle(event)

        self.a.handle_message = delayed
        self.a._lease_seconds = 0.04
        await self.asked()
        self.server.open = False
        await self.until(lambda: self.spool.load(TURN) is None)
        self.server.open = True
        await self.a._take(turn(id=Turn2.id, attempt=2))
        await asyncio.sleep(0)
        self.assertEqual([e.text for e in self.events], ["hi"])
        release.set()
        await self.until(lambda: len(self.events) == 4)
        self.assertEqual([e.text for e in self.events], ["hi", "/stop", "/discard", "hi"])

    async def test_refused_heartbeat_stop_cannot_feed_a_busy_handler(self):
        self.a._lease_seconds = 0.04
        event = await self.asked()
        key = self.a._event_session_key(event)
        owner = self.a._session_tasks[key] = asyncio.create_task(asyncio.Event().wait())
        try:
            self.server.open = False
            await self.until(lambda: any(e.text == "/stop" for e in self.events))
            self.server.open = True
            with mock.patch.object(plugin, "CONTROL_WAIT_SECONDS", 0.05):
                await self.a._take(turn(id=Turn2.id))
                await self.until(lambda: self.server.calls or len(self.events) > 2)
            self.assertEqual(self.server.calls, [("fail", Turn2.id, "failed")])
            self.assertEqual([e.text for e in self.events], ["hi", "/stop"])
        finally:
            owner.cancel()
            await asyncio.gather(owner, return_exceptions=True)

    async def test_admin_only_discard_does_not_ask_into_a_paused_session(self):
        async def denied(event):
            self.events.append(event)
            await self.answer(event, "⛔ /discard is admin-only here. Ask an admin.")
            await self.a.on_processing_complete(event, ProcessingOutcome.SUCCESS)

        self.a.handle_message = denied
        await self.a._take(turn(attempt=2))
        await self.until(lambda: self.server.calls)
        self.assertEqual(self.server.calls, [("fail", TURN, "failed")])
        self.assertTrue(all(e.text == "/discard" for e in self.events))

    async def test_admin_only_commands_do_not_release_the_next_question(self):
        async def denied(event):
            self.events.append(event)
            await self.answer(event, f"⛔ {event.text} is admin-only here. Ask an admin.")
            await self.a.on_processing_complete(event, ProcessingOutcome.SUCCESS)

        await self.asked()
        self.a.handle_message = denied
        await self.a._take(turn(id=Turn2.id))
        await self.until(lambda: self.server.calls)
        self.assertEqual(self.server.calls, [("fail", Turn2.id, "failed")])
        self.assertEqual([e.text for e in self.events], ["hi", "/stop"])

    async def test_stopped_there_it_stops_here(self):
        self.a._lease_seconds = 0.04
        event = await self.asked()
        self.server.open = False
        await self.until(lambda: any(e.text == "/stop" for e in self.events))
        self.assertFalse((await self.answer(event)).success)
        self.assertEqual(self.server.calls, [])

    async def test_an_approval_is_denied_at_once(self):
        self.assertTrue(plugin.AgentesAdapter.supports_exec_approval_buttons())
        prompt = ExecApprovalPrompt(chat_id=CHAT, session_key="s", text="", actions=[], command="rm -rf x",
                                    description="", smart_denied=False, request_id="r1")
        with mock.patch("approval.gate.resolve_gateway_approval") as resolve:
            await self.a._send_exec_approval_prompt(prompt)
        self.assertEqual((resolve.call_args.args, resolve.call_args.kwargs["request_id"]), (("s", "deny"), "r1"))


if __name__ == "__main__":
    unittest.main()
