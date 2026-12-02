export function changeBrowserLanguages(languages: string[]) {
  Object.defineProperty(navigator, "languages", {
    configurable: true,
    value: languages,
  });
  window.dispatchEvent(new Event("languagechange"));
}
