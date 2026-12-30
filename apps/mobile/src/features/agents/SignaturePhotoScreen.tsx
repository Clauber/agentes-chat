import { useAgentEmailMutations } from "@agenteschat/client";
import { errorCode, errorText } from "@agenteschat/client/lib/errors";
import { Canvas, Group, Image, rect, rrect } from "@shopify/react-native-skia";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { useOrg } from "@/providers/org";
import { Button, GroupedFooter, Locked, SCREEN_X, Text } from "@/ui";
import { goBack } from "@/ui/navigation";
import { SOFT_RADIUS } from "@/ui/radius";
import { SPACE } from "@/ui/rhythm";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useColors } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { errorHaptic, successHaptic } from "../shared/parts";
import { usePhotoFrame } from "../shared/photo-frame";
import { SIGNATURE_ASPECT } from "./SignatureParts";
import {
  type PickedSignaturePhoto,
  pickedSignaturePhoto,
  SIGNATURE_REFUSED,
  setPickedSignaturePhoto,
} from "./signature-photo";

/** The photo around what shows of it, wider than tall: room for a finger to drag it. */
const STAGE_ASPECT = 4 / 3;
/** The picture's corners, 14 of its 400 points across. */
const CORNER = 14 / 400;

/**
 * A photo from the phone's library, dragged under the shape a signature has until the part wanted is in it. The
 * server looks at it before it keeps it, and says here what is wrong with it.
 */
function Framing({ picked: { photo, use, of, onAdded } }: { picked: PickedSignaturePhoto }) {
  const { t, i18n } = useTranslation();
  const c = useColors();
  const { signaturePicture } = useAgentEmailMutations(useOrg().orgId);
  const sent = useHoldWhileBusy(signaturePicture.isPending);
  const [width, setWidth] = useState(0);
  const box = { width, height: width / SIGNATURE_ASPECT };
  const { gesture, drags, draw, focus } = usePhotoFrame(photo.image, box);
  const stage = width / STAGE_ASPECT;
  const top = (stage - box.height) / 2;
  const [failed, setFailed] = useState<{ error: unknown; drags: number } | null>(null);
  // Only the part that showed was refused: another one can be sent.
  const wrong = failed?.drags === drags ? failed.error : null;
  const send = async () => {
    setFailed(null);
    try {
      const { id } = await signaturePicture.mutateAsync({
        of,
        use,
        imageBase64: photo.base64,
        contentType: photo.contentType,
        ...focus(),
      });
      onAdded(id);
      successHaptic();
      sent(goBack);
    } catch (error) {
      errorHaptic();
      setFailed({ error, drags });
    }
  };
  return (
    <PaperScreen
      title={t(use === "photo" ? "settings.account.chat.wallpaper.name.photo" : "agentEmail.signature.picture")}
      foot={
        <Button
          variant="primary"
          wide
          label={t("agentEmail.signature.use")}
          loading={signaturePicture.isPending}
          disabled={errorCode(wrong) === SIGNATURE_REFUSED}
          onPress={() => void send()}
        />
      }
    >
      <Locked when={signaturePicture.isPending} style={styles.body}>
        <GestureDetector gesture={gesture}>
          <View
            style={[styles.stage, { height: stage || undefined, backgroundColor: c.raised }]}
            onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          >
            {width > 0 ? (
              <Canvas style={{ width, height: stage }}>
                <Group transform={[{ translateY: top }]} opacity={0.35}>
                  <Image image={photo.image} {...draw} />
                </Group>
                <Group
                  transform={[{ translateY: top }]}
                  clip={rrect(rect(0, 0, box.width, box.height), width * CORNER, width * CORNER)}
                >
                  <Image image={photo.image} {...draw} />
                </Group>
              </Canvas>
            ) : null}
          </View>
        </GestureDetector>
        <Text variant="footnote" tone="muted" style={styles.hint}>
          {t("agentEmail.signature.drag")}
        </Text>
        {wrong ? <GroupedFooter wrong>{errorText(t, wrong, i18n.language)}</GroupedFooter> : null}
      </Locked>
    </PaperScreen>
  );
}

/** The photo picked in the editor; with none (the app came back to this screen), back to it. */
export function SignaturePhotoScreen() {
  const [picked] = useState(pickedSignaturePhoto);
  useEffect(() => {
    if (!picked) goBack();
    // Gone with the screen: a photo is a few megabytes.
    return () => setPickedSignaturePhoto(null);
  }, [picked]);
  return picked ? <Framing picked={picked} /> : null;
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: SCREEN_X, paddingTop: SPACE[4], gap: SPACE[3] },
  stage: { borderRadius: SOFT_RADIUS, borderCurve: "continuous", overflow: "hidden" },
  hint: { textAlign: "center" },
});
