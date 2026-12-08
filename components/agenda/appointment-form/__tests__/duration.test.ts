import { totalDuration, baseFromSavedTotal } from '../duration'

describe('totalDuration', () => {
    it('no add-ons keeps the base', () => {
        expect(totalDuration(120, [])).toBe(120)
    })

    it('adds minutes times quantity', () => {
        expect(totalDuration(120, [{ minutos_adicionais: 30, quantidade: 2 }])).toBe(180)
    })

    it('is stable when applied twice over the same base', () => {
        const addons = [{ minutos_adicionais: 30, quantidade: 2 }]
        expect(totalDuration(120, addons)).toBe(totalDuration(120, addons))
    })
})

describe('baseFromSavedTotal', () => {
    const addons = [{ minutos_adicionais: 30, quantidade: 2 }]

    it('open + save round-trips the saved total', () => {
        let saved = 180
        for (let i = 0; i < 3; i++) saved = totalDuration(baseFromSavedTotal(saved, addons), addons)
        expect(saved).toBe(180)
    })

    it('no add-ons: base is the saved value', () => {
        expect(baseFromSavedTotal(150, [])).toBe(150)
    })

    it('falls back to the saved value when subtraction is not positive', () => {
        expect(baseFromSavedTotal(60, addons)).toBe(60)
    })
})
