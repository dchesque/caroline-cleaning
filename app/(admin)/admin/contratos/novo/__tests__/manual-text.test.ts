import { baselineOnTextEdit, textIsBehindForm } from '../manual-text'

describe('manual contract text', () => {
  it('edit the text, change the price, type one more character: saving still asks', () => {
    let custom = false
    let baseline = ''
    const edit = (form: unknown) => {
      baseline = baselineOnTextEdit(custom, baseline, form)
      custom = true
    }

    edit({ valor_acordado: '200' }) // a clause is edited by hand
    const form = { valor_acordado: '180' } // the price changes; the text still says 200
    edit(form) // a typo is fixed in the text
    expect(textIsBehindForm(custom, baseline, form)).toBe(true)
  })

  it('edit the text and change nothing else: no question', () => {
    const form = { valor_acordado: '200' }
    const baseline = baselineOnTextEdit(false, '', form)
    expect(textIsBehindForm(true, baselineOnTextEdit(true, baseline, form), form)).toBe(false)
  })

  it('a text that is still the template never asks', () => {
    expect(textIsBehindForm(false, '', { valor_acordado: '200' })).toBe(false)
  })
})
