import { KeepsKeys } from "../../shared/KeepsKeys";
import { FocusLive } from "../../shared/parts";
import { SheetHostProvider } from "../../shared/SheetHost";
import { useLettered } from "../shared/fonts";
import { ClosedPage } from "../shared/LiveBar";
import { useLiveFile } from "../shared/useLiveFile";
import { canvasFaces } from "./board";
import { CanvasPage } from "./CanvasPage";

interface CanvasScreenProps {
  id: string;
  /** A message of the file's conversation to open at (ADR 0199). */
  focusId?: string | null;
}

/** A canvas on the phone (ADR 0196 §9, ADR 0339): its page (`CanvasPage`), or why it can't be opened. */
export function CanvasScreen(props: CanvasScreenProps) {
  return (
    <SheetHostProvider>
      <FocusLive>
        <KeepsKeys>
          <Canvas {...props} />
        </KeepsKeys>
      </FocusLive>
    </SheetHostProvider>
  );
}

function Canvas({ id, focusId = null }: CanvasScreenProps) {
  const file = useLiveFile(id, "canvas", focusId);
  const { closed, title } = file;
  const room = useLettered(file.room, canvasFaces);
  return closed ? <ClosedPage reason={closed} title={title} /> : <CanvasPage id={id} file={{ ...file, room }} />;
}
