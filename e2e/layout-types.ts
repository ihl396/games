export type Surface = 'display' | 'host' | 'player' | 'join';
export interface Box { left: number; top: number; right: number; bottom: number; width: number; height: number }
export interface LayoutIssue {
  kind: 'offscreen' | 'clipped' | 'overlap' | 'horizontal-overflow';
  element: string;
  text: string;
  rect: Box;
  other?: { element: string; text: string; rect: Box };
  detail: string;
}
declare global {
  interface Window {
    catalogueHarness: { names(surface: Surface): string[]; render(surface: Surface, name: string): Promise<void> };
  }
}
