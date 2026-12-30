import { Button, CloseButton, Icon, Input, Menu, MenuRadioGroup } from "@agenteschat/ui";
import { useEffect, useState } from "react";
import type { Found } from "./usePageTools";
import { amountIn, isPrice, nearby, type When, written } from "./value";
import { EVERY, keptWatches, type Watch } from "./watches";
import { ago, everySaid, t } from "./words";

/** The list as the worker keeps it. */
export function useWatches() {
  const [watches, setWatches] = useState<Watch[]>([]);
  useEffect(() => {
    const read = () => void keptWatches().then(setWatches);
    const changed = (changes: object, area: string) => area === "local" && "watches" in changes && read();
    chrome.storage.onChanged.addListener(changed);
    read();
    return () => chrome.storage.onChanged.removeListener(changed);
  }, []);
  return watches;
}

/** `Cair para R$ 2,90`, with the number written as the page writes it. */
export function whenSaid(when: When, was: string) {
  if (when.kind === "change") return t("change");
  const like = amountIn(was);
  const number = like ? written(when.value, like) : String(when.value);
  return `${t(when.kind)} ${like && was.length <= 20 ? was.replace(like.text, number) : number}`;
}

/** What to look at, when it is news and how often (ADR 0341 §6): ready to start as it opens. */
export function WatchCard({
  found,
  busy,
  start,
  cancel,
}: {
  found: Found;
  busy: boolean;
  start: (when: When, every: number) => void;
  cancel: () => void;
}) {
  const like = amountIn(found.value);
  const suggest = (kind: "below" | "above") => (like ? written(nearby(like.value, kind, like.places), like) : "");
  const price = isPrice(found.value);
  const [kind, setKind] = useState<When["kind"]>(price ? "below" : "change");
  const [text, setText] = useState(() => suggest("below"));
  const [every, setEvery] = useState<number>(60);
  const limit = amountIn(text);
  const when: When | null = kind === "change" ? { kind } : limit && { kind, value: limit.value };
  const title = t(price ? "watchPrice" : "watchValue");
  return (
    <section className="card foot" aria-label={title}>
      <div className="head">
        <h2>{title}</h2>
        <CloseButton label={t("cancel")} onClick={cancel} />
      </div>
      <dl className="inset facts">
        <div>
          <dt>{t("today")}</dt>
          <dd>
            <bdi>{found.value}</bdi>
          </dd>
        </div>
        <div>
          <dt>{t("tellWhen")}</dt>
          <dd>
            {like ? (
              <>
                <Menu
                  label={t("tellWhen")}
                  align="end"
                  trigger={
                    <Button variant="bare" className="pick">
                      {t(kind)}
                      <Icon name="chevronDown" size={16} />
                    </Button>
                  }
                >
                  <MenuRadioGroup
                    label={t("tellWhen")}
                    value={kind}
                    onValueChange={(next) => {
                      setKind(next as When["kind"]);
                      if (next !== "change") setText(suggest(next as "below" | "above"));
                    }}
                    options={(["below", "above", "change"] as const).map((value) => ({ value, label: t(value) }))}
                  />
                </Menu>
                {kind !== "change" && (
                  <Input
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    onFocus={(event) => event.target.select()}
                    inputMode="decimal"
                    aria-label={t(kind)}
                    aria-invalid={!limit}
                  />
                )}
              </>
            ) : (
              t("change")
            )}
          </dd>
        </div>
        <div>
          <dt>{t("lookAt")}</dt>
          <dd>
            <Menu
              label={t("lookAt")}
              align="end"
              trigger={
                <Button variant="bare" className="pick">
                  {everySaid(every)}
                  <Icon name="chevronDown" size={16} />
                </Button>
              }
            >
              <MenuRadioGroup
                label={t("lookAt")}
                value={String(every)}
                onValueChange={(next) => setEvery(Number(next))}
                options={EVERY.map((minutes) => ({ value: String(minutes), label: everySaid(minutes) }))}
              />
            </Menu>
          </dd>
        </div>
      </dl>
      <Button variant="primary" disabled={!when} loading={busy} onClick={() => when && start(when, every)}>
        {t("startWatch")}
      </Button>
    </section>
  );
}

const open = (url: string) => void chrome.tabs.create({ url });

/** What this browser looks at now, when it last looked, and a way to stop each. */
export function Watching({ watches, end }: { watches: Watch[]; end: (id: string) => void }) {
  if (!watches.length) return null;
  return (
    <div className="group">
      <h2>{t("watching")}</h2>
      <ul className="rows ends">
        {watches.map((watch) => (
          <li key={watch.id}>
            <button type="button" onClick={() => open(watch.url)}>
              <span className="plate">
                <Icon name="eye" />
              </span>
              <span>
                <b>
                  <bdi>{watch.title}</bdi>
                </b>
                <small>
                  {whenSaid(watch.when, watch.was)} · <bdi>{watch.last.value.slice(0, 40)}</bdi> {ago(watch.last.at)}
                </small>
              </span>
            </button>
            <CloseButton label={`${t("stopWatch")} · ${watch.title}`} onClick={() => end(watch.id)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PageNews({ refs }: { refs: Record<string, string> }) {
  return (
    <p className="decided">
      <Icon name="eye" size={16} />
      <span>
        <Button variant="bare" onClick={() => refs.url && open(refs.url)}>
          <bdi>{refs.title}</bdi>
        </Button>{" "}
        · {refs.now ?? t("notThere")}
      </span>
    </p>
  );
}
