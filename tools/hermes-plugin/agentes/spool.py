"""What must outlive this process about each turn, one small file each.

``working``  handed to Hermes; no answer yet.
``answered`` Hermes answered; the text is here and may not be posted yet.
``posted``   the server has it. Kept a while, so a redelivery of the same answer is recognised.

Every change is a new file moved over the old one and synced, so a crash leaves the one or the other.
"""

from __future__ import annotations

import json
import logging
import os
import re
import time
from dataclasses import asdict, dataclass, fields
from pathlib import Path
from typing import Iterator, Optional

logger = logging.getLogger(__name__)

KEEP_POSTED_SECONDS = 7 * 24 * 3600
_SAFE_ID = re.compile(r"[0-9a-fA-F-]{8,64}")


@dataclass
class Record:
    turn_id: str
    chat_id: str
    thread_id: str
    phase: str = "working"
    text: str = ""
    message_id: str = ""
    updated: float = 0.0

    @property
    def conversation(self) -> tuple[str, str]:
        return self.chat_id, self.thread_id


class Spool:
    def __init__(self, folder: Path):
        self._folder = folder
        folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        # Answers are private: an existing folder is closed to others too.
        os.chmod(folder, 0o700)

    def _path(self, turn_id: str) -> Path:
        if not _SAFE_ID.fullmatch(turn_id):
            raise ValueError("not a turn id")
        return self._folder / f"{turn_id}.json"

    def save(self, record: Record) -> None:
        record.updated = time.time()
        path = self._path(record.turn_id)
        part = path.with_suffix(".part")
        fd = os.open(part, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            json.dump(asdict(record), out)
            out.flush()
            os.fsync(out.fileno())
        os.replace(part, path)
        self._sync_folder()

    def _sync_folder(self) -> None:
        try:
            fd = os.open(self._folder, os.O_RDONLY)
        except OSError:  # Windows has no handle for a folder; the move itself is atomic there
            return
        try:
            os.fsync(fd)
        except OSError:
            pass
        finally:
            os.close(fd)

    def _read(self, path: Path) -> Optional[Record]:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            return Record(**{f.name: data[f.name] for f in fields(Record)})
        except FileNotFoundError:
            return None
        except (OSError, ValueError, KeyError, TypeError) as exc:
            logger.warning("[agentes] unreadable turn record %s: %s", path.name, type(exc).__name__)
            return None

    def load(self, turn_id: str) -> Optional[Record]:
        return self._read(self._path(turn_id))

    def remove(self, turn_id: str) -> None:
        self._path(turn_id).unlink(missing_ok=True)

    def all(self) -> Iterator[Record]:
        for path in sorted(self._folder.glob("*.json")):
            record = self._read(path)
            if record:
                yield record

    def prune(self) -> None:
        before = time.time() - KEEP_POSTED_SECONDS
        for record in list(self.all()):
            if record.updated < before:
                self.remove(record.turn_id)
