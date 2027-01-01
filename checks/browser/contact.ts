// AC-app-119 and AC-contact-full-30: headless tabs do not become hidden when another opens.
// Keep these lifecycle controls in the test context, never in the page or its script.
const loading = location.hash === "#prerender";
if (loading) Object.defineProperty(document, "prerendering", { value: true, configurable: true });
window.addEventListener("hashchange", () => {
  if (location.hash === "#activate") {
    Object.defineProperty(document, "prerendering", { value: false });
    document.dispatchEvent(new Event("prerenderingchange"));
  } else {
    Object.defineProperty(document, "hidden", { value: location.hash === "#away", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }
  document.documentElement.dataset.lifecycle = location.hash;
});
