async function toggleWidget() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || tab.url.startsWith("vivaldi://") || tab.url.startsWith("chrome://")) {
    return;
  }

  try {
    await chrome.tabs.sendMessage(tab.id, { action: "TOGGLE_SIDEBAR" });
  } catch {
    // Inject on demand if page was loaded before the extension reloaded
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["engine.js", "content.js"]
      });
      await chrome.tabs.sendMessage(tab.id, { action: "TOGGLE_SIDEBAR" });
    } catch (e) {
      console.warn("Script injection blocked on this tab:", e);
    }
  }
}

// Responds to clicking the toolbar icon
chrome.action.onClicked.addListener(() => {
  toggleWidget();
});

// Responds to keyboard shortcuts
chrome.commands.onCommand.addListener((command) => {
  if (command === "toggle-sidebar") {
    toggleWidget();
  }
});
