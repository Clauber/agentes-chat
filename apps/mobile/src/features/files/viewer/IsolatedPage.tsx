import { isolatedPage } from "@agenteschat/client/lib/isolated-page";
import { useEffect, useMemo, useReducer, useState } from "react";
import { StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { ISOLATED_WEB_VIEW, STORAGE_STANDINS } from "../../blocks/logic";
import { LoadFailed } from "../../shared/FirstUse";
import { useColors } from "../../shared/hooks";
import { documentPage } from "../document-preview";
import { PageBones } from "../PageBones";

/** Before a page's own head: the phone's width, and stand-ins for the storage a page here has none of. */
const PAGE_HEAD = `<meta name="viewport" content="width=device-width, initial-scale=1">${STORAGE_STANDINS}`;

const DRAWN = "drawn";
/**
 * Said by the page itself in the second frame after it loaded, which comes once the first is on the screen. A web view
 * tells of the load alone: the first one an iPhone makes stood blank for two seconds between its bones and its words.
 */
const SAYS_DRAWN = `(function(){
function say(){requestAnimationFrame(function(){requestAnimationFrame(function(){window.ReactNativeWebView.postMessage("${DRAWN}")})})}
document.readyState==="complete"?say():window.addEventListener("load",say);
})();true;`;
/** For one that loaded and never says it: what it shows by then is what there is. */
const SAYS_IT_BY = 4000;

/**
 * A page drawn as a page, apart from the app as everything an agent writes runs (ADR 0019: `ISOLATED_WEB_VIEW` with
 * `isolatedPage`'s policy: no network, cookies, storage or way off it), at the phone's width. On white, as a page is
 * when it sets no background of its own. `look`: the style of one whose HTML says nothing of how it reads, already at
 * the reader's text size: it stands on the app's own ground.
 */
export function IsolatedPage({
  html,
  failed,
  error,
  onRetry,
  look = "",
}: {
  /** Once it is here. */
  html: string | undefined;
  failed: boolean;
  error?: unknown;
  onRetry: () => void;
  look?: string;
}) {
  const source = useMemo(
    () => (html !== undefined ? { html: isolatedPage(html, PAGE_HEAD + look) } : null),
    [html, look],
  );
  const [page, update] = useReducer(documentPage, "open");
  if (source === null) return failed ? <LoadFailed size="page" error={error} onRetry={onRetry} /> : <PageBones />;
  if (page === "failed") return <LoadFailed size="page" onRetry={() => update("retry")} />;
  return <Drawing key={page} source={source} own={look !== ""} onEvent={update} />;
}

/** The page in its web view, under its bones until it is drawn. `own`: it stands on the app's ground. */
function Drawing({
  source,
  own,
  onEvent,
}: {
  source: { html: string };
  own: boolean;
  onEvent: (event: "discarded" | "error") => void;
}) {
  const c = useColors();
  const [at, setAt] = useState<"loads" | "loaded" | "drawn">("loads");
  useEffect(() => {
    if (at !== "loaded") return;
    const late = setTimeout(() => setAt("drawn"), SAYS_IT_BY);
    return () => clearTimeout(late);
  }, [at]);
  return (
    <View style={styles.fill}>
      <WebView
        source={source}
        {...ISOLATED_WEB_VIEW}
        {...(own ? { textZoom: 100 } : {})}
        injectedJavaScript={SAYS_DRAWN}
        // Whoever wrote the page can say this too, and nothing else it says is heard.
        onMessage={(event) => event.nativeEvent.data === DRAWN && setAt("drawn")}
        onLoadEnd={() => setAt((now) => (now === "loads" ? "loaded" : now))}
        onError={() => onEvent("error")}
        onContentProcessDidTerminate={() => onEvent("discarded")}
        onRenderProcessGone={(event) => onEvent(event.nativeEvent.didCrash ? "error" : "discarded")}
        // iOS: the page scrolls under the home indicator and ends above it (a web view's own default is "never").
        contentInsetAdjustmentBehavior="automatic"
        style={[styles.fill, { backgroundColor: own ? c.bg : "#fff" }]}
      />
      {at === "drawn" ? null : <PageBones cover />}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
