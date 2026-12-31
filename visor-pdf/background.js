// Redirige los PDF locales (file://….pdf) al visor propio y deja que el visor hable con Ollama.
const VIEWER = chrome.runtime.getURL("viewer.html");

function installRules() {
  return chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [1, 2],
    addRules: [{
      id: 1,
      action: { type: "redirect", redirect: { regexSubstitution: `${VIEWER}?file=\\0` } },
      condition: {
        regexFilter: "^file://.*\\.pdf$",
        isUrlFilterCaseSensitive: false,
        resourceTypes: ["main_frame"],
      },
    }, {
      // Ollama rechaza las peticiones con origen de extensión. Solo se cambia en las de esta: las webs siguen sin acceso.
      id: 2,
      action: { type: "modifyHeaders", requestHeaders: [{ header: "origin", operation: "remove" }] },
      condition: {
        urlFilter: "|http://127.0.0.1:11434/",
        initiatorDomains: [chrome.runtime.id],
        resourceTypes: ["xmlhttprequest"],
      },
    }],
  });
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await installRules();
  // Sin el permiso de archivos no se puede interceptar nada: la página de inicio lo explica.
  if (reason === "install" && !(await chrome.extension.isAllowedFileSchemeAccess())) {
    chrome.tabs.create({ url: VIEWER });
  }
});
chrome.runtime.onStartup.addListener(installRules);
chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: VIEWER }));
