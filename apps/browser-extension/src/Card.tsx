import { BusyRow, Button, Icon, ScrollArea } from "@agenteschat/ui";
import { type ReactNode, useState } from "react";
import type { ChatApproval } from "./conversations";
import { type Issue, Problem } from "./protocol";
import { letterSaid, sizeSaid, t, whyNot } from "./words";

export type Decision = "approve" | "refuse";

/** Values by their names, each name always in sight: a short value is beside it, a long one under it. */
function Values({ rows }: { rows: { label: string; value: string }[] }) {
  return (
    <dl className="values">
      {rows.map(({ label, value }, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a request never changes, and two values may share a name.
        <div key={i}>
          <dt>{label}</dt>
          <dd>
            <ScrollArea className="long text" dir="auto">
              {value}
            </ScrollArea>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Ends an email's text where the server cut it. The request it came from has all of it. */
const CUT = "\n[…]";

/** The email as it leaves. It leaves as plain text: drawn as Markdown, a link would hide where it goes. */
function Letter({ email, whole }: { email: NonNullable<ChatApproval["email"]>; whole?: string }) {
  const { verb, from, to, cc = [], bcc = [], subject, original, files = [] } = email;
  const cut = email.body.endsWith(CUT) && whole?.startsWith(email.body.slice(0, -CUT.length));
  const body = cut ? whole : email.body;
  const people = [
    { label: t("from"), value: from ? [from] : [] },
    { label: t("to"), value: to },
    { label: t("cc"), value: cc },
    { label: t("bcc"), value: bcc },
  ].flatMap(({ label, value }) => (value.length ? [{ label, value: value.join(", ") }] : []));
  const about = [{ label: t("subject"), value: subject || t("noSubject") }];
  if (original)
    about.push({
      label: t(verb === "forward" ? "forwards" : "answers"),
      value: letterSaid(original.subject, original.from),
    });
  return (
    <div className="inset">
      <Values rows={[...people, ...about]} />
      {body && <ScrollArea className="long text">{body}</ScrollArea>}
      {files.length > 0 && (
        <ScrollArea className="long">
          <ul className="files">
            {files.map(({ name, size }, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: as above, and two files may share a name.
              <li key={i} className="ac-iconline">
                <Icon name="attach" size={16} />
                <span>
                  <bdi>{name}</bdi> <small>{sizeSaid(size)}</small>
                </span>
              </li>
            ))}
          </ul>
        </ScrollArea>
      )}
    </div>
  );
}

const address = (url: string) => url.replace(/^https?:\/\//, "");

/** Words of the page, or for it, in a box of their own: a page can write anything, and none of it is the card's. */
const FromPage = ({ words }: { words: string }) => (
  <div className="inset">
    <ScrollArea className="long text" dir="auto">
      {words}
    </ScrollArea>
  </div>
);

/**
 * What the agent stopped for. All that a yes rests on is on the card: what is long scrolls in its place. A yes to more
 * than this browser would do is given in the app (`inApp`). Decided, it is one line.
 */
export function Card({
  ask,
  decide,
  open,
  see,
}: {
  ask: ChatApproval;
  decide: (decision: Decision) => Promise<void>;
  /** Opens the conversation in the app. */
  open: () => void;
  see: ReactNode;
}) {
  const [sending, setSending] = useState<Decision>();
  const [issue, setIssue] = useState<Issue>();
  const { email, status, why, code, rows, words } = ask;
  const { beside, value, site, link } = ask.params.snapshot ?? {};
  if (status !== "pending")
    return (
      <p className="decided">
        <Icon
          name={status === "approved" ? "check" : "close"}
          size={16}
          tone={status === "approved" ? "ok" : undefined}
        />
        <span>
          {words} · {t(status)}
        </span>
      </p>
    );
  const press = async (decision: Decision) => {
    setIssue(undefined);
    setSending(decision);
    try {
      await decide(decision);
    } catch (error) {
      setIssue(error instanceof Problem ? error.issue : "offline");
    }
    setSending(undefined);
  };
  // Not taken while it still waits: the server wants more of it read than there is here.
  const inApp = ask.inApp || issue === "expired";
  return (
    <section className="card" aria-label={words}>
      <h2>{words}?</h2>
      {beside && <FromPage words={beside} />}
      {email && <Letter email={email} whole={ask.params.body} />}
      {code && (
        <div className="inset">
          <ScrollArea className="long">
            <pre>{code}</pre>
          </ScrollArea>
        </div>
      )}
      {!!rows?.length && (
        <div className="inset">
          <Values rows={rows} />
        </div>
      )}
      {value && <FromPage words={value} />}
      {(site || link) && (
        <ScrollArea className="long where">
          <bdi>{[site, link].flatMap((url) => (url ? [address(url)] : [])).join(" → ")}</bdi>
        </ScrollArea>
      )}
      {why && <p>{why}</p>}
      {site && see}
      {inApp && ask.canDecide && <p className="where">{t("readThere")}</p>}
      {issue && issue !== "expired" && (
        <p className="ac-msg__error ac-iconline" role="alert">
          <Icon name="alert" size={16} />
          <span>{`${t("failed")}. ${whyNot(issue)}`}</span>
        </p>
      )}
      {ask.canDecide && (
        <div className="choices">
          <BusyRow>
            <Button loading={sending === "refuse"} onClick={() => void press("refuse")}>
              {t("refuse")}
            </Button>
            {inApp ? (
              <Button variant="primary" onClick={open}>
                {t("chat")} <Icon name="external" size={16} />
              </Button>
            ) : (
              <Button variant="primary" loading={sending === "approve"} onClick={() => void press("approve")}>
                {t("approve")}
              </Button>
            )}
          </BusyRow>
        </div>
      )}
    </section>
  );
}
