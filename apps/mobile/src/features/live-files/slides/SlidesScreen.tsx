import { KeepsKeys } from "../../shared/KeepsKeys";
import { FocusLive } from "../../shared/parts";
import { SheetHostProvider } from "../../shared/SheetHost";
import { useLettered } from "../shared/fonts";
import { ClosedPage } from "../shared/LiveBar";
import { useLiveFile } from "../shared/useLiveFile";
import { DeckPage } from "./DeckPage";
import { deckFaces } from "./logic";
import { SlidePage } from "./SlidePage";

interface SlidesScreenProps {
  id: string;
  /** The slide opened on a page of its own, null: all of them. */
  slide: string | null;
  /** A message of the file's conversation to open at (ADR 0199). */
  focusId?: string | null;
}

/**
 * A presentation on the phone (ADR 0196 §9, ADR 0339): its slides one under the other (`DeckPage`), and each on a page
 * of its own (`SlidePage`), the same screen pushed again with `slide`.
 */
export function SlidesScreen(props: SlidesScreenProps) {
  return (
    <SheetHostProvider>
      <FocusLive>
        <KeepsKeys>
          <Presentation {...props} />
        </KeepsKeys>
      </FocusLive>
    </SheetHostProvider>
  );
}

function Presentation({ id, slide, focusId = null }: SlidesScreenProps) {
  const opened = useLiveFile(id, "slides", focusId);
  const { closed, title } = opened;
  const file = { ...opened, room: useLettered(opened.room, deckFaces) };
  if (closed) return <ClosedPage reason={closed} title={title} />;
  return slide ? <SlidePage id={id} file={file} first={slide} /> : <DeckPage id={id} file={file} />;
}
