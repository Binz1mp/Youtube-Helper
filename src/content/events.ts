// Types for the custom DOM events the content scripts listen to.
declare global {
  interface DocumentEventMap {
    // YouTube's app navigates in the page and fires these.
    "yt-navigate-start": Event;
    "yt-navigate-finish": Event;
    "yt-page-data-updated": Event;
  }
}

export {};
