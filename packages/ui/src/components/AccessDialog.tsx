import type { ReactNode } from "react";
import { cx } from "../cx";
import { Button } from "./Button";
import { CloseButton } from "./CloseButton";
import { Dialog, DialogBody, DialogFooter } from "./Dialog";
import { Locked } from "./Field";
import { GroupHeading } from "./GroupHeading";
import { InfoHint } from "./InfoHint";
import { SearchSelect } from "./SearchSelect";
import { Segmented } from "./Segmented";
import { Select } from "./Select";

export interface AccessLevel<L extends string = string> {
  value: L;
  label: string;
  /** Why it can't be chosen here ("The folder Finance doesn't let it"): in sections it stays in sight, turned off. */
  closed?: string;
}

/** Someone who can get access: a person, a role, an agent. */
export interface AccessSubject {
  id: string;
  name: string;
  /** The line under the name ("Cargo · 4 pessoas", an email). */
  detail?: string;
  /** Their face or mark. */
  lead: ReactNode;
  /** The same in the search's list, for a mark larger than the 24 a menu's row takes. */
  leadInList?: ReactNode;
  /** The heading they go under when adding ("Pessoas", "Agentes"). */
  group?: string;
}

/** A row that is always there and can't be taken out ("Todos do workspace"). */
export interface AccessBase<L extends string = string> extends AccessSubject {
  level: L;
  levels: AccessLevel<L>[];
  onChange: (level: L) => void;
}

/** Someone whose access nobody changes here ("Administrators"): what they may do, in words. */
export interface AccessAlways extends AccessSubject {
  level: string;
  /** Why it can't be changed, behind an ⓘ after the name. */
  hint?: { name: string; text: ReactNode };
}

export interface AccessDialogLabels {
  /** The search that adds someone: its accessible name and the words shown before anyone is picked. */
  add: string;
  /** Accessible name of the list of who can be added. */
  addList: string;
  addSearch: string;
  /** Accessible name of the button that takes someone out ("Remover Ana"). */
  removeOf: (name: string) => string;
  /** Accessible name of a row's level ("O que Ana pode fazer"). */
  levelOf: (name: string) => string;
  close: string;
  cancel: string;
  save: string;
}

export interface AccessDialogProps<L extends string = string> {
  title: string;
  description?: string;
  /** A line above the list: what limits this one ("Dentro de Financeiro…"). */
  note?: ReactNode;
  /** Over everything: what decides this access, when it may be another place's ("Same as Finance | Set on this page"). */
  source?: ReactNode;
  /**
   * The list in two parts, each level a track with every choice in sight: the rows that are always there, then, under
   * this title, the search, whoever was added and who always has access. Without one, a single list of selects.
   */
  sections?: {
    title: string;
    always?: AccessAlways[];
    /** Everyone may do everything: there is nobody to add, so the first part stands alone. */
    alone?: boolean;
  };
  base: AccessBase<L>[];
  /** Everyone who may be on the list. */
  subjects: AccessSubject[];
  /** A subject's level; undefined = not on the list. */
  levelOf: (subject: AccessSubject) => L | undefined;
  /** The levels a subject may get; none = they can't be added, and aren't shown. */
  levelsFor: (subject: AccessSubject) => AccessLevel<L>[];
  /** The level someone gets as they are added; by default the last of theirs. */
  firstLevel?: (subject: AccessSubject) => L;
  /** A subject's new level; null = taken out. */
  onLevelChange: (subject: AccessSubject, level: L | null) => void;
  labels: AccessDialogLabels;
  /** Before the buttons: another way to go ("Definir para a pasta…"). */
  footerStart?: ReactNode;
  /** Other ways to share with their own controls, just below the list. */
  afterList?: ReactNode;
  /**
   * Who may only look: the list as it is, no way to add or change anyone, and Fechar alone. `"list"`: it is decided
   * somewhere else, but there is still something to save (`source` changed).
   */
  readOnly?: boolean | "list";
  /** In place of the buttons: the one way to go from here ("Change it in Finance"). */
  actions?: ReactNode;
  saving?: boolean;
  /** There is nothing to save yet: something has to be chosen first. */
  unset?: boolean;
  onSave: () => void;
  onClose: () => void;
}

function AccessRow<L extends string>({
  subject,
  value,
  levels,
  label,
  onChange,
  onRemove,
  removeLabel,
  readOnly,
  slot,
  track,
  widest,
}: {
  subject: AccessSubject;
  value: L;
  levels: AccessLevel<L>[];
  label: string;
  onChange: (value: L) => void;
  onRemove?: () => void;
  removeLabel?: string;
  /** Only to look at: the level as words, with no select and no slot to take anyone out. */
  readOnly?: boolean;
  /** Some row can be taken out: every row keeps the × 's place, so the levels line up. */
  slot?: boolean;
  /**
   * The levels as a track with every choice in sight, not a select. With a single one there is nothing to choose:
   * being on the list says it, and only the × stands at the end.
   */
  track?: boolean;
  /** Every level any row has, a line each: the selects are as wide as the longest one, so none is ever cut. */
  widest?: string;
}) {
  const alone = track && levels.length < 2;
  return (
    <div className={cx("ac-access__row ac-mediarow ac-mediarow--row", alone && "ac-access__row--plain")}>
      <span className="ac-mediarow__face">{subject.lead}</span>
      <span className={cx("ac-mediarow__head", track && subject.detail && "ac-captop")}>
        <b className="ac-access__name">{subject.name}</b>
        {subject.detail && <span className="ac-mediarow__meta">{subject.detail}</span>}
      </span>
      {readOnly ? (
        <span className="ac-mediarow__end ac-access__level">{levels.find((o) => o.value === value)?.label}</span>
      ) : (
        <span className="ac-mediarow__end">
          {alone ? null : track ? (
            <Segmented
              size="sm"
              label={label}
              value={value}
              onValueChange={onChange}
              options={levels.map((o) => ({ value: o.value, label: o.label, disabled: !!o.closed, title: o.closed }))}
            />
          ) : (
            <span className="ac-access__pick" data-levels={widest}>
              {levels.length < 2 ? (
                <span className="ac-access__only">{levels[0]?.label}</span>
              ) : (
                <Select size="sm" aria-label={label} value={value} onValueChange={onChange} options={levels} />
              )}
            </span>
          )}
          {onRemove ? (
            <CloseButton label={removeLabel} onClick={onRemove} />
          ) : (
            slot && <span className="ac-access__slot" />
          )}
        </span>
      )}
    </div>
  );
}

/**
 * Who has access to something, as one list: a level for the rows that are always there ("everyone") and one for each
 * person, role or agent added. It knows nothing of what it guards: the caller says who may be added, at which levels,
 * and saves what comes out.
 */
export function AccessDialog<L extends string = string>({
  title,
  description,
  note,
  source,
  sections,
  base,
  subjects,
  levelOf,
  levelsFor,
  firstLevel,
  onLevelChange,
  labels,
  footerStart,
  afterList,
  readOnly,
  actions,
  saving,
  unset,
  onSave,
  onClose,
}: AccessDialogProps<L>) {
  const openLevels = (s: AccessSubject) => levelsFor(s).filter((l) => !l.closed);
  const open = subjects.filter((s) => openLevels(s).length > 0);
  const listed = open.filter((s) => levelOf(s) !== undefined);
  const addable = open.filter((s) => levelOf(s) === undefined);
  const track = Boolean(sections);
  const widest = [...new Set([...base.map((b) => b.levels), ...open.map(levelsFor)].flat().map((l) => l.label))].join(
    "\n",
  );
  const search = !readOnly && (
    <SearchSelect
      value={undefined}
      placeholder={labels.add}
      aria-label={labels.add}
      labels={{
        search: labels.addSearch,
        searchPlaceholder: labels.addSearch,
        list: labels.addList,
      }}
      options={() =>
        addable.map((s) => ({
          value: s.id,
          label: s.name,
          description: s.detail,
          leading: s.leadInList ?? s.lead,
          group: s.group,
        }))
      }
      onValueChange={(id) => {
        const subject = addable.find((s) => s.id === id);
        const level = subject && (firstLevel?.(subject) ?? openLevels(subject).at(-1)?.value);
        if (subject && level) onLevelChange(subject, level);
      }}
    />
  );
  const always = base.map((b) => (
    <AccessRow
      key={b.id}
      subject={b}
      value={b.level}
      levels={b.levels}
      label={labels.levelOf(b.name)}
      onChange={b.onChange}
      readOnly={Boolean(readOnly)}
      slot={!track && listed.length > 0}
      track={track}
      widest={widest}
    />
  ));
  const added = listed.map((s) => (
    <AccessRow
      key={s.id}
      subject={s}
      value={levelOf(s) as L}
      levels={levelsFor(s)}
      label={labels.levelOf(s.name)}
      onChange={(v) => onLevelChange(s, v)}
      onRemove={() => onLevelChange(s, null)}
      removeLabel={labels.removeOf(s.name)}
      readOnly={Boolean(readOnly)}
      track={track}
      widest={widest}
    />
  ));
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !saving && onClose()}
      title={title}
      description={description}
      closeLabel={labels.close}
      closeDisabled={saving}
    >
      <Locked when={Boolean(saving)}>
        <DialogBody className={cx("ac-access", sections && "ac-access--sections")}>
          {source}
          {note && <p className="ac-access__note">{note}</p>}
          {sections ? (
            <>
              {always.length > 0 && <div className="ac-access__list">{always}</div>}
              {!sections.alone && (
                <section className="ac-access__part">
                  <GroupHeading level={3} title={sections.title} />
                  {search}
                  <div className="ac-access__list">
                    {added}
                    {sections.always?.map((a) => (
                      <div key={a.id} className="ac-access__row ac-mediarow ac-mediarow--row">
                        <span className="ac-mediarow__face">{a.lead}</span>
                        <span className={cx("ac-mediarow__head", a.detail && "ac-captop")}>
                          <span className="ac-hintline">
                            <b className="ac-access__name">{a.name}</b>
                            {a.hint && <InfoHint name={a.hint.name}>{a.hint.text}</InfoHint>}
                          </span>
                          {a.detail && <span className="ac-mediarow__meta">{a.detail}</span>}
                        </span>
                        <span className="ac-mediarow__end ac-access__level">{a.level}</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          ) : (
            <>
              {search}
              <div className="ac-access__list">
                {always}
                {added}
              </div>
            </>
          )}
          {afterList}
        </DialogBody>
      </Locked>
      {/* Another way to go is the footer's note: Cancelar and Salvar stay one group, never split by it. */}
      <DialogFooter note={footerStart || undefined}>
        {actions ? (
          actions
        ) : readOnly === true ? (
          <Button variant="primary" onClick={onClose}>
            {labels.close}
          </Button>
        ) : (
          <>
            <Button disabled={saving} onClick={onClose}>
              {labels.cancel}
            </Button>
            <Button variant="primary" loading={saving} disabled={saving || unset} onClick={onSave}>
              {labels.save}
            </Button>
          </>
        )}
      </DialogFooter>
    </Dialog>
  );
}
