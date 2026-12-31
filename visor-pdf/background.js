// Redirige los PDF locales (file://….pdf) al visor propio.
const VIEWER = chrome.runtime.getURL("viewer.html");

function installRule() {
  return chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [1],
    addRules: [{
      id: 1,
      action: { type: "redirect", redirect: { regexSubstitution: `${VIEWER}?file=\\0` } },
      condition: {
        regexFilter: "^file://.*\\.pdf$",
        isUrlFilterCaseSensitive: false,
        resourceTypes: ["main_frame"],
      },
    }],
  });
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await installRule();
  // Sin el permiso de archivos no se puede interceptar nada: la página de inicio lo explica.
  if (reason === "install" && !(await chrome.extension.isAllowedFileSchemeAccess())) {
    chrome.tabs.create({ url: VIEWER });
  }
});
chrome.runtime.onStartup.addListener(installRule);
chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: VIEWER }));
