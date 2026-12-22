"use client"

import { useId, useMemo } from "react"
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from "recharts"
import { ChartDataPoint } from "@/lib/calculations"

export function ContractChart({ data, unit }: { data: ChartDataPoint[]; unit: string }) {
    const gradientId = useId().replaceAll(':', '')
    const monthTicks = useMemo(() => data.filter((point, index) => index === 0 || index === data.length - 1 ||
        point.date.slice(0, 7) !== data[index - 1].date.slice(0, 7)).map(point => point.date), [data])

    const actualColor = 'var(--sys-color-chart-actual)'

    const domainMax = Math.max(...data.flatMap(d => [d.projected ?? 0, d.actual ?? 0])) * 1.1 || 1 // Keep a readable axis for explicitly zero consumption

    return (
        <div className="understand-chart-scroll numeric" role="img" aria-label="Hochrechnung und aus Ablesungen abgeleiteter Verbrauch im Abrechnungszeitraum. Einzelne Werte stehen unter Monatswerte.">
            <div className="understand-chart-canvas">
            <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data} margin={{ top: 56, right: 32, left: 0, bottom: 32 }}>
                    <defs>
                        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor={actualColor} stopOpacity={0.3} />
                            <stop offset="95%" stopColor={actualColor} stopOpacity={0} />
                        </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--sys-color-border-weak)" />
                    <XAxis
                        dataKey="date"
                        ticks={monthTicks}
                        tickFormatter={(value) => new Date(value).toLocaleDateString('de-DE', { month: 'short', timeZone: 'UTC' })}
                        stroke="var(--sys-color-content-secondary)"
                        fontSize="var(--ref-step--1)"
                        tickLine={false}
                        axisLine={false}
                        interval="preserveStartEnd"
                        minTickGap={32}
                    />
                    <YAxis
                        width="auto"
                        label={{ value: unit, position: 'top', offset: 16, fill: 'var(--sys-color-content-secondary)', fontSize: 'var(--ref-step--1)' }}
                        stroke="var(--sys-color-content-secondary)"
                        fontSize="var(--ref-step--1)"
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(value) => Number(value).toLocaleString('de-DE', { notation: Math.abs(Number(value)) >= 1_000_000 ? 'compact' : 'standard', maximumFractionDigits: Math.abs(Number(value)) >= 1_000_000 ? 1 : 0 })}
                        domain={[0, domainMax]}
                    />
                    <Tooltip
                        labelFormatter={value => new Date(String(value)).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}
                        contentStyle={{ backgroundColor: 'var(--sys-color-background-surface-1)', borderColor: 'var(--sys-color-border-default)', borderRadius: 'var(--sys-radius-control)', color: 'var(--sys-color-content-primary)' }}
                        itemStyle={{ color: 'var(--sys-color-content-primary)' }}
                        formatter={(value, name) => {
                            const numValue = typeof value === 'number' ? value.toLocaleString('de-DE', { maximumFractionDigits: 2 }) : '—'
                            return [
                                `${numValue} ${unit}`,
                                name === 'projected' ? 'Hochrechnung' : 'Aus Ablesungen'
                            ]
                        }}
                    />
                    <Area
                        isAnimationActive={false}
                        type="linear"
                        dataKey="projected"
                        stroke="var(--sys-color-chart-projected)"
                        strokeDasharray="5 5"
                        fill="none"
                        strokeWidth={2}
                        name="projected"
                    />
                    <Area
                        isAnimationActive={false}
                        type="linear"
                        dataKey="actual"
                        stroke={actualColor}
                        fill={`url(#${gradientId})`}
                        strokeWidth={2}
                        name="actual"
                        connectNulls={false}
                    />
                </AreaChart>
            </ResponsiveContainer>
            </div>
        </div>
    )
}
