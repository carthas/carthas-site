// AC-app-43: read the browser's parsed @font-face rules, including size-adjust which is not on FontFace.
Array.from(document.styleSheets).flatMap(sheet => Array.from(sheet.cssRules))
  .filter(rule => rule instanceof CSSFontFaceRule)
  .map(({ style }) => ({
    family: style.fontFamily.replaceAll('"', ''),
    weight: style.fontWeight,
    display: style.getPropertyValue("font-display"),
    size: style.getPropertyValue("size-adjust"),
    ascent: style.getPropertyValue("ascent-override"),
    descent: style.getPropertyValue("descent-override"),
    gap: style.getPropertyValue("line-gap-override"),
  }));
