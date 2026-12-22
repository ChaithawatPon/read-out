// Which messages a content script may send to background. Page scripts cannot reach chrome.runtime at all;
// the only content script is the reading panel, and it may only drive the tab being read.
export const PANEL_ACTIONS = new Set(["pause", "resume", "stop", "speed"]);

export function isAllowed(message, sender, readingTabId) {
  if (!sender?.tab) return true; // the popup and the offscreen document
  return PANEL_ACTIONS.has(message?.type) && sender.tab.id === readingTabId;
}
