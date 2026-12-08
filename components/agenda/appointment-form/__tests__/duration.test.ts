import { totalDuration, deriveOpenState } from '../duration'

describe('totalDuration', () => {
    it('no add-ons keeps the base', () => {
        expect(totalDuration(120, [])).toBe(120)
    })

    it('adds minutes times quantity', () => {
        expect(totalDuration(120, [{ minutos_adicionais: 30, quantidade: 2 }])).toBe(180)
    })
})

// open an untouched visit and "save": the total written is totalDuration(base, snapshotted add-ons)
function roundTrip(stored: number, saved: { codigo: string; quantidade: number }[], catalog: Record<string, number | undefined>) {
    const { base, addons } = deriveOpenState(stored, saved, catalog)
    return { base, total: totalDuration(base, addons) }
}

describe('untouched open -> save keeps the stored duration', () => {
    const saved = [{ codigo: 'oven', quantidade: 2 }]

    it.each([
        ['no add-ons', 150, [], {}, 150, 150],
        ['add-ons active', 180, saved, { oven: 30 }, 120, 180],
        ['add-on deactivated since (lookup ignores ativo, still has minutes)', 180, saved, { oven: 30 }, 120, 180],
        ['add-on code gone from the catalogue', 180, saved, {}, 180, 180],
        ['catalogue minutes changed 30 -> 45', 180, saved, { oven: 45 }, 90, 180],
        ['fallback: saved 60, add-ons worth 60', 60, saved, { oven: 30 }, 60, 60],
    ])('%s', (_name, stored, savedAddons, catalog, base, total) => {
        expect(roundTrip(stored, savedAddons, catalog)).toEqual({ base, total })
    })

    it('stable over three open+save rounds', () => {
        let stored = 180
        for (let i = 0; i < 3; i++) stored = roundTrip(stored, saved, { oven: 30 }).total
        expect(stored).toBe(180)
    })
})

describe('editing add-ons after open', () => {
    const saved = [{ codigo: 'oven', quantidade: 2 }]

    it('removing a saved add-on reduces the total by its snapshot minutes', () => {
        const { base, addons } = deriveOpenState(180, saved, { oven: 30 })
        expect(totalDuration(base, [])).toBe(180 - addons[0].minutos_adicionais * 2)
    })

    it('adding a new add-on adds its catalogue minutes', () => {
        const { base, addons } = deriveOpenState(180, saved, { oven: 30 })
        expect(totalDuration(base, [...addons, { minutos_adicionais: 20, quantidade: 1 }])).toBe(200)
    })

    it('fallback add-ons count 0, so removing them changes nothing', () => {
        const { base, addons } = deriveOpenState(60, saved, { oven: 30 })
        expect(addons[0].minutos_adicionais).toBe(0)
        expect(totalDuration(base, [])).toBe(60)
    })
})
