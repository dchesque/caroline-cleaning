type AddonMinutes = { minutos_adicionais?: number | null; quantidade?: number }

export function addonsMinutes(addons: AddonMinutes[]): number {
    return addons.reduce((acc, a) => acc + (a.minutos_adicionais || 0) * (a.quantidade ?? 1), 0)
}

/** Total saved/shown duration: always the BASE plus add-ons, never a saved total plus add-ons. */
export function totalDuration(baseMinutes: number, addons: AddonMinutes[]): number {
    return baseMinutes + addonsMinutes(addons)
}

/** Base to show on open: saved total minus the saved add-ons; if that is not positive, keep the saved value as base. */
export function baseFromSavedTotal(savedTotal: number, addons: AddonMinutes[]): number {
    const base = savedTotal - addonsMinutes(addons)
    return base > 0 ? base : savedTotal
}
