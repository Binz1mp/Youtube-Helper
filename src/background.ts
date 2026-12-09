// Opens the update notes, in Korean or English, when the extension is installed or updated.
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason !== "install" && reason !== "update") return;
  const lang = navigator.language.toLocaleLowerCase().substring(0, 2);
  const page = lang === "ko" ? "updatenote/update_ko.html" : "updatenote/update_en.html";
  chrome.tabs.create({ url: chrome.runtime.getURL(page) });
});
