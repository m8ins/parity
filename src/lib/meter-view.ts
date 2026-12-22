const views = ['overview', 'understand', 'manage', 'rates', 'readings'] as const;
export type MeterView = typeof views[number];
/** Reads ?view= of the meter page; anything unknown opens the overview. */
export const meterView = (value: string | null | undefined): MeterView => views.find(view => view === value) ?? 'overview';

/** Address of a meter page. The overview is the default and stays out of it. */
export function meterAddress(meterId: string, view: MeterView, period?: string) {
  const query = new URLSearchParams({ ...(period && { period }), ...(view !== 'overview' && { view }) }).toString();
  return `/meter/${meterId}${query && `?${query}`}`;
}
