import { createApp } from "vue";
import Buefy from "buefy";
import { createPinia } from "pinia";
import { noticeErrorsWith, setupErrorHandling } from "@/lib/util";
import App from "@/App.vue";
import "@/main.scss";
import { useHistoryStore } from "@/stores/history";
import { useTimingsStore } from "@/stores/timings";
import { useLyricsLookupStore } from "@/stores/lyricsLookup";
import { usePluginsStore } from "@/stores/plugins";
import { applyThemePreference, loadThemePreference } from "@/lib/colorScheme";
import { appName } from "@/constants";
import { registerServiceWorker } from "@/lib/serviceWorker";

// Import our optimized FontAwesome configuration
import FontAwesomeIcon from "./plugins/fontawesome";

// Set error handling
const logError = setupErrorHandling();

// Ahead of the `load` handler below:
// a forced theme has to reach the root element before the first paint, not once the app mounts.
applyThemePreference(loadThemePreference());
document.title = appName();

window.addEventListener("load", function () {
  const pinia = createPinia();
  const app = createApp(App);
  app.use(pinia);
  app.use(Buefy, {
    defaultIconPack: "fas",
    defaultIconComponent: "font-awesome-icon",
  });
  app.config.errorHandler = logError;
  noticeErrorsWith(app.config.globalProperties.$buefy.snackbar);
  app.component("font-awesome-icon", FontAwesomeIcon);

  // Options stores can't auto-wire persistence via watch() inside setup, so
  // register the timings store's $subscribe hook once Pinia is active.
  useTimingsStore().setupPersistence();
  // Same for the watchers that carry timings across voice renames and lyric edits.
  useTimingsStore().setupVoiceReconciliation();
  useTimingsStore().setupSegmentReconciliation();
  useHistoryStore().setupPersistence();

  void useLyricsLookupStore().loadProvider();
  void usePluginsStore().load();

  const root = app.mount("#app");

  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    registerServiceWorker((activate) =>
      root.$buefy.snackbar.open({
        message: "A new version is available.",
        actionText: "Reload",
        onAction: activate,
        cancelText: "Later",
        indefinite: true,
        position: "is-bottom",
      }),
    );
  }
});
