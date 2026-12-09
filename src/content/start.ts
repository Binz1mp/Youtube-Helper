// Content script entry at document_start: the Shorts conversion has to be
// listening before YouTube's app finishes its first navigation.
import { createSettings } from "../shared/settings";
import { startShorts } from "./shorts";

startShorts(createSettings());
