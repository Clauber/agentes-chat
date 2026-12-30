import { type CallRecapCard, useCallTranscript } from "@agenteschat/client";
import { parseCallIdentity } from "@agenteschat/client/lib/call-card";
import {
  transcriptCsv,
  transcriptFileName,
  transcriptShown,
  transcriptText,
  transcriptTurns,
} from "@agenteschat/client/lib/call-transcript";
import { taskClock } from "@agenteschat/client/lib/task-manager";
import { Button, DetailsDialog, Notice, TabPanel, Tabs } from "@agenteschat/ui";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { fileSaver } from "@/components/artifacts/fileSaver";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";

/** Recap and Transcript, read whole (no audio is kept). */
export function RecapDialog({
  card,
  open,
  onOpenChange,
  first = "recap",
  children,
}: {
  card: CallRecapCard;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** The tab it opens on: the transcript when the recap couldn't be written. */
  first?: "recap" | "transcript";
  /** Its action items and decisions, all of them. */
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const [tab, setTab] = useState<"recap" | "transcript">(first);
  const transcript = useCallTranscript(org.id, card.callId, open && tab === "transcript");
  const nameOf = (line: { speaker: string; name?: string }) => {
    const who = parseCallIdentity(line.speaker);
    const seated = who && card.participants.find((p) => p.kind === who.kind && p.id === who.id)?.name;
    return line.name ?? seated ?? (card.outside ? t("threads.someone") : "");
  };
  const turns = transcriptTurns(
    transcriptShown(transcript.data?.items ?? [], { handUp: t("callRecap.handUp"), handDown: t("callRecap.handDown") }),
  );
  const title = card.title || t("callRecap.titleDm");
  // The transcript to keep, made here from what the tab shows: plain text, or a CSV a spreadsheet opens.
  const download = (ext: "txt" | "csv") => {
    const body =
      ext === "txt"
        ? transcriptText(title, turns, nameOf)
        : // The byte-order mark tells a spreadsheet the file is UTF-8 (accents and names stay whole).
          `\uFEFF${transcriptCsv([t("callRecap.csvTime"), t("callRecap.csvSpeaker"), t("callRecap.csvText")], turns, nameOf)}`;
    const type = ext === "txt" ? "text/plain" : "text/csv";
    fileSaver.save(
      `data:${type};charset=utf-8,${encodeURIComponent(body)}`,
      transcriptFileName(title, card.startedAt, ext),
    );
  };
  return (
    <DetailsDialog open={open} onOpenChange={onOpenChange} title={title} size="lg">
      <Tabs
        value={tab}
        onValueChange={setTab}
        label={t("callRecap.open")}
        items={[
          { value: "recap", label: t("callRecap.recap") },
          { value: "transcript", label: t("callRecap.transcript") },
        ]}
      >
        <TabPanel value="recap">
          {card.outsiders && card.outsiders.length > 0 && (
            <p className="call-recap__state">
              {t("callRecap.outsiders", { names: card.outsiders.map((p) => p.name).join(", ") })}
            </p>
          )}
          {children}
          {card.sections.length > 0 && (
            <section className="call-recap__sec">
              <h3 className="ac-grouphead">{t("callRecap.summary")}</h3>
              <ul className="ac-itemlist">
                {card.sections.map((s) => (
                  <li key={`${s.title}:${s.atMs ?? ""}`} className="ac-itemrow">
                    <div className="ac-itemrow__text call-recap__part">
                      <h4>
                        {s.atMs !== null && <time>{taskClock(s.atMs)}</time>} {s.title}
                      </h4>
                      <p>{s.text}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </TabPanel>
        <TabPanel value="transcript">
          {transcript.isPending ? (
            <LoadingList />
          ) : transcript.isError && !transcript.data ? (
            <ErrorState error={transcript.error} onRetry={() => void transcript.refetch()} />
          ) : turns.length === 0 ? (
            <Notice>{t("callRecap.noTranscript")}</Notice>
          ) : (
            <div className="call-recap__lines">
              <div className="ac-acts">
                <Button size="sm" icon="download" onClick={() => download("txt")}>
                  {t("callRecap.downloadText")}
                </Button>
                <Button size="sm" icon="download" onClick={() => download("csv")}>
                  {t("callRecap.downloadCsv")}
                </Button>
              </div>
              {turns.map((line) => (
                <p key={`${line.speaker}:${line.startMs}`} className="call-recap__line">
                  <time>{taskClock(line.startMs)}</time>
                  <b>{nameOf(line)}</b>
                  <span>{line.text}</span>
                </p>
              ))}
            </div>
          )}
        </TabPanel>
      </Tabs>
    </DetailsDialog>
  );
}
