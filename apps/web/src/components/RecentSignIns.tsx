import { type RecentSignIn, useSignIns, useSignOutOthers } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { signInLine, signInPlace, signInProgram, signInWhen } from "@agenteschat/client/lib/sign-ins";
import { Button, cx, Dialog, DialogBody, DialogFooter, Icon, Tip } from "@agenteschat/ui";
import { anyFlagUrl } from "@agenteschat/ui/brand/all-flags";
import { type ClipboardEvent, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useFitStep } from "@/hooks/useFitStep";
import { useToast } from "@/lib/toast";
import { rowTip } from "./tasks/TaskBits";
import "./recent-sign-ins.css";

/**
 * What the table shows when it is wider than its dialog (`useFitStep`), a whole column at a time: 1 without how, 2
 * without this device's time, whose place the words that say it is this one take, 3 without the system, 4 without the
 * addresses in its stead (the flag still says from where), 5 without both, 6 without the hours, 7 a size smaller.
 */
const STEPS = 8;
const columnsAt = (step: number) => ({
  way: step < 1,
  here: step < 2,
  system: step < 3 || step === 4,
  address: step < 4,
  hour: step < 6,
});
type Columns = ReturnType<typeof columnsAt>;

/** One sign-in, one line at any width; whole in its tip (a resting pointer, the keys' focus, a tap). */
function SignInRow({ signIn: s, columns }: { signIn: RecentSignIn; columns: Columns }) {
  const { t, i18n } = useTranslation();
  const { icon, name, system, way, day, time, address } = signInLine(t, i18n.language, s);
  const title = signInProgram(t, s);
  const detail = [signInWhen(t, i18n.language, s), signInPlace(s)].filter(Boolean);
  const flag = anyFlagUrl(s.country);
  const here = s.current && <span className="signins__here">{t("signIns.recent.here")}</span>;
  return (
    <Tip
      as="tr"
      look="ac-msg__tip tm-tip"
      tip={rowTip(title, detail)}
      tabIndex={0}
      aria-description={detail.join(". ")}
    >
      <td>
        <span className="signins__program">
          <Icon name={icon} size={16} />
          <b className="signins__name">{name}</b>
          {columns.here && here}
        </span>
      </td>
      {columns.system && <td>{system}</td>}
      {columns.way && <td>{way}</td>}
      {here && !columns.here ? (
        <td className="signins__day" colSpan={columns.hour ? 2 : 1}>
          {here}
        </td>
      ) : (
        <>
          <td className="signins__day">
            <time dateTime={s.at}>{day}</time>
          </td>
          {columns.hour && <td className="signins__hour">{time}</td>}
        </>
      )}
      <td>{flag && <img src={flag} alt={s.countryName ?? s.country ?? ""} width={18} height={12} />}</td>
      {columns.address && (
        <td className="signins__address">{address && <span data-whole={s.address}>{address}</span>}</td>
      )}
    </Tip>
  );
}

/** What is copied from the list has its addresses whole, each its own: two of them can look alike when short. */
function copyWhole(e: ClipboardEvent) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  const seen = String(selection);
  let whole = seen;
  let from = 0;
  for (const el of e.currentTarget.querySelectorAll<HTMLElement>("[data-whole]")) {
    const text = el.firstChild as Text;
    const at = whole.indexOf(text.data, from);
    if (at < 0 || range.comparePoint(text, 0) !== 0 || range.comparePoint(text, text.length) !== 0) continue;
    const address = el.dataset.whole ?? "";
    whole = whole.slice(0, at) + address + whole.slice(at + text.length);
    from = at + address.length;
  }
  if (whole === seen) return;
  e.clipboardData.setData("text/plain", whole);
  e.preventDefault();
}

/**
 * The sign-ins, each kind of thing in a column as wide as its longest text here. The headings are for a screen reader
 * alone: what a column holds shows by itself.
 */
function SignInTable({ signIns }: { signIns: RecentSignIn[] }) {
  const { t, i18n } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const key = [i18n.language, ...signIns.map((s) => `${s.at} ${s.client} ${s.program} ${s.address}`)].join();
  const step = useFitStep(ref, STEPS, key);
  const columns = columnsAt(step);
  const heading = (name: string) => (
    <th scope="col">
      <span className="ac-visually-hidden">{name}</span>
    </th>
  );
  return (
    <div ref={ref} className="signins">
      <table className={cx("signins__table", step === STEPS - 1 && "signins__table--small")} onCopy={copyWhole}>
        <thead>
          <tr>
            {heading(t("signIns.recent.columns.program"))}
            {columns.system && heading(t("devices.facts.system"))}
            {columns.way && heading(t("signIns.recent.columns.way"))}
            {heading(t("live.sheet.formats.date"))}
            {columns.hour && heading(t("live.sheet.formats.time"))}
            {heading(t("vault.contact.country"))}
            {columns.address && heading(t("endpoint.address"))}
          </tr>
        </thead>
        <tbody>
          {signIns.map((s) => (
            <SignInRow key={`${s.at} ${s.client} ${s.program} ${s.address}`} signIn={s} columns={columns} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Sua conta › Recent sign-ins (ADR 0353): each with its browser or app, how and from where, and the two ways
 * out for one that wasn't theirs. Signing out the others is done at once: this browser stays signed in.
 */
export function RecentSignInsDialog({
  open,
  onClose,
  onNewPassword,
}: {
  open: boolean;
  onClose: () => void;
  onNewPassword: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useSignIns();
  const others = useSignOutOthers();
  const { refetch } = list;
  // What Your account read when it opened may be old by now.
  useEffect(() => {
    if (open) void refetch();
  }, [open, refetch]);
  const recent = list.data?.recent ?? [];
  const refused = list.data?.refused ?? 0;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t("signIns.recent.title")}
      description={t("signIns.recent.notYou")}
      closeLabel={t("common.close")}
      size="table"
    >
      <DialogBody>
        {refused > 0 && <p>{t("signIns.recent.refused", { count: refused })}</p>}
        {list.data ? (
          <SignInTable signIns={recent} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void refetch()} />
        ) : (
          <LoadingList count={3} />
        )}
      </DialogBody>
      <DialogFooter>
        <Button onClick={onNewPassword} disabled={others.isPending}>
          {t("shell.newPassword")}
        </Button>
        <Button
          variant="primary"
          loading={others.isPending}
          disabled={others.isPending}
          onClick={() =>
            others.mutate(undefined, {
              onSuccess: () => toast.show(t("signIns.recent.signedOutOthers")),
              onError: (error) => toast.show(errorText(t, error), "error"),
            })
          }
        >
          {t("signIns.recent.signOutOthers")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
