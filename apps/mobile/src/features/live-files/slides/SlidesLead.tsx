import type { PeerState } from "@agenteschat/live/awareness";
import { useTranslation } from "react-i18next";
import { router } from "@/ui/navigation";
import { Lead } from "../shared/Lead";
import { usePeerLook } from "../shared/peers";
import type { LiveDoc } from "../shared/useLiveDoc";
import { presenterOf } from "./logic";
import { slideShowRoute } from "./routes";

const slideOf = ({ presenting, at }: PeerState) => presenting?.slide ?? at?.slide;

/**
 * Who leads the way in a presentation (ADR 0196 §5), over the page's glass: whom this person follows there, to whose
 * slide the page goes, or who presents, to be followed. `quiet`: the person is writing.
 */
export function SlidesLead({
  live,
  fileId,
  quiet,
  onGo,
}: {
  live: LiveDoc;
  fileId: string;
  quiet: boolean;
  onGo: (slideId: string) => void;
}) {
  const { t } = useTranslation();
  const look = usePeerLook();
  return (
    <Lead
      live={live}
      fileId={fileId}
      quiet={quiet}
      place={slideOf}
      onGo={(state) => {
        const slide = slideOf(state);
        if (slide) onGo(slide);
      }}
      besides={(peers) => {
        const presenter = presenterOf(peers);
        return (
          presenter && {
            who: presenter.user,
            words: t("live.slides.presenting.who", { name: look(presenter.user).name }),
            action: t("live.slides.presenting.follow"),
            onAction: () => router.push(slideShowRoute(fileId, { follow: presenter.clientId })),
          }
        );
      }}
    />
  );
}
