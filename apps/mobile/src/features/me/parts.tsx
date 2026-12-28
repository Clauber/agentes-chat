import { keys, useApi } from "@agenteschat/client";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import * as ImagePicker from "expo-image-picker";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";
import { LayoutAnimationConfig } from "react-native-reanimated";
import { useOrg } from "@/providers/org";
import { Locked, SCREEN_X, useToast } from "@/ui";
import { chooseAction } from "../settings/parts";
import { useDirectory, useMeId, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { type HeaderWordAction, successHaptic } from "../shared/parts";
import { type AccountDraft, PHOTO_MAX_BASE64, photoContentType } from "./logic";

const NOTHING_TO_READ = () => Promise.resolve();

/**
 * One screen of Você's (Conta, Membros, Notificações…): a page (`PaperScreen`) whose rows and cards stand 16 in.
 * `footer`: its one action, at its foot and over the keyboard. `onRefresh`: a list read from the server is read again on
 * a pull.
 */
export function Page({
  title,
  action,
  footer,
  locked = false,
  onRefresh,
  children,
}: {
  title: string;
  action?: HeaderWordAction;
  footer?: ReactNode;
  /** The page's form is sending: its controls are off, the page still scrolls. */
  locked?: boolean;
  /** A pull reads the page's lists again; the spinner shows only for the person's own pull (`usePullRefresh`). */
  onRefresh?: () => Promise<unknown>;
  children?: ReactNode;
}) {
  const pull = usePullRefresh(onRefresh ?? NOTHING_TO_READ);
  return (
    <PaperScreen title={title} action={action} foot={footer} pull={onRefresh ? pull : undefined}>
      <Locked when={locked} style={styles.body}>
        <LayoutAnimationConfig skipEntering>{children}</LayoutAnimationConfig>
      </Locked>
    </PaperScreen>
  );
}

/**
 * Conta's form while it is open, shared with Fuso (a screen pushed over it): Conta starts it from the profile and
 * drops it when it closes; Fuso writes the zone picked and goes back.
 */
let accountDraft: AccountDraft | null = null;
const draftListeners = new Set<() => void>();

export function setAccountDraft(next: AccountDraft | null) {
  accountDraft = next;
  for (const listener of draftListeners) listener();
}

export function useAccountDraft(): AccountDraft | null {
  return useSyncExternalStore(
    (listener) => {
      draftListeners.add(listener);
      return () => {
        draftListeners.delete(listener);
      };
    },
    () => accountDraft,
  );
}

/** What a change to my profile here touches: the account, and this workspace's members and people. */
export function refreshProfile(qc: QueryClient, orgId: string) {
  void qc.invalidateQueries({ queryKey: keys.me });
  void qc.invalidateQueries({ queryKey: keys.members(orgId) });
  void qc.invalidateQueries({ queryKey: keys.people(orgId) });
}

/**
 * "Alterar foto": the system's sheet (the gallery, the camera, Remover foto when there is one), then the upload, which
 * saves on its own. Conta's link and Você's photo open it.
 */
export function useChangePhoto() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const org = useOrg();
  const meId = useMeId();
  const dir = useDirectory();
  const [uploading, setUploading] = useState(false);

  const upload = async (from: "library" | "camera") => {
    const options: ImagePicker.ImagePickerOptions = {
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.5,
      base64: true,
    };
    if (from === "camera") {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        toast({ title: t("mobile.me.account.noCamera"), icon: "camera" });
        return;
      }
    }
    const res =
      from === "camera"
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
    const a = res.canceled ? null : res.assets[0];
    if (!a?.base64) return;
    if (a.base64.length > PHOTO_MAX_BASE64) {
      toast({ title: t("mobile.me.account.photoTooBig"), icon: "x" });
      return;
    }
    setUploading(true);
    try {
      await api.orgs.setAvatar(org.orgId, {
        imageBase64: a.base64,
        contentType: photoContentType(a.mimeType, a.fileName, a.base64),
      });
      refreshProfile(qc, org.orgId);
      successHaptic();
    } catch {
      toast({ title: t("mobile.me.account.photoFailed"), icon: "x" });
    } finally {
      setUploading(false);
    }
  };

  const remove = async () => {
    try {
      await api.orgs.removeAvatar(org.orgId);
      refreshProfile(qc, org.orgId);
      successHaptic();
    } catch {
      toast({ title: t("mobile.app.failed"), icon: "x" });
    }
  };

  const changePhoto = () => {
    const hasPhoto = Boolean(meId && dir.memberById.get(meId)?.avatarUrl);
    // The library and the camera open once the sheet is gone (`showActionSheet`), never under it.
    chooseAction(
      t("mobile.me.account.changePhoto"),
      [
        { icon: "photos", label: t("mobile.me.account.fromLibrary"), onPress: () => void upload("library") },
        { icon: "camera", label: t("mobile.me.account.fromCamera"), onPress: () => void upload("camera") },
        ...(hasPhoto
          ? [
              {
                icon: "trash" as const,
                label: t("mobile.me.account.removePhoto"),
                destructive: true,
                onPress: () => void remove(),
              },
            ]
          : []),
      ],
      t("mobile.common.cancel"),
    );
  };

  return { changePhoto, uploading };
}

const styles = StyleSheet.create({ body: { paddingHorizontal: SCREEN_X } });
