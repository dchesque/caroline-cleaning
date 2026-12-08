type AddonMinutes = { minutos_adicionais?: number | null; quantidade?: number }

export function addonsMinutes(addons: AddonMinutes[]): number {
    return addons.reduce((acc, a) => acc + (a.minutos_adicionais || 0) * (a.quantidade ?? 1), 0)
}

/** Total saved/shown duration: always the BASE plus add-ons, never a saved total plus add-ons. */
export function totalDuration(baseMinutes: number, addons: AddonMinutes[]): number {
    return baseMinutes + addonsMinutes(addons)
}

/**
 * Opening a saved visit. `catalogMinutes` is ONE lookup (by code, no `ativo` filter) used for both sides:
 * each saved add-on gets its per-unit minutes frozen for this edit session, and the base is the saved
 * total minus those minutes. If that is not positive (or a code is missing), the saved total is the base
 * and the saved add-ons weigh 0 (their time is already inside the total), so an untouched save is a no-op.
 */
export function deriveOpenState<T extends { codigo: string; quantidade: number }>(
    savedTotal: number,
    saved: T[],
    catalogMinutes: Record<string, number | null | undefined>
): { base: number; addons: (T & { minutos_adicionais: number })[] } {
    const addons = saved.map(a => ({ ...a, minutos_adicionais: catalogMinutes[a.codigo] || 0 }))
    const base = savedTotal - addonsMinutes(addons)
    if (base > 0) return { base, addons }
    return { base: savedTotal, addons: addons.map(a => ({ ...a, minutos_adicionais: 0 })) }
}
