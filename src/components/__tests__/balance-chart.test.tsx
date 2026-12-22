import { expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { BalanceChart } from '../balance-chart';

it('names the last day of the billing year, not the day after', () => {
  const { container } = render(<BalanceChart covered={1000} series={[
    { date: '2026-06-22', cost: 0, measured: true }, { date: '2026-12-22', cost: 450, measured: true }, { date: '2027-06-22', cost: 900, measured: false }]} />);
  expect(screen.getByRole('img')).toHaveAccessibleName(/von 22\. Juni bis 21\. Juni:/);
  const plot = container.querySelector<HTMLElement>('.balance-chart-plot')!;
  plot.getBoundingClientRect = () => ({ left: 0, width: 100 }) as DOMRect;
  fireEvent(plot, new MouseEvent('pointermove', { bubbles: true, clientX: 100 }));
  expect(screen.getByText('21. Juni')).toBeInTheDocument();
});
