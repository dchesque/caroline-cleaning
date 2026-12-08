// components/analytics/conversion-funnel.tsx
'use client'

import { conversionRate } from '@/lib/analytics'

export interface FunnelStep {
    label: string
    value: number
    percentage: number
    color: string
}

/**
 * The funnel of both analytics screens: the leads created in the period and, of those, the converted ones
 * (`countLeadsAndConversions`). One base for every step, so no bar passes 100% and the screens agree.
 */
export function leadFunnel(
    lead: { leads: number; converted: number },
    labels: { leads: string; converted: string },
): FunnelStep[] {
    return [
        { label: labels.leads, value: lead.leads, percentage: lead.leads ? 100 : 0, color: '#BE9982' },
        { label: labels.converted, value: lead.converted, percentage: conversionRate(lead.leads, lead.converted), color: '#22c55e' },
    ]
}

interface ConversionFunnelProps {
    steps: FunnelStep[]
}

export function ConversionFunnel({ steps }: ConversionFunnelProps) {
    const maxValue = steps[0]?.value || 1

    return (
        <div className="space-y-4">
            {steps.map((step, index) => {
                const width = (step.value / maxValue) * 100
                return (
                    <div key={step.label} className="space-y-1">
                        <div className="flex justify-between text-sm">
                            <span className="font-medium">{step.label}</span>
                            <span className="text-muted-foreground">
                                {step.value.toLocaleString()} ({step.percentage.toFixed(1)}%)
                            </span>
                        </div>
                        <div className="h-10 bg-pampas rounded-lg overflow-hidden relative">
                            <div
                                className="h-full rounded-lg transition-all duration-500"
                                style={{
                                    width: `${Math.max(width, 2)}%`,
                                    backgroundColor: step.color
                                }}
                            />
                            {index > 0 && steps[index - 1].value > 0 && (
                                <div className="absolute right-2 top-1/2 -translate-y-1/2 text-caption text-background/80 font-medium">
                                    {((step.value / steps[index - 1].value) * 100).toFixed(1)}% ↓
                                </div>
                            )}
                        </div>
                    </div>
                )
            })}
        </div>
    )
}
