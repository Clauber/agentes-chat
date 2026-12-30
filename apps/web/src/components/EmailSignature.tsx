import { type AgentSignature, type SignatureOf, type SignatureShown, useSignaturePreview } from "@agenteschat/client";
import { signatureWords } from "@agenteschat/client/lib/agent-email";
import { cx, Skeleton } from "@agenteschat/ui";
import type { ReactNode } from "react";
import { useOrg } from "@/components/org-context";
import "./email-signature.css";

/**
 * A signature as it leaves with an email: the picture, or the agent's name where there is none, then its words, the
 * line that says it is an AI last. `art`: what stands in the picture's place instead (one on its way, one being framed).
 */
export function EmailSignature({ shown, name, art }: { shown?: SignatureShown; name: string; art?: ReactNode }) {
  const picture = shown?.picture;
  return (
    <div className="email-sign">
      {art ?? (picture && <img className="email-sign__picture" src={picture} alt={name} />)}
      {shown && (
        <p className="email-sign__words">
          {!picture && !art && <b dir="auto">{name}</b>}
          {shown.lines.map((line, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a signature's lines, in its order
            <span key={i} dir="auto">
              {line}
            </span>
          ))}
          <small dir="auto">{shown.ai}</small>
        </p>
      )}
    </div>
  );
}

/** One agent's signature in small, the picture alone where it has one. `row`: at the end of a row of settings. */
export function SignatureSample({
  of,
  name,
  signature,
  row = false,
}: {
  of: SignatureOf;
  name: string;
  signature: AgentSignature;
  row?: boolean;
}) {
  const { org } = useOrg();
  const none = row && signature.kind === "text";
  const preview = useSignaturePreview(org.id, of, none ? undefined : signature);
  if (none) return null;
  const size = cx("email-sign__picture", row && "email-sign__picture--row");
  if (preview.data?.picture) return <img className={size} src={preview.data.picture} alt={name} />;
  if (preview.isPending)
    return signature.kind === "text" ? (
      <Skeleton shape="block" height={60} />
    ) : (
      <Skeleton shape="block" className={size} />
    );
  if (row || !preview.data) return null;
  const lines = signatureWords((signature.kind === "text" ? signature.text : signature.line) ?? "");
  return <EmailSignature shown={{ ...preview.data, lines }} name={name} />;
}
