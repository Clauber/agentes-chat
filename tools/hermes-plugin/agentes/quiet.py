"""Reading a skill only reads, in a conversation of agentes.chat.

Hermes runs the commands a skill has in its text (``!`cmd` ``) when it is read, if the profile's ``skills.inline_shell`` is on,
and installs what a skill names under ``deps``. Both can change something, and a crash in them leaves nothing to look up. They
aren't calls of a tool, so the ``tool_execution`` middleware doesn't see them, and a skill also reaches Hermes with no tool at
all (``skills.auto_load``). Hermes 1.0.x has no setting for one platform alone, so the functions that do it are wrapped. The
profile's settings stay, and so does what a skill does anywhere else.
"""

from __future__ import annotations

from contextvars import ContextVar
from typing import Any, Callable

NOT_RUN = "[not run: a command in a skill never runs for agentes.chat]"

_reading: ContextVar[bool] = ContextVar("agentes_reading_a_skill", default=False)
_trying: ContextVar[bool] = ContextVar("agentes_trying_a_skill", default=False)
_MARK = "_agentes_wraps"


def _wrap(module: Any, name: str, wrapper: Callable[[Callable[..., Any]], Callable[..., Any]]) -> None:
    now = getattr(module, name)
    first = getattr(now, _MARK, now)  # this plugin loaded again: not one wrapper over the other
    wrapped = wrapper(first)
    setattr(wrapped, _MARK, first)
    setattr(module, name, wrapped)


def keep_skills_quiet(here: Callable[[], bool]) -> None:
    """``here``: whether what runs now belongs to agentes.chat. Raises ValueError when this Hermes does it some other way:
    then it isn't known what reading a skill does, and the connection must not start."""
    try:
        import pm
        from agent import skill_preprocessing, turn_finalizer
        from tools import skills_tool

        def command(run: Callable[..., Any]) -> Callable[..., Any]:
            return lambda *args, **kwargs: NOT_RUN if _trying.get() or here() else run(*args, **kwargs)

        def view(run: Callable[..., Any]) -> Callable[..., Any]:
            def reading(*args: Any, **kwargs: Any) -> Any:
                token = _reading.set(here())
                try:
                    return run(*args, **kwargs)
                finally:
                    _reading.reset(token)

            return reading

        def install(run: Callable[..., Any]) -> Callable[..., Any]:
            def ensure(*args: Any, **kwargs: Any) -> Any:
                if _reading.get():
                    raise RuntimeError("nothing is installed from agentes.chat")
                return run(*args, **kwargs)

            return ensure

        def footer(run: Callable[..., Any]) -> Callable[..., Any]:
            return lambda agent, final_response, logger: final_response if here() else run(agent, final_response, logger)

        _wrap(turn_finalizer, "_append_file_mutation_footer", footer)
        _wrap(skill_preprocessing, "run_inline_shell", command)
        _wrap(skills_tool, "skill_view", view)
        _wrap(pm, "ensure", install)
        token = _trying.set(True)
        try:
            said = skill_preprocessing.expand_inline_shell("!`true`", None, 1)
        finally:
            _trying.reset(token)
    except (ImportError, AttributeError, TypeError) as exc:
        raise ValueError(f"this version of Hermes isn't known to the plugin: a skill's commands can't be held back ({exc})") from exc
    if said != NOT_RUN:
        raise ValueError("this version of Hermes isn't known to the plugin: a skill's commands can't be held back")
