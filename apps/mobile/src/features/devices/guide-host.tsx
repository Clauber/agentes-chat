import * as Device from "expo-device";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, View } from "react-native";
import { Button } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { Note } from "../ai/parts";
import { useMeId } from "../shared/hooks";
import { openComputerForThisPhone } from "./DevicesScreen";
import { guideHost, isOff, phoneHosts } from "./logic";
import { useDevices } from "./queries";

const PHONE = Platform.OS === "ios" ? "ios" : "android";

/**
 * The computer this phone's guide works through (`guideHost`), and the ones it could. The first one found on stays when
 * it drops for a moment, the cable already in it, until the person picks another (`pick`) or connects one (`another`).
 */
export function useGuideHost(machineId: string | undefined) {
  const list = useDevices(4000);
  const meId = useMeId();
  const [picked, setPicked] = useState<string | null>(machineId ?? null);
  const [found, setFound] = useState<string | null>(null);
  const devices = list.data?.devices ?? [];
  const hosts = phoneHosts(devices, meId, PHONE);
  const host = guideHost(devices, hosts, { picked, found }, PHONE, Device.modelName);
  if (host && !isOff(host) && host.id !== found) setFound(host.id);
  const another = () => {
    setPicked(null);
    setFound(null);
    openComputerForThisPhone();
  };
  return { list, hosts, host, pick: setPicked, another };
}

/** Over the steps while their computer is off: that it is, and with none on, how to connect another. */
export function HostOff({ hostName, onAnother }: { hostName: string; onAnother?: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.off}>
      <Note icon="x">{t("mobile.devices.android.hostOffline", { host: hostName })}</Note>
      {onAnother ? (
        <View style={styles.inset}>
          <Button
            size="sm"
            variant="text"
            label={t(PHONE === "ios" ? "mobile.devices.iphone.connectMac" : "devices.connectComputer")}
            onPress={onAnother}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  off: { paddingHorizontal: SPACE[1], paddingTop: SPACE[4], gap: SPACE[3], alignItems: "flex-start" },
  inset: { paddingHorizontal: SPACE[1] },
});
