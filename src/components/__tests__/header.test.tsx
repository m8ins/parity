import { expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { Header } from '../header';

const path = vi.hoisted(() => ({ current: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => path.current }));
const client = vi.hoisted(() => ({ auth: {
  getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
} }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => client }));

it.each([['/', true], ['/meter/m1', true], ['/ablesen', false], ['/zaehler-hinzufuegen', false], ['/meter/m1/abrechnung', false]])('top bar on %s: %s', async (pathname, shown) => {
  path.current = pathname;
  await act(async () => { render(<Header />); });
  expect(screen.queryByRole('link', { name: 'Parity, zur Übersicht' }) !== null).toBe(shown);
});
