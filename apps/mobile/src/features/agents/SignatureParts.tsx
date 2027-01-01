import { type Agent, type AgentSignature, type SignatureOf, useSignaturePreview } from "@agenteschat/client";
import { Image } from "expo-image";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { SCREEN_X, Text } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { SideScroll } from "@/ui/SideScroll";
import { usePersonPhoto } from "../shared/photo";

/** How wide a signature's picture is for its height. */
export const SIGNATURE_ASPECT = 4;
/** Where the picture stands: as wide as its reader sees it at most. */
export const signaturePlace = { width: "100%", maxWidth: 400, aspectRatio: SIGNATURE_ASPECT } as const;
/** The corners the email gives it at that width: a photo comes with square ones. */
const CORNER = 14;

/** One of the editor's three kinds side by side, and a row, have room for a name of so many letters. */
const SHORT_NAME = 12;
export const madeFor = (t: TFunction, name: string) =>
  name.length > SHORT_NAME ? t("agentEmail.signature.madeOne") : t("agentEmail.signature.made", { name });

/** One the server just drew, or one an email left with, behind the session. Never one from anywhere else. */
function SignaturePicture({ uri, agent, width }: { uri: string; agent: string; width?: number }) {
  const { org } = useOrg();
  const kept = usePersonPhoto(uri.startsWith("/") ? uri : null);
  return (
    <Image
      source={uri.startsWith("data:image/") ? { uri } : kept}
      contentFit="contain"
      transition={0}
      accessible
      accessibilityLabel={`${agent}, ${org?.name ?? ""}`}
      accessibilityIgnoresInvertColors
      style={[
        signaturePlace,
        width === undefined
          ? { borderRadius: CORNER }
          : { width, borderRadius: (CORNER * width) / signaturePlace.maxWidth },
      ]}
    />
  );
}

/**
 * What stands under an email's words: the picture with the agent in it, the lines a person wrote for it, and the one
 * that says it is an AI. With no picture the agent's name leads them. `art`: what stands in the picture's place while
 * there is none yet.
 */
export function EmailSignature({
  agent,
  picture,
  lines,
  ai,
  art,
}: {
  agent: string;
  picture: string | null;
  lines: readonly string[];
  ai: string | undefined;
  art?: ReactNode;
}) {
  return (
    <View style={styles.signature}>
      {picture ? <SignaturePicture uri={picture} agent={agent} /> : art}
      <View>
        {picture || art ? null : (
          <Text variant="subhead" style={styles.name}>
            {agent}
          </Text>
        )}
        {lines.map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the lines of one signature, always in its order
          <Text key={i} variant="subhead" tone="ink2">
            {line}
          </Text>
        ))}
        {ai ? (
          <Text variant="footnote" tone="muted">
            {ai}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

interface SmallProps {
  of: SignatureOf;
  agent: string;
  signature: AgentSignature;
  width: number;
}

/** The picture of a signature in small, its place while it is drawn. Nothing for one that has none. */
function SmallSignature({ of, agent, signature, width }: SmallProps) {
  const words = signature.kind === "text";
  const { data, isError } = useSignaturePreview(useOrg().orgId, of, words ? undefined : signature);
  if (data?.picture && !words) return <SignaturePicture uri={data.picture} agent={agent} width={width} />;
  return words || data || isError ? null : <View style={[signaturePlace, { width }]} />;
}

/** An agent's, at the end of its row. */
export const SignatureThumb = (props: Omit<SmallProps, "width">) => <SmallSignature {...props} width={80} />;

/** How many agents a workspace's signature is shown on, and how wide each one is. */
const SAMPLES = 3;
const SAMPLE = 240;

/** The workspace's default signature, on a few agents side by side: on one where they all have the same picture. */
export function SignatureSamples({ signature, agents }: { signature: AgentSignature; agents: readonly Agent[] }) {
  const { t } = useTranslation();
  if (signature.kind === "text") return null;
  const shown = agents.slice(0, signature.kind === "made" ? SAMPLES : 1);
  return (
    <SideScroll
      accessibilityLabel={t("agentEmail.signature.everyones")}
      fade={null}
      style={styles.strip}
      contentContainerStyle={styles.samples}
    >
      {shown.map(({ id, name }) => (
        <SmallSignature
          key={id}
          of={{ agentId: id, everyone: true }}
          agent={name}
          signature={signature}
          width={SAMPLE}
        />
      ))}
    </SideScroll>
  );
}

const styles = StyleSheet.create({
  signature: { gap: SPACE[2] },
  name: { fontWeight: "600" },
  // From one side of the screen to the other, past the page's own room, its first where the cards start.
  strip: { marginHorizontal: -SCREEN_X },
  samples: { paddingHorizontal: SCREEN_X, paddingBottom: SPACE[3], gap: SPACE[2] },
});
