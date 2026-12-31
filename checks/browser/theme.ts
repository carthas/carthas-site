// AC-UC-11-main-01: sample the first paintable frame, before waiting for load or pageshow.
requestAnimationFrame(function frame() {
  if (!document.body) {
    requestAnimationFrame(frame);
    return;
  }
  document.documentElement.dataset.firstBackground = getComputedStyle(document.body).backgroundColor;
});
