/** An element's text as a screen reader gets it (skips aria-hidden parts). */
export function accessibleText(element: Element | null): string {
  const copy = element?.cloneNode(true) as Element | undefined;
  copy?.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
  return copy?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}
