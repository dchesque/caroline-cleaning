import { clientSearchFilter } from '../search-filter'

describe('clientSearchFilter', () => {
  it('keeps a plain name as typed', () => {
    expect(clientSearchFilter('Maria')).toBe('nome.ilike.%Maria%,telefone.ilike.%Maria%')
  })

  it('takes the comma out of "Silva, Maria": the filter still has exactly two parts', () => {
    const filter = clientSearchFilter('Silva, Maria')!
    expect(filter).toBe('nome.ilike.%Silva Maria%,telefone.ilike.%Silva Maria%')
    expect(filter.split(',')).toHaveLength(2)
  })

  it('searches a phone pasted the way the screen shows it by its digits, with no parenthesis left', () => {
    const filter = clientSearchFilter('(551) 389-7394')!
    expect(filter).toBe('nome.ilike.%551 389-7394%,telefone.ilike.%5513897394%')
    expect(filter).not.toMatch(/[()]/)
  })

  it('returns null when only separators were typed', () => {
    expect(clientSearchFilter(' ,() ')).toBeNull()
    expect(clientSearchFilter('')).toBeNull()
  })
})
