"""The calls of agentes.chat's external agent API (`/api/external-agent/v1`), and nothing about Hermes."""

from __future__ import annotations

from typing import Any, Optional
from urllib.parse import urlsplit

import httpx

LOOPBACK = frozenset({"localhost", "127.0.0.1", "::1"})
#: The server holds a claim open up to 25 seconds; anything slower than this is a dead connection.
CLAIM_WAIT_SECONDS = 20
CLAIM_TIMEOUT = httpx.Timeout(40.0, connect=10.0)
CALL_TIMEOUT = httpx.Timeout(20.0, connect=10.0)


class Unavailable(Exception):
    """No answer, or one that says to try again: the same call may be sent again."""

    def __init__(self, message: str, retry_after: float = 0.0):
        super().__init__(message)
        self.retry_after = retry_after


class Refused(Exception):
    """The server answered no. Sending it again changes nothing."""

    def __init__(self, status: int, code: str):
        super().__init__(f"HTTP {status} {code}")
        self.status = status
        self.code = code

    @property
    def unauthorized(self) -> bool:
        return self.status == 401

    @property
    def replaced(self) -> bool:
        return self.code == "external_agent.session_replaced"

    @property
    def over(self) -> bool:
        return self.status == 404 or self.code == "external_agent.turn_closed"

    @property
    def unclaimed(self) -> bool:
        return self.code == "external_agent.turn_not_claimed"


def checked_url(raw: str) -> str:
    """The server's origin. The token goes with every call, so plain http is for this machine alone."""
    url = (raw or "").strip().rstrip("/")
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username or parts.query or parts.fragment:
        raise ValueError("AGENTES_URL must be an address such as https://app.agentes.chat")
    if parts.scheme == "http" and parts.hostname not in LOOPBACK:
        raise ValueError("AGENTES_URL must use https (plain http is accepted for this machine only)")
    return url


def _error_code(response: httpx.Response) -> str:
    try:
        body = response.json()
    except ValueError:
        return ""
    error = body.get("error") if isinstance(body, dict) else None
    if isinstance(error, dict):
        return str(error.get("code") or "")
    return str(error or "") if isinstance(body, dict) else ""


class AgentesClient:
    def __init__(self, url: str, token: str, *, transport: Optional[httpx.AsyncBaseTransport] = None):
        self._epoch = 0
        self._http = httpx.AsyncClient(
            base_url=f"{checked_url(url)}/api/external-agent/v1",
            headers={"Authorization": f"Bearer {token}"},
            timeout=CALL_TIMEOUT,
            # A redirect would carry the token elsewhere.
            follow_redirects=False,
            transport=transport,
        )

    async def close(self) -> None:
        await self._http.aclose()

    async def _post(self, path: str, body: dict[str, Any], timeout: httpx.Timeout = CALL_TIMEOUT) -> dict[str, Any]:
        try:
            response = await self._http.post(path, json=body, timeout=timeout)
        except httpx.HTTPError as exc:
            # The exception's own words may name the address, never the token (it is in a header).
            raise Unavailable(f"{type(exc).__name__}") from exc
        if response.status_code == 429 or response.status_code >= 500:
            try:
                wait = float(response.headers.get("retry-after", "0"))
            except ValueError:
                wait = 0.0
            raise Unavailable(f"HTTP {response.status_code}", retry_after=min(max(wait, 0.0), 300.0))
        code = "" if response.is_success else _error_code(response)
        # Paused with the other agents: it goes on once they do, so the answer is kept and sent again.
        if code == "external_agent.paused":
            raise Unavailable("the agent is paused", retry_after=30.0)
        if not response.is_success:
            raise Refused(response.status_code, code)
        try:
            data = response.json()
        except ValueError as exc:
            raise Unavailable("an answer that is not JSON") from exc
        if not isinstance(data, dict):
            raise Unavailable("an answer of another shape")
        return data

    async def open_session(self, client: str) -> dict[str, Any]:
        session = await self._post("/session", {"client": client})
        self._epoch = int(session["epoch"])
        return session

    async def claim(self, wait_seconds: int = CLAIM_WAIT_SECONDS) -> Optional[dict[str, Any]]:
        body = {"epoch": self._epoch, "wait_seconds": wait_seconds}
        return (await self._post("/turns/claim", body, CLAIM_TIMEOUT)).get("turn")

    async def heartbeat(self, turn_id: str) -> bool:
        return bool((await self._post(f"/turns/{turn_id}/heartbeat", {"epoch": self._epoch})).get("open"))

    async def reply(self, turn_id: str, text: str) -> str:
        posted = await self._post(f"/turns/{turn_id}/reply", {"epoch": self._epoch, "text": text})
        return str(posted["message_id"])

    async def ack(self, turn_id: str) -> None:
        await self._post(f"/turns/{turn_id}/ack", {"epoch": self._epoch})

    async def fail(self, turn_id: str, reason: str, detail: str = "") -> None:
        body: dict[str, Any] = {"epoch": self._epoch, "reason": reason}
        if detail:
            body["detail"] = detail[:300]
        await self._post(f"/turns/{turn_id}/fail", body)
