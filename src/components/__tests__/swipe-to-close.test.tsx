import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';

const onOpenChange = vi.fn();
beforeEach(() => {
  onOpenChange.mockReset();
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const show = ({ showCloseButton = true, sheet = '1' } = {}) => {
  render(<Dialog open onOpenChange={onOpenChange}><DialogContent showCloseButton={showCloseButton} style={{ '--dialog-sheet': sheet } as React.CSSProperties}>
    <DialogTitle>Aufgabe</DialogTitle><DialogDescription>Beschreibung</DialogDescription>
    <div data-testid="list">Liste</div><input aria-label="Preis" />
  </DialogContent></Dialog>);
  return screen.getByRole('dialog');
};
/** Radix' scroll lock reads changedTouches. */
const at = (clientX: number, clientY: number) => ({ touches: [{ clientX, clientY }], changedTouches: [{ clientX, clientY }] });
const lifted = { touches: [], changedTouches: [{ clientX: 0, clientY: 0 }] };
/** Moves in two steps. `rest`: the finger stays before it lifts, so it is no flick. */
const drag = async (target: Element, y: number, { x = 0, rest = true } = {}) => {
  fireEvent.touchStart(target, at(0, 0));
  for (const part of [0.5, 1]) fireEvent.touchMove(target, at(x * part, y * part));
  if (rest) await new Promise(resolve => setTimeout(resolve, 100));
  fireEvent.touchEnd(target, lifted);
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
  it('stays open when the sheet is pushed back up before letting go', async () => {
    const sheet = show(), title = screen.getByText('Aufgabe');
    fireEvent.touchStart(title, at(0, 0));
    for (const y of [150, 300, 180]) {
      fireEvent.touchMove(title, at(0, y));
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    fireEvent.touchEnd(title, lifted);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(sheet.style.transform).toBe('');
  });
  it('still closes when the finger rolls up a little as it lifts', () => {
    show(); const title = screen.getByText('Aufgabe');
    fireEvent.touchStart(title, at(0, 0));
    for (const y of [150, 300, 297]) fireEvent.touchMove(title, at(0, y));
    fireEvent.touchEnd(title, lifted);
    expect(onOpenChange).toHaveBeenCalledOnce();
  });
  it('keeps a wobbly tap a tap', () => {
    const sheet = show(), title = screen.getByText('Aufgabe');
    fireEvent.touchStart(title, at(0, 0));
    fireEvent.touchMove(title, at(0, 3));
    expect(sheet.style.transform).toBe('');
  });
  it('finishes the gesture although the touched element was replaced', async () => {
    const sheet = show(), list = screen.getByTestId('list'), text = list.appendChild(document.createElement('p'));
    fireEvent.touchStart(text, at(0, 0));
    fireEvent.touchMove(text, at(0, 50));
    expect(sheet.style.transform).toBe('translateY(50px)');
    text.remove();
    await new Promise(resolve => setTimeout(resolve, 100));
    fireEvent.touchEnd(text, lifted);
    expect(sheet.style.transform).toBe('');
  });
  it('leaves one finger to a zoomed view', async () => {
    vi.stubGlobal('visualViewport', Object.assign(new EventTarget(), { height: 500, offsetTop: 0, scale: 2 }));
    show(); await drag(screen.getByText('Aufgabe'), 300);
    expect(onOpenChange).not.toHaveBeenCalled();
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
    show({ showCloseButton: false }); await drag(screen.getByText('Aufgabe'), 300);
    expect(onOpenChange).not.toHaveBeenCalled();
  });
  it('does nothing where the dialog is not a sheet', async () => {
    show({ sheet: '' }); await drag(screen.getByText('Aufgabe'), 300);
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
