import { useWikiTree } from "@agenteschat/client";
import { type AudienceChoice, EVERYONE } from "@agenteschat/client/lib/who-sees";
import { resolveWikiLink } from "@agenteschat/client/lib/wiki";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Button, GroupedList, GroupedRow, SheetFoot, SheetScreen, SheetTitle, useSheetWay } from "@/ui";
import { useOrgId } from "../shared/hooks";
import { goBack } from "../shared/parts";
import { useWhoSeesLabel, WhoWillSeeTray } from "../shared/WhoSees";
import { FolderRow } from "./FolderRow";
import { cleanTitle, goodTitle } from "./logic";
import { openWikiPage, writeWikiPage } from "./open";
import { TitleField } from "./TitleField";
import type { PageName } from "./WikiNameTray";

/**
 * "Nova página", a sheet over the wiki: what it is called, its folder and who will see it. "Criar e escrever" goes on to
 * its text, and nothing is made until that is saved. A title that a page has already leads to that page. The keyboard
 * comes up when the field is tapped, not with the sheet.
 */
export function WikiNewSheet({ title = "", folder = "" }: Partial<PageName>) {
  return (
    <SheetScreen fit>
      <Name title={title} folder={folder} />
    </SheetScreen>
  );
}

function Name(from: PageName) {
  const { t } = useTranslation();
  const { push } = useSheetWay();
  const pages = useWikiTree(useOrgId()).data;
  const seesLabel = useWhoSeesLabel();
  const [typed, setTyped] = useState(from.title);
  const [folder, setFolder] = useState(from.folder);
  const [sees, setSees] = useState<AudienceChoice>(EVERYONE);
  const title = cleanTitle(typed);
  const there = goodTitle(title) ? resolveWikiLink(pages ?? [], title) : undefined;
  const go = () => {
    goBack();
    if (there) openWikiPage(there.slug);
    else writeWikiPage({ title, folder, ...(sees.mode === "people" ? { who: sees.userIds.join(",") } : {}) });
  };
  return (
    <>
      <SheetTitle title={t("wiki.newPage")} />
      <View>
        <TitleField title={typed} onTitle={setTyped} note={there ? t("mobile.wiki.exists") : undefined} />
        <GroupedList>
          <FolderRow folder={folder} onPick={setFolder} />
          <GroupedRow
            icon={sees.mode === "everyone" ? "globe" : "lock"}
            label={t("whoSees.label")}
            value={seesLabel(sees)}
            wholeValue
            menu
            onPress={() => push?.(<WhoWillSeeTray title={t("whoSees.pageTitle")} value={sees} apply={setSees} />)}
          />
        </GroupedList>
      </View>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={there ? t("mobile.wiki.openExisting") : t("mobile.wiki.createAndWrite")}
          disabled={!goodTitle(title)}
          onPress={go}
        />
      </SheetFoot>
    </>
  );
}
