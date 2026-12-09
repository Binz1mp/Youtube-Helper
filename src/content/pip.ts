// Picture-in-picture toolbar button.
import * as ui from "./ui";

export function setupPip(): void {
  document.addEventListener("youtube-helper-ready", ({ detail: { watch, toolbar, signal } }) => {
    const button = toolbar.querySelector<HTMLButtonElement>(".pip_button");
    if (!button) return;
    let pending = false;
    const getVideo = (): HTMLVideoElement | null => ui.getPlayer(watch)?.querySelector("video") ?? null;
    // An arrow function keeps the null check above; a hoisted declaration would not.
    const refresh = (): void => {
      const video = getVideo();
      const active = Boolean(video && document.pictureInPictureElement === video);
      button.disabled = pending || !video || !document.pictureInPictureEnabled ||
        video.disablePictureInPicture || video.readyState === 0;
      ui.setButton(button, ui.message(active ? "pipExit" : "pipButton", "PIP"), active);
    };
    button.addEventListener("click", async () => {
      const video = getVideo();
      if (!video || pending) return;
      pending = true;
      refresh();
      ui.announce(toolbar, "");
      try {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else await video.requestPictureInPicture();
      } catch (error) {
        if (!signal.aborted) {
          ui.announce(toolbar, ui.message("pipError", "Play the video and try PIP again."));
          console.warn("Youtube Helper: picture-in-picture failed.", error);
        }
      } finally {
        pending = false;
        if (!signal.aborted) refresh();
      }
    }, { signal });
    document.addEventListener("youtube-helper-update", refresh, { signal });
    for (const type of ["loadedmetadata", "emptied", "enterpictureinpicture", "leavepictureinpicture"]) {
      document.addEventListener(type, refresh, { signal, capture: true });
    }
    refresh();
  });
}
