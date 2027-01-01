// AC-app-43: count only the swap, after the fallback has painted at the requested text size.
(async () => {
  const painted = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  await painted();
  if (!PerformanceObserver.supportedEntryTypes.includes("layout-shift")) throw new Error("Missing layout shift API");
  const shifts: number[] = [];
  const collect = (entries: PerformanceEntry[]) => {
    for (const entry of entries) shifts.push((entry as PerformanceEntry & { value: number }).value);
  };
  const observer = new PerformanceObserver(list => collect(list.getEntries()));
  observer.observe({ type: "layout-shift" });
  const root = document.documentElement;
  root.dataset.fallback = document.fonts.status;
  await document.fonts.ready;
  await painted();
  collect(observer.takeRecords());
  observer.disconnect();
  const text = document.createRange();
  text.selectNodeContents(document.querySelector('[data-element="work.intro"]')!);
  root.dataset.lines = String(text.getClientRects().length);
  root.dataset.loaded = String(Array.from(document.fonts).some(face => face.status === "loaded" && face.display === "swap"));
  root.dataset.shifts = JSON.stringify(shifts);
})();
