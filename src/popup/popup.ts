// The toolbar popup: switches and the subtitle slider for every setting, plus Popcat.
import { createSettings, isSettingKey } from "../shared/settings";

function main(): void {
  document.documentElement.lang = chrome.i18n.getUILanguage();
  for (const element of document.querySelectorAll<HTMLElement>("[data-i18n]")) {
    const key = element.dataset.i18n;
    if (key) element.textContent = chrome.i18n.getMessage(key) || element.textContent;
  }

  const settings = createSettings();
  const controls = [...document.querySelectorAll<HTMLInputElement>("input[data-setting]")];
  const saveStatus = document.querySelector<HTMLElement>(".save-status");
  const captionSlider = document.querySelector<HTMLInputElement>("#caption-scale");
  const captionReset = document.querySelector<HTMLButtonElement>(".caption-reset");
  const captionOutput = captionReset?.querySelector("output");
  const popcat = document.querySelector<HTMLButtonElement>(".popcat");
  if (!saveStatus || !captionSlider || !captionReset || !captionOutput || !popcat) return;
  const pending = new Set<string>();
  captionReset.title = chrome.i18n.getMessage("captionReset");
  captionReset.setAttribute("aria-label", captionReset.title);

  // Arrow functions keep the null checks above; hoisted declarations would not.
  const setSaveStatus = (key: string, error = false): void => {
    saveStatus.textContent = chrome.i18n.getMessage(key);
    saveStatus.classList.toggle("is-error", error);
  };
  const updateCaptionOutput = (): void => {
    captionOutput.textContent = `${captionSlider.value}%`;
    captionSlider.setAttribute("aria-valuetext", captionOutput.textContent);
  };
  const refresh = (keys: readonly string[] = Object.keys(settings.defaults)): void => {
    for (const control of controls) {
      const key = control.dataset.setting;
      if (!key || !isSettingKey(key) || !keys.includes(key)) continue;
      if (control.type === "checkbox") control.checked = settings.get(key) === 1;
      else control.value = String(settings.get(key));
    }
    updateCaptionOutput();
  };

  const saveControl = async (control: HTMLInputElement): Promise<void> => {
    const key = control.dataset.setting;
    if (!key || !isSettingKey(key) || pending.has(key)) return;
    const value = control.type === "checkbox" ? (control.checked ? 1 : 0) : control.valueAsNumber;
    const focused = document.activeElement;
    const restoreFocus = focused === control || (control === captionSlider && focused === captionReset);
    pending.add(key);
    control.disabled = true;
    if (control === captionSlider) captionReset.disabled = true;
    try {
      await settings.set(key, value);
      setSaveStatus("popupSaved");
    } catch {
      setSaveStatus("popupSaveError", true);
    } finally {
      pending.delete(key);
      refresh([key]);
      control.disabled = false;
      if (control === captionSlider) captionReset.disabled = false;
      if (restoreFocus && focused instanceof HTMLElement) focused.focus();
    }
  };
  for (const control of controls) control.addEventListener("change", () => saveControl(control));
  captionSlider.addEventListener("input", updateCaptionOutput);
  captionReset.addEventListener("click", () => {
    captionSlider.value = "100";
    updateCaptionOutput();
    saveControl(captionSlider);
  });
  settings.subscribe(refresh);
  settings.ready.then(() => {
    refresh();
    if (!settings.available) {
      setSaveStatus("popupLoadError", true);
      return;
    }
    for (const control of controls) control.disabled = false;
    captionReset.disabled = false;
  });

  const sound = new Audio(chrome.runtime.getURL("sfx/popcat.mp3"));
  popcat.addEventListener("click", () => {
    sound.currentTime = 0;
    sound.play().catch(() => {});
  });
}

main();
