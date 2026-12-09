const mockEq = jest.fn()
jest.mock('@/lib/supabase/client', () => ({
    createClient: () => ({ from: () => ({ select: () => ({ eq: mockEq }) }) }),
}))

import { parseValue, mapDbToSettings, getBusinessSettingsByGrupo, cancellationPolicy, resolvePublicPhone, DEFAULT_SETTINGS } from '@/lib/business-config'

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

describe('resolvePublicPhone', () => {
    const phone = (business_phone: string, business_phone_display: string) => resolvePublicPhone({ business_phone, business_phone_display })

    it('both set and different: the number the links use is the one shown', () => {
        expect(phone('(704) 555-1234', '(803) 792-1351')).toEqual({
            display: '(704) 555-1234',
            tel: 'tel:+17045551234',
            sms: 'sms:+17045551234',
            wa: 'https://wa.me/17045551234',
        })
    })
    it('only one set: that one shows and links', () => {
        expect(phone('7045551234', '').display).toBe('(704) 555-1234')
        const r = phone('', '803.792.1351')
        expect([r.display, r.tel, r.wa]).toEqual(['(803) 792-1351', 'tel:+18037921351', 'https://wa.me/18037921351'])
    })
    it('neither set (or nothing usable): no text and no link', () => {
        const none = { display: '', tel: null, sms: null, wa: null }
        expect(phone('', '')).toEqual(none)
        expect(phone('call us', '555')).toEqual(none)
        expect(DEFAULT_SETTINGS.business_phone_display).toBe('')
    })
    it('a masked value is not a number: the other field is used', () => {
        expect(phone('(704) ***-1234', '(803) 792-1351').tel).toBe('tel:+18037921351')
    })
    it('a country code gives the same text and link, and wa.me gets a single 1', () => {
        const r = phone('+1 (704) 555-1234', '')
        expect(r.display).toBe('(704) 555-1234')
        expect(r.tel).toBe('tel:+17045551234')
        expect(r.wa).toBe('https://wa.me/17045551234')
    })
})
