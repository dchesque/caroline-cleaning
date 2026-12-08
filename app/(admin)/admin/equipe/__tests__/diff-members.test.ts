import { diffMembers } from '../diff-members'

describe('diffMembers', () => {
    it('adds only new ids and removes only dropped ids', () => {
        expect(diffMembers(['a', 'b'], ['b', 'c'])).toEqual({ toAdd: ['c'], toRemove: ['a'] })
    })
    it('does nothing when the lists match, in any order', () => {
        expect(diffMembers(['a', 'b'], ['b', 'a'])).toEqual({ toAdd: [], toRemove: [] })
    })
    it('never repeats an id', () => {
        expect(diffMembers(['a', 'a'], ['b', 'b', 'a'])).toEqual({ toAdd: ['b'], toRemove: [] })
    })
    it('does nothing for two empty lists', () => {
        expect(diffMembers([], [])).toEqual({ toAdd: [], toRemove: [] })
    })
    it('handles empty sides', () => {
        expect(diffMembers([], ['a'])).toEqual({ toAdd: ['a'], toRemove: [] })
        expect(diffMembers(['a'], [])).toEqual({ toAdd: [], toRemove: ['a'] })
    })
})
