// Content script entry at document_idle: the toolbar and the features on it.
// Keep this order: it is the order the scripts ran in before (v2.0.3), and hover
// copies the other buttons after they have handled "youtube-helper-ready".
import { startToolbar } from "./ui";
import { setupRelatedWide } from "./related-wide";
import { setupHover } from "./hover";
import { setupCaptions } from "./captions";
import { setupPip } from "./pip";
import { setupTop } from "./top";

startToolbar();
setupRelatedWide();
setupHover();
setupCaptions();
setupPip();
setupTop();
