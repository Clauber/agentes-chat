import { KeepsKeys } from "../../shared/KeepsKeys";
import { FocusLive } from "../../shared/parts";
import { SheetHostProvider } from "../../shared/SheetHost";
import { ClosedPage } from "../shared/LiveBar";
import { useLiveFile } from "../shared/useLiveFile";
import { SheetPage } from "./SheetPage";

interface SpreadsheetScreenProps {
  id: string;
  /** A message of the file's conversation to open at (ADR 0199). */
  focusId?: string | null;
}

/** A live spreadsheet on the phone (ADR 0196 §9, ADR 0339): its page (`SheetPage`), or why it can't be opened. */
export function SpreadsheetScreen(props: SpreadsheetScreenProps) {
  return (
    <SheetHostProvider>
      <FocusLive>
        <KeepsKeys>
          <Spreadsheet {...props} />
        </KeepsKeys>
      </FocusLive>
    </SheetHostProvider>
  );
}

function Spreadsheet({ id, focusId = null }: SpreadsheetScreenProps) {
  const file = useLiveFile(id, "spreadsheet", focusId);
  const { closed, title } = file;
  return closed ? <ClosedPage reason={closed} title={title} /> : <SheetPage id={id} file={file} />;
}
