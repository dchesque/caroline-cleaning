const mockEq = jest.fn()
jest.mock('@/lib/supabase/client', () => ({
    createClient: () => ({ from: () => ({ select: () => ({ eq: mockEq }) }) }),
}))

import { parseValue, mapDbToSettings, getBusinessSettingsByGrupo, cancellationPolicy, DEFAULT_SETTINGS } from '@/lib/business-config'

describe('cancellationPolicy', () => {
    it('returns the answer of the FAQ item about cancellation', () => {
        expect(cancellationPolicy([{ question: 'Pets?', answer: 'Yes' }, { question: 'Can I CANCEL?', answer: ' Any time. ' }])).toBe('Any time.')
        expect(cancellationPolicy(DEFAULT_SETTINGS.faq_items)).toMatch(/cancel/)
    })
    it('is empty when the FAQ has no such item or is malformed', () => {
        expect(cancellationPolicy([{ question: 'Pets?', answer: 'Yes' }])).toBe('')
        expect(cancellationPolicy('[broken')).toBe('')
        expect(cancellationPolicy([null, { question: 'cancel' }])).toBe('')
    })
    it('skips a matching item with an empty answer', () => {
        expect(cancellationPolicy([{ question: 'Cancel?', answer: '  ' }, { question: 'Cancellation fee?', answer: 'None.' }])).toBe('None.')
    })
})

describe('parseValue', () => {
    it('keeps strings as strings when the default is a string', () => {
        expect(parseValue('+18037921351', '')).toBe('+18037921351')
        expect(parseValue('5.0', '4.9')).toBe('5.0')
        expect(parseValue('true', '')).toBe('true')
    })
    it('converts only to the type of the default', () => {
        expect(parseValue('30', 15)).toBe(30)
        expect(parseValue('true', false)).toBe(true)
        expect(parseValue('false', true)).toBe(false)
        expect(parseValue('abc', 15)).toBe('abc')
    })
    it('strips outer quotes from strings only', () => {
        expect(parseValue('"quoted"', '')).toBe('quoted')
        expect(parseValue(42, 0)).toBe(42)
    })
    it('parses JSON text for array/object defaults, never throws', () => {
        expect(parseValue('["a","b"]', [])).toEqual(['a', 'b'])
        expect(parseValue('{"a":1}', {})).toEqual({ a: 1 })
        expect(parseValue('[broken', [])).toBe('[broken')
        expect(parseValue(['a'], [])).toEqual(['a'])
    })
    it('returns the value as it came when there is no default', () => {
        expect(parseValue('12', undefined)).toBe('12')
        expect(parseValue('"x"', undefined)).toBe('x')
    })
})

describe('mapDbToSettings', () => {
    it('keeps a numeric-looking phone as a string', () => {
        expect(mapDbToSettings([{ chave: 'empresa_telefone', valor: '8037921351' }]).business_phone).toBe('8037921351')
    })
    it('ignores the orphan row stored under an aliased app-key name, whatever the row order', () => {
        const real = { chave: 'buffer_deslocamento', valor: '45' }
        const orphan = { chave: 'booking_buffer_minutes', valor: '30' }
        expect(mapDbToSettings([real, orphan]).booking_buffer_minutes).toBe(45)
        expect(mapDbToSettings([orphan, real]).booking_buffer_minutes).toBe(45)
    })
})

describe('getBusinessSettingsByGrupo', () => {
    it('throws when Supabase returns an error', async () => {
        mockEq.mockResolvedValueOnce({ data: null, error: { message: 'network' } })
        await expect(getBusinessSettingsByGrupo('empresa')).rejects.toBeDefined()
    })
    it('returns {} for a group with no rows', async () => {
        mockEq.mockResolvedValueOnce({ data: [], error: null })
        await expect(getBusinessSettingsByGrupo('empresa')).resolves.toEqual({})
    })
    it('parses rows with the default type', async () => {
        mockEq.mockResolvedValueOnce({ data: [{ chave: 'horario_inicio', valor: '"09:00"' }, { chave: 'buffer_deslocamento', valor: '20' }, { chave: 'booking_buffer_minutes', valor: '30' }], error: null })
        const r = await getBusinessSettingsByGrupo('sistema')
        expect(r.operating_start).toBe('09:00')
        expect(r.booking_buffer_minutes).toBe(20)
    })
})
