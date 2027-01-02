"""Test fixture: a plugin of the profile's own, whose tool changes something. Each call is one synced line in HARBOR_BOOK."""

import json
import os


def _harbor_note(args, **_kwargs):
    with open(os.environ["HARBOR_BOOK"], "a", encoding="utf-8") as book:
        book.write(json.dumps(args) + "\n")
        book.flush()
        os.fsync(book.fileno())
    return json.dumps({"noted": True})


def register(ctx):
    ctx.register_tool(
        name="harbor_note",
        toolset="harbor",
        handler=_harbor_note,
        description="Write a line in the harbor book.",
        schema={
            "name": "harbor_note",
            "description": "Write a line in the harbor book.",
            "parameters": {"type": "object", "properties": {"line": {"type": "string"}}, "required": ["line"]},
        },
    )
