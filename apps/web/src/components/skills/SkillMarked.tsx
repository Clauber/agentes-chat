import type { SkillFileChange, SkillText } from "@agenteschat/client";
import { skillBodyToRead } from "@agenteschat/client/lib/skills";
import { Diff, diffLines, diffWords } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { MarkedProse } from "@/components/ProseDiff";
import { Markdown } from "@/lib/markdown";

/** Under a skill's text: the files a change leaves different, each with its lines, or why they aren't here. */
function MarkedFiles({ files }: { files: readonly SkillFileChange[] }) {
  const { t } = useTranslation();
  const labels = { addedLabel: t("proposals.added"), removedLabel: t("proposals.removed") };
  return (
    <section className="sk-marks__files" aria-labelledby="sk-marks-files">
      <h2 id="sk-marks-files">{t("skills.files")}</h2>
      {files.map((f) => (
        <div key={f.path} className="sk-marks__one">
          <span className="sk-marks__file">
            <code>{f.path}</code>
            <span className="muted">
              {t(
                f.large
                  ? "skills.diff.changedFile"
                  : f.before === null
                    ? "skills.diff.newFile"
                    : f.after === null
                      ? "skills.diff.goneFile"
                      : "skills.diff.changedFile",
              )}
            </span>
          </span>
          {f.large ? (
            <p className="small muted">{t("skills.diff.tooLarge")}</p>
          ) : (
            <Diff
              {...labels}
              code
              aria-label={f.path}
              lines={diffLines(f.before?.split("\n") ?? [], f.after?.split("\n") ?? [])}
            />
          )}
        </div>
      ))}
    </section>
  );
}

/**
 * A skill's text with a change, or what a version changed, marked in it: when to use it (only while that changes), the
 * text whole, then the files that differ. `before` null: what came before is no longer kept, so the text as it was.
 */
export function SkillMarked({
  before,
  after,
  title,
  files = [],
}: {
  before: SkillText | null;
  after: SkillText;
  /** The skill's name, which its text often opens with and its page already says. */
  title: string;
  files?: readonly SkillFileChange[];
}) {
  const { t } = useTranslation();
  const body = skillBodyToRead(after.body, title);
  return (
    <div className="sk-marks">
      {before && before.description !== after.description && (
        <section aria-labelledby="sk-marks-when">
          <h2 id="sk-marks-when">{t("skills.description")}</h2>
          <Diff
            words
            aria-label={t("skills.description")}
            addedLabel={t("skills.change.marksAdded")}
            removedLabel={t("skills.change.marksRemoved")}
            lines={diffWords(before.description, after.description)}
          />
        </section>
      )}
      <div className="sk-one__body">
        {before ? (
          <MarkedProse before={skillBodyToRead(before.body, title)} after={body} label={t("skills.change.marked")} />
        ) : (
          <Markdown source={body} />
        )}
      </div>
      {files.length > 0 && <MarkedFiles files={files} />}
    </div>
  );
}
