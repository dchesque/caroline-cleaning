import { recurrenceFieldsToSend, recurrenceInputError } from '../recurrence-form'

const loaded = { horario: '13:00', valor: '150' }

describe('recurrenceFieldsToSend', () => {
  it('sends neither time nor value when the admin changed none', () => {
    expect(recurrenceFieldsToSend(true, loaded, { horario: '13:00', valor: '150.00' })).toEqual({})
  })
  it('sends only the value when only the value changed', () => {
    expect(recurrenceFieldsToSend(true, loaded, { horario: '13:00', valor: '175' })).toEqual({ valor: 175 })
  })
  it('sends only the time when only the time changed', () => {
    expect(recurrenceFieldsToSend(true, loaded, { horario: '14:30', valor: '150' })).toEqual({ horario: '14:30:00' })
  })
  it('sends both when there is no stored recurrence', () => {
    expect(recurrenceFieldsToSend(true, null, { horario: '09:00', valor: '80.5' })).toEqual({ horario: '09:00:00', valor: 80.5 })
  })
  it('sends nothing when the recurrence is switched off', () => {
    expect(recurrenceFieldsToSend(false, null, { horario: '09:00', valor: '80' })).toEqual({})
  })
})

describe('recurrenceInputError', () => {
  it('accepts a valid time and a positive value', () => {
    expect(recurrenceInputError({ horario: '08:00', valor: '0.01' })).toBeNull()
  })
  it('refuses an empty or malformed time', () => {
    expect(recurrenceInputError({ horario: '', valor: '100' })).toBe('time')
    expect(recurrenceInputError({ horario: '25:00', valor: '100' })).toBe('time')
    expect(recurrenceInputError({ horario: '9:00', valor: '100' })).toBe('time')
  })
  it('refuses an empty or zero value', () => {
    expect(recurrenceInputError({ horario: '08:00', valor: '' })).toBe('value')
    expect(recurrenceInputError({ horario: '08:00', valor: '0' })).toBe('value')
    expect(recurrenceInputError({ horario: '08:00', valor: '0.00' })).toBe('value')
  })
})
