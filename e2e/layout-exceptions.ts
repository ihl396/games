import type { LayoutIssue, Surface } from './layout-types';

// Frozen baseline from the review in the slice brief. New defects fail; remove
// this entry when fixed. A state exemption never suppresses unrelated issues.
export const knownLayoutExceptions = [{
  surface: 'display' as const,
  state: 'cart / ten teams / closed',
  reason: 'Reviewed base defect: ten closed cart podiums squeeze “✓ Locked in” into the team-name/value area.',
  matches: (issue: LayoutIssue) => issue.kind === 'overlap'
    && [issue.text, issue.other?.text].includes('✓ Locked in')
    && [issue.element, issue.other?.element ?? ''].every(element => element.includes('.tv-bid-podium')),
}];

export function exceptionFor(surface: Surface, state: string, issue: LayoutIssue) {
  return knownLayoutExceptions.find(exception => exception.surface === surface && exception.state === state && exception.matches(issue));
}
