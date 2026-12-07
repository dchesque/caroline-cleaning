import { TrackingEventSchema, parseJson } from '../schemas'

describe('TrackingEventSchema', () => {
    it('rejeita evento fora da lista', () => {
        expect(TrackingEventSchema.safeParse({ event_name: 'Purchase', event_id: 'x' }).success).toBe(false)
    })

    it('aceita evento da lista', () => {
        expect(TrackingEventSchema.safeParse({ event_name: 'Lead', event_id: 'x' }).success).toBe(true)
    })

    it('rejeita event_id com 101 caracteres', () => {
        expect(
            TrackingEventSchema.safeParse({ event_name: 'Lead', event_id: 'x'.repeat(101) }).success,
        ).toBe(false)
    })

    it('aceita o payload completo enviado pelo cliente e ignora chaves desconhecidas', () => {
        const r = TrackingEventSchema.safeParse({
            event_name: 'Schedule',
            event_id: 'schedule_1',
            event_time: 1700000000,
            event_source_url: 'https://example.com/',
            action_source: 'website',
            user_data: { phone: '123' },
            custom_data: { value: 10, currency: 'USD' },
            extra: 'x',
        })
        expect(r.success).toBe(true)
        expect(r.success && 'extra' in r.data).toBe(false)
    })

    it('parseJson recusa corpo acima do limite com 413', async () => {
        const body = JSON.stringify({ event_name: 'Lead', event_id: 'x', custom_data: { a: 'y'.repeat(11_000) } })
        const req = new Request('http://localhost/api/tracking/event', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body,
        })
        const r = await parseJson(req, TrackingEventSchema, 10_000)
        expect(r).toMatchObject({ ok: false, status: 413 })
    })
})
