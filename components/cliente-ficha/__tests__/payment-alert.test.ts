import { alertsPaymentReceived } from '../payment-alert'

describe('alertsPaymentReceived', () => {
  it('alerts when an income row goes from not-paid to paid', () => {
    expect(alertsPaymentReceived('pago', 1, 'receita')).toBe(true)
  })
  it('does not alert for a cost row that becomes paid', () => {
    expect(alertsPaymentReceived('pago', 1, 'custo')).toBe(false)
  })
  it('does not alert when the row was already paid (no row changed)', () => {
    expect(alertsPaymentReceived('pago', 0, 'receita')).toBe(false)
  })
  it('does not alert for another status or a row of unknown kind', () => {
    expect(alertsPaymentReceived('cancelado', 1, 'receita')).toBe(false)
    expect(alertsPaymentReceived('pago', 1, undefined)).toBe(false)
  })
})
