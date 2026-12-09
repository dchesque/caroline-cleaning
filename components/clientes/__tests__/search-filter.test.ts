import { clientSearchFilter } from '../search-filter'

describe('clientSearchFilter', () => {
  it('keeps a plain name as typed', () => {
    expect(clientSearchFilter('Maria')).toBe('nome.ilike.%Maria%,telefone.ilike.%Maria%')
    expect(clientSearchFilter('Maria Silva')).toBe('nome.ilike.%Maria Silva%,telefone.ilike.%Maria Silva%')
  })

  it('a parenthesis, a quote or a backslash never reaches the .or() filter, where they are syntax', () => {
    expect(clientSearchFilter('Maria (mother)')).toBe('nome.ilike.%Maria mother%,telefone.ilike.%Maria mother%')
    expect(clientSearchFilter(`a"b${String.fromCharCode(92)}c`)).toBe('nome.ilike.%a b c%,telefone.ilike.%a b c%') // 92 = backslash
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
    expect(clientSearchFilter('+1 (551) 389-7394')).toMatch(/telefone\.ilike\.%5513897394%$/)
  })

  it('returns null when only separators were typed', () => {
    expect(clientSearchFilter(' ,() ')).toBeNull()
    expect(clientSearchFilter('')).toBeNull()
  })
})
