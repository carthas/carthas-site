(() => {
  const root = document.documentElement;
  const device = matchMedia("(prefers-color-scheme: dark)");
  let pageOnly: string | undefined;
  const now = (): string => root.dataset.theme ?? (device.matches ? "dark" : "light");
  const mark = (): void => document.querySelectorAll("[data-theme-switch]").forEach((button) => {
    button.ariaPressed = String(now() === "dark");
  });
  const show = (): void => {
    let pick = pageOnly;
    if (!pick) {
      try { pick = localStorage.getItem("theme") ?? undefined; }
      catch { pick = undefined; }
    }
    if (pick) root.dataset.theme = pick;
    else delete root.dataset.theme;
    mark();
  };
  show();
  device.addEventListener("change", mark);
  addEventListener("DOMContentLoaded", mark);
  addEventListener("pageshow", show);
  document.addEventListener("prerenderingchange", show);
  addEventListener("click", (e) => {
    if (!(e.target as Element).closest("[data-theme-switch]")) return;
    const next = now() === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    mark();
    try {
      localStorage.setItem("theme", next);
      pageOnly = undefined;
    } catch {
      pageOnly = next;
    }
  });
})();
