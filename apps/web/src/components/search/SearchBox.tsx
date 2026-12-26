import {
  dedupe,
  parseSearch,
  SEARCH_HAS,
  SEARCH_OPS,
  type SearchChip,
  type SearchDirectory,
  type SearchOp,
  type SearchWords,
  searchChipKey,
  searchChipLabel,
  suggestActors,
  suggestPlaces,
  typingOperator,
} from "@agenteschat/client/lib/search-filters";
import { cx, Icon, Token } from "@agenteschat/ui";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { ActorAvatar } from "@/components/AgentAvatar";
import "./search.css";

export interface SearchOption {
  recent?: boolean;
  key: string;
  label: ReactNode;
  description?: ReactNode;
  leading?: ReactNode;
  group?: string;
  className?: string;
  pick: () => void;
}

/** The ones the empty box offers first; the rest under "Mais filtros". */
const MAIN_OPS: SearchOp[] = ["from", "in", "has", "mentions"];
const DATE_OPS = new Set<SearchOp>(["before", "after", "during"]);

/** A recent search as its chips (the operator in bold, a face or a #) and its words. */
function RecentSearch({ text, directory, words }: { text: string; directory: SearchDirectory; words: SearchWords }) {
  const { t, i18n } = useTranslation();
  const parsed = parseSearch(text, directory, words);
  return (
    <span className="search-menu__chips">
      {parsed.chips.map((c) => {
        const label = searchChipLabel(t, i18n.language, c);
        const at = label.indexOf(": ");
        const value = at < 0 ? label : label.slice(at + 2).replace(/^#/, "");
        return (
          <span key={searchChipKey(c)} className="ac-token ac-token--sm search-menu__chip">
            <span className="ac-token__label">
              {at >= 0 && <b>{label.slice(0, at + 1)}</b>}
              {(c.op === "from" || c.op === "mentions") && (
                <ActorAvatar actor={c.actor} name={c.actor.name} size="xs" />
              )}
              {c.op === "in" && !c.place.dm && <Icon name="channel" size={14} />}
              {value}
            </span>
          </span>
        );
      })}
      {parsed.text && <span className="search-menu__text">{parsed.text}</span>}
    </span>
  );
}

/**
 * The search box with filters (ADR 0123): chips inside the field, the options and recent searches while it is
 * empty, and a picker for the operator being typed (`from:` people and agents with their faces, `in:` channels and
 * DMs, `has:` kinds, dates). Space or Enter turns typed operators into chips; Backspace on an empty box removes
 * the last chip.
 */
export function SearchBox({
  chips,
  onChipsChange,
  text,
  onTextChange,
  onSubmit,
  directory,
  words,
  recent,
  onPickRecent,
  onClearRecent,
  placeholder,
  autoFocus = true,
  inputRef,
  onClear,
  className,
  ops = SEARCH_OPS,
  onEscape,
  suggestions = [],
  menuOpen,
  onMenuOpenChange,
  menuHeader,
  commands = false,
}: {
  chips: SearchChip[];
  onChipsChange: (chips: SearchChip[]) => void;
  text: string;
  onTextChange: (text: string) => void;
  /** Enter with nothing picked: the search is worth remembering. */
  onSubmit: (value: { chips: SearchChip[]; text: string }) => void;
  directory: SearchDirectory;
  words: SearchWords;
  recent: string[];
  onPickRecent: (search: string) => void;
  onClearRecent: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** A ✕ in the field while it holds something. */
  onClear?: () => void;
  className?: string;
  /** The operators it offers and turns into chips while typed (a DM's: no who or where). */
  ops?: readonly SearchOp[];
  /** Escape with its menu already closed. */
  onEscape?: () => void;
  suggestions?: SearchOption[];
  menuOpen?: boolean;
  onMenuOpenChange?: (open: boolean) => void;
  menuHeader?: ReactNode;
  commands?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const own = useRef<HTMLInputElement>(null);
  const input = inputRef ?? own;
  const listId = useId();
  const menu = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number | null>(null);
  const [ownOpen, setOwnOpen] = useState(false);
  const open = menuOpen ?? ownOpen;
  const setOpen = (value: boolean) => {
    setOwnOpen(value);
    onMenuOpenChange?.(value);
    if (!value) setActive(-1);
  };
  // -1: nothing highlighted yet (an operator being typed still highlights its first option).
  const [active, setActive] = useState(-1);
  useEffect(() => {
    if (!open) setActive(-1);
  }, [open]);

  const addChip = (chip: SearchChip, rest: string) => {
    onChipsChange(dedupe([...chips, chip]));
    onTextChange(rest);
    setActive(-1);
    input.current?.focus();
  };
  const typed = commands ? null : typingOperator(text, words);
  const typing = typed && ops.includes(typed.op) ? typed : null;
  // What the box holds before the operator being typed.
  const before = typing ? text.slice(0, typing.start).trimEnd() : text;
  const withSpace = (s: string) => (s ? `${s} ` : "");
  const insertOp = (op: SearchOp) => {
    onTextChange(`${withSpace(text.trimEnd())}${words.ops[op]}:`);
    setActive(-1);
    input.current?.focus();
  };

  const options: SearchOption[] = [];
  if (typing) {
    const op = typing.op;
    if (op === "from" || op === "mentions") {
      // Agents, then people, each under its name.
      const found = suggestActors(typing.value, directory.actors).sort(
        (a, b) => Number(b.type === "agent") - Number(a.type === "agent"),
      );
      for (const a of found) {
        options.push({
          key: `${a.type}:${a.id}`,
          label: (
            <span className="search-from__who">
              <span className="search-from__name">{a.name}</span>
              {a.handle && <span className="search-from__handle">{a.handle}</span>}
            </span>
          ),
          leading: <ActorAvatar actor={a} name={a.name} size="sm" />,
          group: t(`searchPage.authorLabel.${a.type}`),
          className: "search-from__item",
          pick: () => addChip({ op, actor: a }, withSpace(before)),
        });
      }
    } else if (op === "in") {
      for (const p of suggestPlaces(typing.value, directory.places)) {
        options.push({
          key: p.id,
          label: p.dm ? t("searchPage.dm", { name: p.name }) : `#${p.name}`,
          leading: <Icon name={p.dm ? "message" : "channel"} size={16} />,
          pick: () => addChip({ op, place: p }, withSpace(before)),
        });
      }
    } else if (op === "has") {
      for (const h of SEARCH_HAS) {
        options.push({
          key: h,
          label: t(`searchPage.hasLabel.${h}`),
          description: `${words.ops.has}:${words.has[h]}`,
          pick: () => addChip({ op, value: h }, withSpace(before)),
        });
      }
    } else if (op === "author") {
      for (const a of ["person", "agent"] as const) {
        options.push({
          key: a,
          label: t(`searchPage.authorLabel.${a}`),
          description: `${words.ops.author}:${words.author[a]}`,
          pick: () => addChip({ op, value: a }, withSpace(before)),
        });
      }
    } else if (op === "pinned") {
      options.push({
        key: "pinned",
        label: t("searchPage.pinnedChip"),
        leading: <Icon name="pin" size={16} />,
        pick: () => addChip({ op }, withSpace(before)),
      });
    }
  } else if (!commands && !text.trim()) {
    for (const r of recent) {
      options.push({
        key: `recent:${r}`,
        label: <RecentSearch text={r} directory={directory} words={words} />,
        leading: <Icon name="clock" size={16} />,
        group: t("searchPage.recent"),
        pick: () => onPickRecent(r),
      });
    }
    options.push(...suggestions.filter((item) => item.recent));
    for (const op of ops) {
      options.push({
        key: op,
        label: `${words.ops[op]}:`,
        description: t(`searchPage.option.${op}`),
        group: MAIN_OPS.includes(op) ? t("searchPage.options") : t("searchPage.moreFilters"),
        pick: () => insertOp(op),
      });
    }
    options.push(...suggestions.filter((item) => !item.recent));
  } else {
    options.push(...suggestions);
  }
  const shown = open && (options.length > 0 || typing !== null || Boolean(menuHeader));
  const current = Math.min(typing ? Math.max(active, 0) : active, options.length - 1);
  useLayoutEffect(() => {
    if (!shown) return;
    const measure = () => {
      const top = menu.current?.getBoundingClientRect().top;
      if (top === undefined) return;
      const viewport = window.visualViewport;
      setRoom(Math.max(0, (viewport ? viewport.height + viewport.offsetTop : window.innerHeight) - top));
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    const field = input.current?.closest(".search-box__field");
    if (field) observer?.observe(field);
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
    };
  }, [shown, input]);
  useEffect(() => {
    if (shown && current >= 0) document.getElementById(`${listId}-${current}`)?.scrollIntoView?.({ block: "nearest" });
  }, [shown, current, listId]);

  const commit = (value: string) => {
    // Complete operators become chips once a space follows them.
    if (commands || !/\s$/.test(value)) return onTextChange(value);
    const parsed = parseSearch(value, directory, words);
    if (parsed.chips.length === 0) return onTextChange(value);
    onChipsChange(dedupe([...chips, ...parsed.chips]));
    onTextChange(withSpace(parsed.text));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" && shown && options.length) {
      e.preventDefault();
      setActive((current + 1) % options.length);
    } else if (e.key === "ArrowUp" && shown && options.length) {
      e.preventDefault();
      setActive(current < 0 ? options.length - 1 : (current - 1 + options.length) % options.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const option = shown && current >= 0 ? options[current] : undefined;
      if (option) return option.pick();
      const parsed = commands ? { chips: [], text } : parseSearch(text, directory, words);
      if (parsed.chips.length) {
        onChipsChange(dedupe([...chips, ...parsed.chips]));
        onTextChange(parsed.text);
      }
      setOpen(false);
      onSubmit({ chips: dedupe([...chips, ...parsed.chips]), text: parsed.text });
    } else if (e.key === "Escape" && shown) {
      e.preventDefault();
      setOpen(false);
      onEscape?.();
    } else if (e.key === "Escape") {
      onEscape?.();
    } else if (e.key === "Backspace" && !text && chips.length) {
      onChipsChange(chips.slice(0, -1));
    }
  };

  let lastGroup: string | undefined;
  return (
    <search
      className={cx("search-box", className)}
      onKeyDown={(e) => {
        if (e.target === input.current || e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        setOpen(false);
        onEscape?.();
      }}
      // Closes when the focus leaves the box and its menu (the date field inside the menu keeps it open).
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return;
        setOpen(false);
      }}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a click on the field's padding focuses its input. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the input inside takes the keys. */}
      <div
        className="search-box__field"
        onClick={() => {
          input.current?.focus();
          setOpen(true);
        }}
      >
        <Icon name="search" size={16} className="search-box__icon" />
        {chips.map((c) => {
          const label = searchChipLabel(t, i18n.language, c);
          return (
            <Token
              key={searchChipKey(c)}
              size="sm"
              removeLabel={t("searchPage.removeFilter", { filter: label })}
              onRemove={() => onChipsChange(chips.filter((x) => searchChipKey(x) !== searchChipKey(c)))}
            >
              {label}
            </Token>
          );
        })}
        <input
          ref={input}
          className="search-box__input"
          type="search"
          role="combobox"
          data-esc-free=""
          aria-label={t("searchPage.label")}
          aria-expanded={Boolean(shown)}
          aria-controls={shown ? listId : undefined}
          aria-keyshortcuts="Control+K Meta+K Control+Shift+F Meta+Shift+F"
          aria-activedescendant={shown && current >= 0 ? `${listId}-${current}` : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          // biome-ignore lint/a11y/noAutofocus: the search page and the phone's search sheet are for typing.
          autoFocus={autoFocus}
          placeholder={chips.length ? "" : (placeholder ?? t("searchPage.placeholder"))}
          value={text}
          onChange={(e) => {
            commit(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
        {onClear && (chips.length > 0 || text) && (
          <button
            type="button"
            className="search-box__x"
            aria-label={t("searchPage.header.clear")}
            onClick={(e) => {
              e.stopPropagation();
              onClear();
              input.current?.focus();
            }}
          >
            <Icon name="close" size={14} />
          </button>
        )}
      </div>
      {shown && (
        <div
          ref={menu}
          style={room === null ? undefined : ({ "--search-menu-room": `${room}px` } as CSSProperties)}
          className="ac-menu search-box__menu"
        >
          {menuHeader}
          <div role="listbox" id={listId} aria-label={t("palette.results")}>
            {typing && DATE_OPS.has(typing.op) && (
              <label className="search-box__date">
                <span className="small muted">{t("searchPage.pickDate")}</span>
                <input
                  type="date"
                  onChange={(e) => {
                    if (e.target.value)
                      addChip({ op: typing.op as "before", value: e.target.value }, withSpace(before));
                  }}
                />
              </label>
            )}
            {typing && !DATE_OPS.has(typing.op) && options.length === 0 && (
              <p className="search-box__none small muted">{t("common.noMatch", { q: typing.value })}</p>
            )}
            {options.map((o, i) => {
              const heading = o.group && o.group !== lastGroup;
              lastGroup = o.group;
              return (
                <div key={o.key} role="presentation">
                  {heading && (
                    <div className="ac-menu__heading search-box__heading" role="presentation">
                      <span>{o.group}</span>
                      {o.group === t("searchPage.recent") && (
                        <button
                          type="button"
                          className="search-box__clear"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={onClearRecent}
                        >
                          {t("searchPage.clearRecent")}
                        </button>
                      )}
                    </div>
                  )}
                  <div
                    id={`${listId}-${i}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={i === current}
                    data-active={i === current || undefined}
                    className={cx("ac-menu__item ac-suggest__item search-box__option", o.className)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={o.pick}
                    onKeyDown={() => {}}
                  >
                    {o.leading && (
                      <span className="ac-menu__leading" aria-hidden="true">
                        {o.leading}
                      </span>
                    )}
                    <span className="ac-menu__label search-box__option-text">
                      <span>{o.label}</span>
                      {o.description && <span className="ac-menu__desc">{o.description}</span>}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </search>
  );
}
