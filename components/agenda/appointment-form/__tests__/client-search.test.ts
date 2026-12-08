import { phoneSearchTerm } from '@/lib/formatters'
import { cleanSearchTerm } from '../client-search'

// what the form sends to .or(): the name part and the phone part
const filter = (typed: string) => {
    const term = cleanSearchTerm(typed)
    return `nome.ilike.%${term}%,telefone.ilike.%${phoneSearchTerm(term)}%`
}

describe('cleanSearchTerm', () => {
    it('a comma or a parenthesis never reaches the .or() filter, where they are syntax', () => {
        expect(filter('Silva, Maria')).toBe('nome.ilike.%Silva Maria%,telefone.ilike.%Silva Maria%')
        expect(filter('Maria (mother)')).toBe('nome.ilike.%Maria mother%,telefone.ilike.%Maria mother%')
        expect(cleanSearchTerm(`a"b${String.fromCharCode(92)}c`)).toBe('a b c') // 92 = backslash
    })

    it('a phone pasted as the screen shows it is still searched by its digits', () => {
        expect(filter('(551) 389-7394')).toBe('nome.ilike.%551 389-7394%,telefone.ilike.%5513897394%')
        expect(filter('+1 (551) 389-7394')).toMatch(/telefone\.ilike\.%5513897394%$/)
    })

    it('a plain name is unchanged; only punctuation leaves nothing to search', () => {
        expect(cleanSearchTerm('Maria Silva')).toBe('Maria Silva')
        expect(cleanSearchTerm(' (,) ')).toBe('')
    })
})
