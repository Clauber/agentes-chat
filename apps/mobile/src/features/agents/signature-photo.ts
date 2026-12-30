import type { SignatureOf, SignaturePictureInput } from "@agenteschat/client";
import { router } from "@/ui/navigation";
import type { PickedPhoto } from "../chat/wallpaper-photo";

/** What the server says of words or a picture it doesn't let under an email: sent again as they are, they get the same. */
export const SIGNATURE_REFUSED = "agent_mail.signature_refused";

/** A photo picked for a signature, on its way to the page that frames it (too big for a route's params). */
export interface PickedSignaturePhoto {
  photo: PickedPhoto;
  use: SignaturePictureInput["use"];
  of: SignatureOf;
  /** Told the uploaded one's id, for the signature that names it. */
  onAdded: (id: string) => void;
}

let picked: PickedSignaturePhoto | null = null;
export const pickedSignaturePhoto = () => picked;
export const setPickedSignaturePhoto = (next: PickedSignaturePhoto | null) => {
  picked = next;
};

export function frameSignaturePhoto(next: PickedSignaturePhoto) {
  picked = next;
  router.push("/signature-photo");
}
