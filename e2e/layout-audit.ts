import type { Box, LayoutIssue } from './layout-types';

/** Runs in the browser. Scrollable content is inspected at each viewport-height
 * stop; clipping by a non-scrolling ancestor is never excused as scrolling. */
export async function auditLayout(): Promise<LayoutIssue[]> {
  const issues = new Map<string, LayoutIssue>();
  const tolerance = 1.5;
  const canvas = document.createElement('canvas').getContext('2d');
  if (!canvas) throw new Error('Layout audit requires canvas text metrics to measure painted glyphs');
  const measurements = new Map<string, TextMetrics>();
  function inkBounds(node: Node, style: CSSStyleDeclaration): Box[] {
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const rectangles: Box[] = [];
    const range = document.createRange();
    // A Range includes the font's entire ascent/descent, including empty space
    // above capitals and below the baseline. Tight but readable display type
    // therefore has intersecting Range boxes without intersecting letters.
    // Measure each word's ink instead, keeping the DOM's wrapping and spacing.
    for (const word of (node.textContent ?? '').matchAll(/\S+/gu)) {
      const value = style.textTransform === 'uppercase' ? word[0].toUpperCase() : style.textTransform === 'lowercase' ? word[0].toLowerCase() : word[0];
      const key = `${font}:${value}`;
      let metrics = measurements.get(key);
      if (!metrics) { canvas!.font = font; metrics = canvas!.measureText(value); measurements.set(key, metrics); }
      range.setStart(node, word.index); range.setEnd(node, word.index + word[0].length);
      for (const rect of range.getClientRects()) {
        if (rect.width < .5 || rect.height < .5) continue;
        const fontHeight = metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent;
        if (!Number.isFinite(fontHeight) || fontHeight <= 0) throw new Error(`Missing font metrics for ${font}`);
        const baseline = rect.top + (rect.height - fontHeight) / 2 + metrics.fontBoundingBoxAscent;
        const top = baseline - metrics.actualBoundingBoxAscent, bottom = baseline + metrics.actualBoundingBoxDescent;
        rectangles.push({ left: rect.left, right: rect.right, width: rect.width, top, bottom, height: bottom - top });
      }
    }
    return rectangles;
  }
  const box = (r: DOMRect | Box): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height });
  const describe = (e: Element) => {
    const parts: string[] = [];
    for (let current: Element | null = e; current && parts.length < 4; current = current.parentElement) {
      const label = current.getAttribute('aria-label');
      parts.unshift(`${current.tagName.toLowerCase()}${current.id ? `#${current.id}` : ''}${typeof current.className === 'string' ? current.className.trim().split(/\s+/).filter(Boolean).map(name => `.${name}`).join('') : ''}${label ? `[aria-label="${label}"]` : ''}`);
    }
    return parts.join(' > ');
  };
  const add = (issue: LayoutIssue) => {
    const key = JSON.stringify([issue.kind, issue.element, issue.text, issue.other?.element, issue.other?.text]);
    if (!issues.has(key)) issues.set(key, issue);
  };
  const intersect = (a: Box, b: Box, x = true, y = true): Box => {
    const left = x ? Math.max(a.left, b.left) : a.left, right = x ? Math.min(a.right, b.right) : a.right;
    const top = y ? Math.max(a.top, b.top) : a.top, bottom = y ? Math.min(a.bottom, b.bottom) : a.bottom;
    return { left, right, top, bottom, width: right - left, height: bottom - top };
  };
  const scrolls = (e: Element, axis: 'X' | 'Y') => {
    const style = getComputedStyle(e);
    return /auto|scroll/.test(style[axis === 'X' ? 'overflowX' : 'overflowY']) && (axis === 'X' ? e.scrollWidth > e.clientWidth + tolerance : e.scrollHeight > e.clientHeight + tolerance);
  };
  function inspect() {
    const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: innerWidth, height: innerHeight };
    const documentWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    if (documentWidth > innerWidth + tolerance) add({ kind: 'horizontal-overflow', element: 'document', text: '', rect: viewport, detail: `scrollWidth=${documentWidth}px > viewportWidth=${innerWidth}px (excess=${documentWidth - innerWidth}px)` });
    const modal = document.querySelector('dialog:modal');
    const root = modal ?? document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const texts: { element: Element; text: string; rect: Box; node: Node }[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.parentElement;
      const text = node.textContent?.trim();
      if (!element || !text || element.closest('script,style,svg,option,textarea')) continue;
      const styles = getComputedStyle(element);
      if (styles.visibility !== 'visible' || styles.display === 'none') continue;
      let hidden = false;
      for (let parent: Element | null = element; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        // Closed details may still expose stale/internal layout rectangles,
        // particularly in WebKit. Only their first summary is painted.
        if (parent instanceof HTMLDetailsElement && !parent.open) {
          const summary = [...parent.children].find(child => child.tagName === 'SUMMARY');
          if (!summary?.contains(element)) { hidden = true; break; }
        }
        // Visually hidden accessibility text is intentional, not visible typography.
        if (Number(style.opacity) === 0 || style.display === 'none' || style.contentVisibility === 'hidden' || style.clip !== 'auto' || style.clipPath === 'inset(50%)') { hidden = true; break; }
      }
      if (hidden) continue;
      for (const bounds of inkBounds(node, styles)) {
        if (bounds.width < .5 || bounds.height < .5) continue;
        const rect = box(bounds);
        let visible = rect;
        let verticalScroll = false;
        let fixed = false;
        for (let parent: Element | null = element; parent && parent !== document.documentElement; parent = parent.parentElement) {
          const style = getComputedStyle(parent);
          fixed ||= style.position === 'fixed';
          const clipX = /hidden|clip|auto|scroll/.test(style.overflowX);
          const clipY = /hidden|clip|auto|scroll/.test(style.overflowY);
          if (!clipX && !clipY) continue;
          const edge = parent.getBoundingClientRect();
          const scaleX = parent instanceof HTMLElement && parent.offsetWidth ? edge.width / parent.offsetWidth : 1;
          const scaleY = parent instanceof HTMLElement && parent.offsetHeight ? edge.height / parent.offsetHeight : 1;
          const clip = { left: edge.left + parent.clientLeft * scaleX, top: edge.top + parent.clientTop * scaleY,
            right: edge.left + (parent.clientLeft + parent.clientWidth) * scaleX, bottom: edge.top + (parent.clientTop + parent.clientHeight) * scaleY,
            width: parent.clientWidth * scaleX, height: parent.clientHeight * scaleY };
          const scrollingX = scrolls(parent, 'X'), scrollingY = scrolls(parent, 'Y');
          verticalScroll ||= scrollingY;
          if (visible.width > 0 && visible.height > 0) {
            const clippedX = clipX && !scrollingX && (visible.left < clip.left - tolerance || visible.right > clip.right + tolerance);
            const clippedY = clipY && !scrollingY && (visible.top < clip.top - tolerance || visible.bottom > clip.bottom + tolerance);
            if (clippedX || clippedY) add({ kind: 'clipped', element: describe(element), text, rect,
              other: { element: describe(parent), text: 'non-scrolling clipping ancestor', rect: clip },
              detail: `overflow=${style.overflowX}/${style.overflowY}; clipped axes=${clippedX ? 'x' : ''}${clippedY ? 'y' : ''}; scrollTop=${parent.scrollTop}px` });
          }
          visible = intersect(visible, clip, clipX, clipY);
        }
        const documentScrolls = !fixed && document.documentElement.scrollHeight > innerHeight + tolerance && getComputedStyle(document.documentElement).overflowY !== 'hidden';
        if (rect.left < -tolerance || rect.right > innerWidth + tolerance || (!verticalScroll && !documentScrolls && (rect.top < -tolerance || rect.bottom > innerHeight + tolerance))) {
          add({ kind: 'offscreen', element: describe(element), text, rect, other: { element: 'viewport', text: '', rect: viewport }, detail: `viewport=${innerWidth}×${innerHeight}; documentScrollTop=${scrollY}px` });
        }
        visible = intersect(visible, viewport);
        if (visible.width > tolerance && visible.height > tolerance) texts.push({ element, text, rect: visible, node });
      }
    }
    texts.sort((a, b) => a.rect.top - b.rect.top);
    for (let i = 0; i < texts.length; i++) {
      const a = texts[i]!;
      for (let j = i + 1; j < texts.length && texts[j]!.rect.top < a.rect.bottom - tolerance; j++) {
        const b = texts[j]!;
        if (a.node === b.node) continue;
        const overlap = intersect(a.rect, b.rect);
        if (overlap.width <= tolerance || overlap.height <= tolerance) continue;
        add({ kind: 'overlap', element: describe(a.element), text: a.text, rect: a.rect,
          other: { element: describe(b.element), text: b.text, rect: b.rect }, detail: `intersection=${overlap.width.toFixed(2)}×${overlap.height.toFixed(2)}px; documentScrollTop=${scrollY}px` });
      }
    }
  }
  inspect();
  const scrollers = [...document.querySelectorAll<HTMLElement>('body *')].filter(e => scrolls(e, 'Y') && e.clientHeight > 0);
  const documentScroller = document.scrollingElement;
  if (documentScroller instanceof HTMLElement && documentScroller.scrollHeight > innerHeight + tolerance) scrollers.unshift(documentScroller);
  for (const scroller of scrollers) {
    const original = scroller.scrollTop;
    const max = scroller.scrollHeight - scroller.clientHeight;
    const increment = Math.max(1, scroller.clientHeight - 40);
    for (let position = increment; position < max + increment; position += increment) {
      scroller.scrollTop = Math.min(position, max);
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      inspect();
    }
    scroller.scrollTop = original;
  }
  return [...issues.values()];
}
