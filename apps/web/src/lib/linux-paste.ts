/**
 * The desktop app on Linux paints with WebKitGTK, which before 2.54.1 gives the paste of a copied picture no file
 * and no type (WebKit bug 325114). The async clipboard still reads it, but only while the paste is being handled
 * (WebKit refuses it afterwards), so the read starts inside the event. The picture then goes to where the person
 * pasted as a second paste that carries it, which every paste handler of the site already takes. Once WebKitGTK
 * gives the file itself this does nothing, and can be removed when the old versions are gone.
 */
export function restoreImagePaste(target: Document = document): () => void {
  const onPaste = (event: ClipboardEvent) => {
    const data = event.clipboardData;
    // The second paste is not trusted, so it never comes back here.
    if (!event.isTrusted || !data || data.files.length > 0) return;
    if (Array.from(data.items).some((item) => item.kind === "file")) return;
    // Text pastes as always (a spreadsheet's cells come with a picture of them, and the person means the text).
    if (data.getData("text/plain")) return;
    const into = event.target;
    // A rich editor pastes a web page's picture from its HTML by itself: a second one would double it.
    if (!(into instanceof HTMLElement) || (into.isContentEditable && data.getData("text/html"))) return;
    if (!navigator.clipboard?.read) return;
    void navigator.clipboard
      .read()
      .then(async (items) => {
        const picture = items.find((item) => item.types.includes("image/png"));
        if (!picture) return;
        const blob = await picture.getType("image/png");
        if (!into.isConnected) return;
        const carried = new DataTransfer();
        carried.items.add(new File([blob], "image.png", { type: "image/png" }));
        into.dispatchEvent(new ClipboardEvent("paste", { clipboardData: carried, bubbles: true, cancelable: true }));
      })
      // Refused or gone from the clipboard: the paste stays what it was.
      .catch(() => {});
  };
  // Capture: before any handler that stops the event.
  target.addEventListener("paste", onPaste, true);
  return () => target.removeEventListener("paste", onPaste, true);
}
