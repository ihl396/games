import type { LayoutIssue, Surface } from './layout-types';

export interface Scene {
  id: string; title: string; surface: Surface; state: string; width: number; height: number;
  /** The main task must be visible without scrolling. */
  focus: string;
}

interface Finding {
  category: 'Layout' | 'Readability' | 'Controls' | 'Focus' | 'Copy';
  points: number;
  detail: string;
}

/** Run in the page, at the same scroll position and viewport as the screenshot. */
export function measureScene({ surface, focus }: Scene) {
  const small = new Set<string>();
  const cramped = new Set<string>();
  const unnamed: string[] = [];
  const fontFloor = surface === 'display' ? 18 : 14;
  const title = (el: HTMLElement) => el.getAttribute('aria-label') || el.innerText.trim() ||
    (el as HTMLInputElement).labels?.[0]?.innerText.trim() || el.title;
  const visible = (el: HTMLElement) => {
    const style = getComputedStyle(el);
    return el.getClientRects().length && style.visibility === 'visible' && style.clipPath === 'none' && style.opacity !== '0';
  };
  const firstScreen = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    return visible(el) && rect.top >= 0 && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
  };
  const target = document.querySelector<HTMLElement>(focus);
  const taskInView = !!target && !!firstScreen(target);
  for (const el of document.querySelectorAll<HTMLElement>('button, a[href], summary, input, select, textarea')) {
    if (!visible(el) || el.matches('input[type=hidden]')) continue;
    const rect = el.getBoundingClientRect();
    const name = title(el);
    if (!name) unnamed.push(el.tagName.toLowerCase());
    if (Math.min(rect.width, rect.height) < 43.5) cramped.add(name || el.tagName);
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!el || !node.textContent?.trim() || el.closest('svg, option, script, style, .show-sr') || !firstScreen(el)) continue;
    if (parseFloat(getComputedStyle(el).fontSize) < fontFloor) small.add(node.textContent.trim().slice(0, 35));
  }
  const words = document.body.innerText.trim().split(/\s+/).filter(Boolean).length;
  return { words, taskInView, small: [...small], fontFloor, cramped: [...cramped], unnamed };
}

/** Fixed, local rubric. A screen can lose at most 40/20/15/15/10 in each category. */
export function judge(scene: Scene, metrics: ReturnType<typeof measureScene>, issues: LayoutIssue[]) {
  const findings: Finding[] = [];
  const { words, taskInView, small, fontFloor, cramped, unnamed } = metrics;
  if (issues.length) findings.push({ category: 'Layout', points: Math.min(40, 15 * issues.length),
    detail: issues.slice(0, 3).map(i => i.kind + ' · ' + (i.text || i.detail)).join(' / ') });
  if (small.length) findings.push({ category: 'Readability', points: Math.min(20, small.length * 2),
    detail: `${small.length} text samples below ${fontFloor}px including “${small[0]}”.` });
  if (unnamed.length) findings.push({ category: 'Controls', points: 10,
    detail: `Add accessible names to ${unnamed.length} controls, starting with ${unnamed[0]}.` });
  if (cramped.length) findings.push({ category: 'Controls', points: Math.min(5, cramped.length),
    detail: `${cramped.length} targets below 44px including “${cramped[0]}”.` });
  if (!taskInView) findings.push({ category: 'Focus', points: 15,
    detail: `Bring the main action or information into the first viewport (${scene.focus}).` });
  const budget = { host: 120, player: 65, display: 85, join: 28 }[scene.surface];
  if (words > budget) findings.push({ category: 'Copy', points: Math.min(10, Math.ceil((words - budget) / 5)),
    detail: `${words} words across the page. Aim for ${budget} or fewer where the rules allow.` });
  return { ...scene, words, score: 100 - findings.reduce((sum, item) => sum + item.points, 0), findings };
}

export function rank(screens: ReturnType<typeof judge>[]) {
  const ordered = [...screens].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id, 'en'));
  let place = 0;
  return ordered.map((screen, index) => {
    if (ordered[index - 1]?.score !== screen.score) place = index + 1;
    return { ...screen, rank: place };
  });
}
