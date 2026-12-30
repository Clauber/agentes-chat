import { createApi } from "@/lib/api";
import { setupI18n } from "@/providers/i18n";
import type { Choice } from "./logic";
import { refreshHomeCards } from "./refresh";
import { homeWidgets } from "./store";

/**
 * The cards nothing on screen reads (`which`; all of them on a system wake), with the app's ordinary GETs and each
 * place's own cookie. The launcher and the widget extension never authenticate.
 */
export async function refreshInBackground(which?: (choice: Choice) => boolean) {
  if (!homeWidgets) return;
  const i18n = setupI18n();
  const at = (place: string) => {
    const api = createApi(place);
    return { me: api.account.me, widget: api.dashboards.widget };
  };
  return refreshHomeCards(homeWidgets, { at, language: i18n.language, say: (key) => i18n.t(key) }, which);
}
