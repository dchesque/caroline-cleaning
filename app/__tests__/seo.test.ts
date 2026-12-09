process.env.NEXT_PUBLIC_APP_URL = 'https://example.test'

import robots from '../robots'
import sitemap from '../sitemap'

describe('seo', () => {
  it('robots blocks private paths and points to the sitemap', () => {
    const r = robots()
    const rules = Array.isArray(r.rules) ? r.rules[0] : r.rules
    expect(rules.disallow).toEqual(expect.arrayContaining(['/admin', '/api']))
    expect(r.sitemap).toBe('https://example.test/sitemap.xml')
  })

  it('sitemap lists the public pages', () => {
    expect(sitemap().map((e) => e.url)).toEqual([
      'https://example.test/',
      'https://example.test/privacy',
      'https://example.test/terms',
    ])
  })
})
