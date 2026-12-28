import { useTrueSheetNavigation } from "@lodev09/react-native-true-sheet/navigation/expo-router";
import { useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BackHandler, Keyboard, type TextInputInstance } from "react-native";
import { useOrg } from "@/providers/org";
import { GroupedHeader, GroupedList, GroupedRow, SearchField, SheetScreen, SheetTitle } from "@/ui";
import { busyAgents } from "../agents/logic";
import { goBack } from "../shared/parts";
import { useConversations, useWorkingNow } from "../shared/queries";
import { ChatTargets } from "./ChatTargets";
import { CREATE_ORDER, mayCreate } from "./logic";
import { NEW_SHEET_DETENTS as DETENTS_REST } from "./sheet";
import { useMakes } from "./useMakes";
import { useOpenDm } from "./useOpenDm";

const DETENTS_TYPING = [1];

/**
 * "New" where the bar at the foot isn't there to open it in its glass (`features/tabs/BarGlass`): a wide window, and the
 * shortcuts on the app's icon. The system's new message: a sheet over the list, the "Para:" field in its head
 * (nothing focused until the person taps). Under it, everything as rows: what to start; the agents, the one you talked
 * to last first, a tap opening your conversation in this sheet's place (its keyboard down, as every screen opens: the
 * person taps the field); then the people, and "Invite people" at their end. Typing raises the sheet to the full detent
 * with the keyboard and filters the same agents and people (what to start steps aside, at once, as the system's own
 * search lists do).
 */
export function NewScreen() {
  const { t } = useTranslation();
  const focused = useIsFocused();
  const navigation = useTrueSheetNavigation();
  const { org } = useOrg();
  const list = useConversations();
  const busy = busyAgents(useWorkingNow());
  const openDm = useOpenDm();
  const field = useRef<TextInputInstance>(null);
  const [q, setQ] = useState("");
  const [typing, setTyping] = useState(false);
  const typed = q.trim();
  const invite = !typed && mayCreate(org, "invite");

  const cancel = () => {
    Keyboard.dismiss();
    goBack();
  };

  // The keyboard up: the sheet rises to the whole screen (the system animates the detent change); down, it may rest
  // at its opening height again. The route is a TrueSheet screen (`app/(app)/_layout.tsx`): its heights are its `detents`.
  useEffect(() => {
    navigation.setOptions({ detents: typing ? DETENTS_TYPING : DETENTS_REST });
  }, [navigation, typing]);

  // Android's back drops the keyboard first (as the field's blur does), not the sheet.
  useEffect(() => {
    if (!typing || !focused) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      field.current?.blur();
      Keyboard.dismiss();
      return true;
    });
    return () => sub.remove();
  });

  return (
    <SheetScreen>
      <SheetTitle
        title={t("mobile.new.title")}
        onClose={cancel}
        under={
          <SearchField
            ref={field}
            value={q}
            onChangeText={setQ}
            onFocus={() => setTyping(true)}
            onBlur={() => setTyping(false)}
            recipientLabel={t("mobile.new.to")}
            placeholder={t("mobile.new.search")}
            accessibilityLabel={t("mobile.new.chatSearch")}
            autoCapitalize="words"
            showCancel={false}
          />
        }
      />
      {typed ? null : <CreateList />}
      <ChatTargets
        q={typed}
        recent={list.rows}
        busy={busy}
        invite={invite}
        onAgent={(agentId) => void openDm({ agentId }, { replace: true })}
        onPerson={(userId) => void openDm({ userId }, { replace: true })}
        onClear={() => setQ("")}
      />
    </SheetScreen>
  );
}

/** What to start, as rows, but the invitation, which ends the people. */
const ROWS = CREATE_ORDER.filter((item) => item !== "invite");

/** Each name says what it makes: only a routine, which its name alone doesn't explain, keeps its line. */
function CreateList() {
  const { t } = useTranslation();
  const { makes, busy } = useMakes(ROWS);
  if (makes.length === 0) return null;
  return (
    <>
      <GroupedHeader>{t("mobile.new.create")}</GroupedHeader>
      <GroupedList>
        {makes.map(({ key, icon, label, onPress }) => (
          <GroupedRow
            key={key}
            icon={icon}
            label={label}
            {...(key === "routine" ? { sub: t("mobile.new.routineHint"), subLines: 2 } : {})}
            chevron
            disabled={busy}
            onPress={() => void onPress()}
          />
        ))}
      </GroupedList>
    </>
  );
}
