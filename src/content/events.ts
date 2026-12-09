// Types for the custom DOM events the content scripts send and listen to.
import type { SettingKey } from "../shared/settings";

// Sent by ui.ts when it has built the toolbar for a watch page. The signal
// aborts when that toolbar goes away.
export interface ReadyDetail {
  watch: HTMLElement;
  toolbar: HTMLElement;
  mount: HTMLElement;
  signal: AbortSignal;
}

declare global {
  interface DocumentEventMap {
    // YouTube's app navigates in the page and fires these.
    "yt-navigate-start": Event;
    "yt-navigate-finish": Event;
    "yt-page-data-updated": Event;
    // The toolbar in ui.ts and the feature modules talk through these.
    "youtube-helper-ready": CustomEvent<ReadyDetail>;
    "youtube-helper-update": Event;
    "youtube-helper-settings-change": CustomEvent<{ keys: SettingKey[] }>;
  }
}
