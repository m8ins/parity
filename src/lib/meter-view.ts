const views = ['overview', 'manage', 'rates', 'readings', 'months'] as const;
/** "manage" is a page of its own; "rates", "readings" and "months" are dialogs on the overview. */
export type MeterView = typeof views[number];
/** Reads ?view= of the meter page; anything unknown opens the overview. */
export const meterView = (value: string | null | undefined): MeterView => views.find(view => view === value) ?? 'overview';

/** An open dialog answers whether it may close. If not, it shows the reason itself. */
export type LeaveGuard = () => boolean;

/** Query of a meter page, with its "?". The overview is the default and stays out of it. */
export function meterQuery(view: MeterView, period?: string) {
  const query = new URLSearchParams({ ...(period && { period }), ...(view !== 'overview' && { view }) }).toString();
  return query && `?${query}`;
}
export const meterAddress = (meterId: string, view: MeterView, period?: string) => `/meter/${meterId}${meterQuery(view, period)}`;
