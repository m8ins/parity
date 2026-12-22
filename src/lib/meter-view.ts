const views = ['overview', 'understand', 'manage', 'rates', 'readings'] as const;
export type MeterView = typeof views[number];
/** Reads ?view= of the meter page; anything unknown opens the overview. */
export const meterView = (value: string | null | undefined): MeterView => views.find(view => view === value) ?? 'overview';
