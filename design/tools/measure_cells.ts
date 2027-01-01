type Reading = {
  cell: string;
  problems: string[];
  pairs: string[];
  size?: string;
  text?: string;
};

({
  focus: (e: HTMLElement) => {
    e.style.outline = 'var(--focus-width) solid var(--color-focus-mark)';
    e.style.outlineOffset = 'var(--focus-offset)';
  },
  resized: () => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  viewport: () => ({
    height: document.documentElement.scrollHeight,
    sideways: document.documentElement.scrollWidth - innerWidth,
  }),
  boxes: (cells: HTMLElement[]) => cells.map(cell => {
    const r = cell.getBoundingClientRect();
    return { x: r.x, y: r.y + scrollY, width: r.width, height: r.height };
  }),
  elements: (all: HTMLElement[]) => all.map(e => {
    const r = e.getBoundingClientRect();
    const round = (n: number) => Math.round(n * 1000) / 1000;
    const element = e.dataset.element!;
    // Part of a message can be scrolled out of its frame. Its box ends where the frame cuts it.
    const frame = e.parentElement!.closest('.message-list')?.getBoundingClientRect();
    const top = Math.max(r.top, frame?.top ?? r.top);
    const height = Math.max(0, Math.min(r.bottom, frame?.bottom ?? r.bottom) - top);
    // The hidden field, the skip link and the spoken line are meant to have no box in the layout.
    const visible = r.width > 0 && height > 0 && getComputedStyle(e).visibility !== 'hidden' &&
      !/\.(trap|skip-link|spoken)$/.test(element);
    return { element, visible, x: round(r.x), y: round(top + scrollY), width: round(r.width), height: round(height) };
  }),
  cells: (cells: HTMLElement[]) => cells.map(cell => {
    const out: Reading = { cell: cell.id, problems: [], pairs: [] };
    const seen = (e: Element) => {
      const s = getComputedStyle(e);
      const r = e.getBoundingClientRect();
      return s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0 &&
        r.width > 1 && r.height > 1 && !e.closest('.spoken-line,.unseen-field');
    };
    const ground = (e: Element | null) => {
      for (let n = e; n; n = n.parentElement) {
        const color = getComputedStyle(n).backgroundColor;
        if (color !== 'rgba(0, 0, 0, 0)') return color;
      }
      return '';
    };
    const pair = (kind: string, color: string, back: string) => {
      const k = `${kind}|${color}|${back}`;
      if (!out.pairs.includes(k)) out.pairs.push(k);
    };
    if (cell.scrollWidth > cell.clientWidth + 1) {
      out.problems.push('scrolls sideways by ' + (cell.scrollWidth - cell.clientWidth));
    }
    for (const e of cell.querySelectorAll('*')) {
      if (!seen(e)) continue;
      const style = getComputedStyle(e);
      const words = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent?.trim());
      if (!e.closest('svg') && words) {
        pair('words', style.color, ground(e));
        // Spacing also follows the last letter or a hanging space of a line, where no ink can be cut off.
        const blank = (parseFloat(style.letterSpacing) || 0) + (parseFloat(style.wordSpacing) || 0);
        if (e.scrollWidth > e.clientWidth + 1 + Math.max(0, blank) && style.display !== 'inline') {
          out.problems.push(`${e.className || e.tagName.toLowerCase()} is cut off`);
        }
      }
      if (e.matches('input,textarea')) {
        pair(e.getAttribute('aria-invalid') ? 'wrong field' : 'outline', style.borderTopColor, ground(e));
        pair('words', style.color, ground(e));
        pair('outline', style.borderTopColor, ground(e.parentElement));
        if (e.getAttribute('placeholder')) pair('words', getComputedStyle(e, '::placeholder').color, ground(e));
      }
      if (e.matches('a,button,input,textarea')) {
        const box = e.getBoundingClientRect();
        if (box.height < 43.9 || (box.width < 43.9 && !e.matches('.sentence'))) {
          out.problems.push(`${e.className} is ${box.width.toFixed(1)} by ${box.height.toFixed(1)}`);
        }
      }
      if (e.matches('.round-button span')) {
        pair('outline', style.borderTopColor, style.backgroundColor);
        pair('outline', style.borderTopColor, ground(e.closest('button')));
        const sign = [...e.querySelectorAll('svg')].find(seen);
        if (sign) pair('sign', getComputedStyle(sign).color, style.backgroundColor);
      }
    }
    const on = cell.querySelector('[data-on]') || cell.querySelector('h1,h2,h3,p,li') || cell.firstElementChild!;
    const style = getComputedStyle(on);
    const r = on.getBoundingClientRect();
    if (style.outlineStyle !== 'none' && style.outlineWidth !== '0px') {
      pair('focus mark', style.outlineColor, ground(on.parentElement));
    }
    out.size = `${Math.round(r.width)} by ${Math.round(r.height)}`;
    out.text = style.fontSize;
    return out;
  }),
});
