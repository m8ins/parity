import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';

const onOpenChange = vi.fn();
let phone = true;
beforeEach(() => {
  phone = true; onOpenChange.mockReset();
  vi.stubGlobal('matchMedia', () => ({ get matches() { return phone; } }));
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const show = (showCloseButton = true) => {
  render(<Dialog open onOpenChange={onOpenChange}><DialogContent showCloseButton={showCloseButton}>
    <DialogTitle>Aufgabe</DialogTitle><DialogDescription>Beschreibung</DialogDescription>
    <div data-testid="list">Liste</div><input aria-label="Preis" />
  </DialogContent></Dialog>);
  return screen.getByRole('dialog');
};
/** Moves in two steps. `rest`: the finger stays before it lifts, so it is no flick. */
const drag = async (target: Element, y: number, { x = 0, rest = true } = {}) => {
  fireEvent.touchStart(target, { touches: [{ clientX: 0, clientY: 0 }] });
  for (const part of [0.5, 1]) fireEvent.touchMove(target, { touches: [{ clientX: x * part, clientY: y * part }] });
  if (rest) await new Promise(resolve => setTimeout(resolve, 100));
  fireEvent.touchEnd(target, { touches: [] });
  await act(() => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
};

describe('Sheet wegwischen', () => {
  it('closes after a long drag, and settles when the dialog refuses', async () => {
    const sheet = show();
    await drag(screen.getByText('Aufgabe'), 200);
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    // The test keeps `open`, like a dialog that asks first.
    expect(sheet.style.transform).toBe('');
  });
  it('closes after a short flick', async () => {
    show(); await drag(screen.getByText('Aufgabe'), 60, { rest: false });
    expect(onOpenChange).toHaveBeenCalledOnce();
  });
  it.each([['short', 60, 0], ['sideways', 100, 200], ['upwards', -200, 0]])('stays open for a %s drag', async (_, y, x) => {
    const sheet = show(); await drag(screen.getByText('Aufgabe'), y, { x });
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(sheet.style.transform).toBe('');
  });
  it('leaves the gesture to a scrolled list and to the cursor of the focused field', async () => {
    show();
    screen.getByTestId('list').scrollTop = 20;
    await drag(screen.getByTestId('list'), 300);
    screen.getByLabelText('Preis').focus();
    await drag(screen.getByLabelText('Preis'), 300);
    expect(onOpenChange).not.toHaveBeenCalled();
  });
  it('does nothing while the close button is missing', async () => {
    show(false); await drag(screen.getByText('Aufgabe'), 300);
    expect(onOpenChange).not.toHaveBeenCalled();
  });
  it('does nothing on wide screens', async () => {
    phone = false; show(); await drag(screen.getByText('Aufgabe'), 300);
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
