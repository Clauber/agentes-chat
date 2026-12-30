import {
  type Agent,
  type AgentSignature,
  type SignatureOf,
  type SignatureShown,
  useAgentEmailMutations,
  useSignaturePreview,
} from "@agenteschat/client";
import {
  draftedSignature,
  SIGNATURE_LINES,
  type SignatureDraft,
  signatureDraft,
  signatureWords,
} from "@agenteschat/client/lib/agent-email";
import { errorCode, errorText } from "@agenteschat/client/lib/errors";
import { FIELD_LIMITS } from "@agenteschat/client/lib/field-limits";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  Icon,
  Input,
  LimitLine,
  Locked,
  overLimit,
  PictureTile,
  Segmented,
  SettingRow,
  SettingRows,
  Skeleton,
  Switch,
  Textarea,
  useUnsavedInDialog,
} from "@agenteschat/ui";
import { WALLPAPER_PAGE } from "@agenteschat/ui/sky/wallpaper";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { EmailSignature } from "@/components/EmailSignature";
import { ErrorState } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { fileToBase64 } from "@/components/ProfilePhoto";
import {
  openPhoto,
  PHOTO_BYTES,
  PHOTO_SIDE,
  type PhotoFrame,
  PhotoInput,
  shrinkPhoto,
  useFileUrl,
  useFrameDrag,
} from "@/components/photo-frame";
import { colorOf, SignatureSky } from "@/components/Sky";
import { useEdited } from "@/hooks/useEdited";
import { useTextLimit } from "@/hooks/useTextLimit";
import { useToast } from "@/lib/toast";

/** How wide a signature's picture is for its height. */
const RATIO = 4;
/** The longest name its tab holds on a phone, in two lines with the words around it. */
const TAB_NAME = 12;
const SKIES = ["color", "light", "day", "night"] as const;
const REFUSED = "agent_mail.signature_refused";
const CHECKED = [REFUSED, "agent_mail.signature_unchecked"];

type Signer = Pick<Agent, "id" | "name" | "appearance">;

/**
 * What stands under an agent's emails: one the server draws of the agent, a picture of the person's own, or words
 * alone, with the end of an email over the choices as it would leave. `everyone`: every agent's, shown on `agent`.
 * `own`: the agent has one of its own, which it can leave for the workspace's.
 */
export function EmailSignatureDialog({
  agent,
  everyone = false,
  signature,
  own = false,
  open,
  onOpenChange,
}: {
  agent: Signer;
  everyone?: boolean;
  signature: AgentSignature;
  own?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { update, updateWorkspace, signaturePicture } = useAgentEmailMutations(org.id, { silent: true });
  const saving = update.isPending || updateWorkspace.isPending;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={everyone ? t("agentEmail.signature.everyones") : t("agentEmail.signature.of", agentGrammar(agent.name))}
      closeLabel={t("common.close")}
      closeDisabled={saving}
    >
      <SignatureEditor
        agent={agent}
        of={{ agentId: agent.id, everyone }}
        signature={signature}
        own={own}
        saving={saving}
        onSave={(next) =>
          everyone && next
            ? updateWorkspace.mutateAsync({ signature: next })
            : update.mutateAsync({ agentId: agent.id, signature: next })
        }
        onPicture={signaturePicture.mutateAsync}
        onDone={() => onOpenChange(false)}
      />
    </Dialog>
  );
}

/** The dialog's content, mounted while it is open: each opening starts from what is saved. */
function SignatureEditor({
  agent,
  of,
  signature,
  own,
  saving,
  onSave,
  onPicture,
  onDone,
}: {
  agent: Signer;
  of: SignatureOf;
  signature: AgentSignature;
  own: boolean;
  saving: boolean;
  onSave: (signature: AgentSignature | null) => Promise<unknown>;
  onPicture: ReturnType<typeof useAgentEmailMutations>["signaturePicture"]["mutateAsync"];
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const g = agentGrammar(agent.name);
  const [draft, setDraft] = useState(() => signatureDraft(signature));
  const [frame, setFrame] = useState<(PhotoFrame & { file: File }) | null>(null);
  const [failed, setFailed] = useState<{ at: string; error: unknown } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const lineLimit = useTextLimit(FIELD_LIMITS.signatureLine);
  const textLimit = useTextLimit(FIELD_LIMITS.signatureText);
  const change = (patch: Partial<SignatureDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const now = draftedSignature(draft);
  const edited = useEdited(true, now);
  useUnsavedInDialog(edited || frame !== null);
  useFileUrl(frame?.url);
  const preview = useSignaturePreview(org.id, of, now ?? undefined);
  const photo = useSignaturePreview(
    org.id,
    of,
    draft.photo ? { kind: "made", background: { photo: draft.photo }, logo: false, line: null } : undefined,
  );

  const choose = async (file: File | undefined) => {
    if (!file) return;
    const picked = await openPhoto(file);
    if (picked) setFrame({ ...picked, file });
    else toast.show(t("errors.wallpaper.type"), "error");
  };
  const { kind, background, line, text } = draft;
  const words = signatureWords(kind === "text" ? text : line);
  if (frame)
    return (
      <PictureFraming
        frame={frame}
        name={agent.name}
        shown={preview.data && { ...preview.data, lines: words }}
        onChange={setFrame}
        onUse={async (sent) => {
          const use = kind === "picture" ? "picture" : "photo";
          const { id } = await onPicture({ of, ...sent, x: frame.x, y: frame.y, use });
          change(use === "picture" ? { picture: id } : { photo: id, background: { photo: id } });
          setFrame(null);
        }}
        onCancel={() => setFrame(null)}
      />
    );

  // Said of what was sent, until it changes.
  const at = JSON.stringify(now);
  const error = failed?.at === at ? failed.error : null;
  const said = error ? <span role="alert">{errorText(t, error, i18n.language)}</span> : undefined;
  const tooLong =
    kind === "text" ? overLimit(text, textLimit) || words.length > SIGNATURE_LINES : overLimit(line, lineLimit);
  const save = async (next: AgentSignature) => {
    try {
      await onSave(next);
      onDone();
    } catch (e) {
      // Its words are all that is checked here: a picture was as it was uploaded.
      if (CHECKED.includes(errorCode(e) ?? "")) setFailed({ at, error: e });
      else toast.show(errorText(t, e, i18n.language), "error");
    }
  };
  const follow = async () => {
    setLeaving(true);
    try {
      await onSave(null);
      onDone();
      toast.show(t("agentEmail.signature.follows", g), "success", {
        label: t("agentPage.undo"),
        run: () => void onSave(signature).catch((e) => toast.show(errorText(t, e, i18n.language), "error")),
      });
    } catch (e) {
      setLeaving(false);
      toast.show(errorText(t, e, i18n.language), "error");
    }
  };
  const pick = () => input.current?.click();
  const missing = kind === "picture" && !draft.picture;
  // The last one stands while the next is drawn, but words alone have no picture to stand there.
  const drawing = preview.isPending || (preview.isPlaceholderData && !preview.data?.picture);
  return (
    <>
      <Locked when={saving}>
        <DialogBody>
          <Paper>
            {preview.isError && !preview.data && !missing ? (
              <ErrorState error={preview.error} onRetry={() => void preview.refetch()} />
            ) : (
              <EmailSignature
                name={agent.name}
                shown={
                  preview.data && {
                    ...preview.data,
                    // Words alone need none drawn: the last picture goes at once.
                    picture: kind === "text" ? null : preview.data.picture,
                    lines: words,
                  }
                }
                art={
                  missing ? (
                    <span className="email-sign__picture email-sign__empty">{t("agentEmail.signature.size")}</span>
                  ) : drawing && kind !== "text" ? (
                    <Skeleton shape="block" className="email-sign__picture" />
                  ) : undefined
                }
              />
            )}
          </Paper>
          <Segmented
            block
            label={t("agentEmail.signature.title")}
            value={kind}
            onValueChange={(next) => change({ kind: next })}
            options={[
              {
                value: "made",
                label: of.everyone
                  ? t("agentEmail.signature.madeEach")
                  : agent.name.length > TAB_NAME
                    ? t("agentEmail.signature.madeOne")
                    : t("agentEmail.signature.made", g),
              },
              { value: "picture", label: t("agentEmail.signature.picture") },
              { value: "text", label: t("agentEmail.signature.text") },
            ]}
          />
          <PhotoInput
            ref={input}
            label={t(kind === "picture" ? "agentEmail.signature.choose" : "settings.account.chat.wallpaper.name.photo")}
            onPick={(file) => void choose(file)}
          />
          {kind === "made" && (
            <>
              <Field label={t("settings.account.chat.wallpaper.title")} group>
                <div className="email-sign__tiles">
                  {SKIES.map((sky) => (
                    <PictureTile
                      key={sky}
                      label={t(`agentEmail.signature.sky.${sky}`)}
                      pressed={background === sky}
                      onClick={() => change({ background: sky })}
                    >
                      <SignatureSky background={sky} color={colorOf(agent)} />
                    </PictureTile>
                  ))}
                  <PictureTile
                    label={t("settings.account.chat.wallpaper.name.photo")}
                    pressed={typeof background === "object"}
                    className="email-sign__tile"
                    // Pressed once more, it opens another.
                    onClick={() =>
                      draft.photo && typeof background !== "object"
                        ? change({ background: { photo: draft.photo } })
                        : pick()
                    }
                  >
                    {draft.photo && photo.data?.picture ? (
                      <img src={photo.data.picture} alt="" />
                    ) : (
                      <Icon name="image" size={20} />
                    )}
                  </PictureTile>
                </div>
              </Field>
              {org.logo && (
                <SettingRows dialog>
                  <SettingRow title={t("orgLogo.title")}>
                    <Switch
                      checked={draft.logo}
                      aria-label={t("orgLogo.title")}
                      onCheckedChange={(logo) => change({ logo })}
                    />
                  </SettingRow>
                </SettingRows>
              )}
            </>
          )}
          {kind === "picture" && (
            <span className="ac-acts">
              <Button size="sm" icon="image" onClick={pick}>
                {t(missing ? "agentEmail.signature.choose" : "agentEmail.signature.change")}
              </Button>
              {!missing && (
                <Button size="sm" variant="ghost" onClick={() => change({ picture: null })}>
                  {t("agentEmail.signature.remove")}
                </Button>
              )}
            </span>
          )}
          {kind === "text" ? (
            <Field
              label={t("agentEmail.signature.words")}
              error={words.length > SIGNATURE_LINES ? t("agentEmail.signature.twoLines") : said}
            >
              <Textarea
                rows={SIGNATURE_LINES}
                dir="auto"
                value={text}
                limit={textLimit}
                onChange={(e) => change({ text: e.target.value })}
              />
            </Field>
          ) : (
            <Field
              label={t("agentEmail.signature.line")}
              example={line ? undefined : t("agentEmail.signature.example")}
              error={said}
            >
              <Input
                value={line}
                dir="auto"
                invalid={overLimit(line, lineLimit) || undefined}
                onChange={(e) => change({ line: e.target.value })}
              />
              <LimitLine value={line} limit={lineLimit} />
            </Field>
          )}
        </DialogBody>
      </Locked>
      <DialogFooter
        note={
          own ? (
            <Button variant="ghost" loading={leaving} onClick={() => void follow()}>
              {t("agentEmail.signature.follow")}
            </Button>
          ) : undefined
        }
      >
        <Button onClick={onDone}>{t("common.cancel")}</Button>
        <Button
          variant="primary"
          loading={saving && !leaving}
          disabled={!now || tooLong || errorCode(error) === REFUSED}
          onClick={() => (now && edited ? void save(now) : onDone())}
        >
          {t("common.save")}
        </Button>
      </DialogFooter>
    </>
  );
}

/** The end of an email, with what stands under it. */
function Paper({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <section className="email-paper" aria-label={t("settings.account.chat.wallpaper.preview")}>
      <p>{t("agentEmail.signature.sample")}</p>
      {children}
    </section>
  );
}

/** A picked picture in its place, dragged to the part that shows, then sent. */
function PictureFraming({
  frame,
  name,
  shown,
  onChange,
  onUse,
  onCancel,
}: {
  frame: PhotoFrame & { file: File };
  name: string;
  shown: SignatureShown | undefined;
  onChange: (frame: PhotoFrame & { file: File }) => void;
  onUse: (sent: { imageBase64: string; contentType: string }) => Promise<void>;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const drag = useFrameDrag(sending ? null : frame, (next) => {
    // Only what shows was refused: another part of it can be sent.
    if (next.x !== frame.x || next.y !== frame.y) setError(null);
    onChange(next);
  });
  const { file, img, w, h } = frame;
  const cut = Math.abs(w / h - RATIO) > 0.02;
  const use = async () => {
    setSending(true);
    setError(null);
    try {
      // A PNG keeps its sharp letters.
      const asIs = file.type === "image/png" && file.size <= PHOTO_BYTES && Math.max(w, h) <= PHOTO_SIDE;
      await onUse(
        asIs ? { imageBase64: await fileToBase64(file), contentType: file.type } : await shrinkPhoto(file, img),
      );
    } catch (e) {
      setError(e);
      setSending(false);
    }
  };
  return (
    <>
      <DialogBody>
        <Paper>
          <EmailSignature
            name={name}
            shown={shown}
            art={
              <div
                className="email-sign__picture email-sign__frame"
                role="img"
                aria-label={t("agentEmail.signature.drag")}
                // What is see-through in it leaves on white, in either theme.
                style={{ background: WALLPAPER_PAGE.light }}
                {...drag}
              >
                <img
                  src={frame.url}
                  alt=""
                  draggable={false}
                  style={{ objectPosition: `${frame.x * 100}% ${frame.y * 100}%` }}
                />
              </div>
            }
          />
        </Paper>
        {error ? (
          <p className="ac-field__error email-sign__note" role="alert">
            {errorText(t, error, i18n.language)}
          </p>
        ) : (
          cut && <p className="ac-field__example email-sign__note">{t("agentEmail.signature.drag")}</p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button onClick={onCancel}>{t("common.cancel")}</Button>
        <Button variant="primary" loading={sending} disabled={errorCode(error) === REFUSED} onClick={() => void use()}>
          {t("agentEmail.signature.use")}
        </Button>
      </DialogFooter>
    </>
  );
}
