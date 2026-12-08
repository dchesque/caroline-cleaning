import { checkRateLimit, getClientIp, isRateLimited, RATE_LIMITS, SMS_CODE_GLOBAL_KEY } from '../rate-limit'

const req = (headers: Record<string, string>) => new Request('http://localhost/', { headers })

describe('getClientIp', () => {
  const saved = {
    TRUST_PROXY: process.env.TRUST_PROXY,
    VERCEL: process.env.VERCEL,
    TRUST_CLOUDFLARE: process.env.TRUST_CLOUDFLARE,
  }

  beforeEach(() => {
    delete process.env.TRUST_PROXY
    delete process.env.VERCEL
    delete process.env.TRUST_CLOUDFLARE
  })

  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })

  it('com TRUST_PROXY=1 usa x-real-ip', () => {
    process.env.TRUST_PROXY = '1'
    expect(getClientIp(req({ 'x-real-ip': '203.0.113.7' }))).toBe('203.0.113.7')
  })

  it('com TRUST_PROXY=1 usa o ULTIMO item de x-forwarded-for (os anteriores sao forjaveis)', () => {
    process.env.TRUST_PROXY = '1'
    expect(getClientIp(req({ 'x-forwarded-for': '1.1.1.1, 203.0.113.7' }))).toBe('203.0.113.7')
  })

  it('com VERCEL=1 tambem confia no proxy', () => {
    process.env.VERCEL = '1'
    expect(getClientIp(req({ 'x-real-ip': '203.0.113.7' }))).toBe('203.0.113.7')
  })

  it('cf-connecting-ip tem prioridade com TRUST_CLOUDFLARE=1', () => {
    process.env.TRUST_CLOUDFLARE = '1'
    expect(getClientIp(req({ 'cf-connecting-ip': '198.51.100.2', 'x-real-ip': '10.0.0.1' }))).toBe('198.51.100.2')
  })

  it('cf-connecting-ip e ignorado sem TRUST_CLOUDFLARE (so TRUST_PROXY)', () => {
    process.env.TRUST_PROXY = '1'
    expect(getClientIp(req({ 'cf-connecting-ip': '6.6.6.6', 'x-forwarded-for': '203.0.113.7' }))).toBe('203.0.113.7')
  })

  it('cf-connecting-ip sozinho, sem nenhuma flag, e unknown', () => {
    expect(getClientIp(req({ 'cf-connecting-ip': '6.6.6.6' }))).toBe('unknown')
  })

  it('x-forwarded-for vence x-real-ip forjado', () => {
    process.env.TRUST_PROXY = '1'
    expect(getClientIp(req({ 'x-real-ip': '6.6.6.6', 'x-forwarded-for': '1.1.1.1, 203.0.113.7' }))).toBe('203.0.113.7')
  })

  it('virgula final em x-forwarded-for e ignorada', () => {
    process.env.TRUST_PROXY = '1'
    expect(getClientIp(req({ 'x-forwarded-for': '203.0.113.7, ' }))).toBe('203.0.113.7')
  })

  it('sem TRUST_PROXY ignora x-real-ip e x-forwarded-for', () => {
    expect(getClientIp(req({ 'x-real-ip': '203.0.113.7' }))).toBe('unknown')
    expect(getClientIp(req({ 'x-forwarded-for': '203.0.113.7' }))).toBe('unknown')
  })

  it('cabecalho vazio ou so com espacos conta como ausente', () => {
    process.env.TRUST_PROXY = '1'
    expect(getClientIp(req({ 'x-real-ip': '   ', 'x-forwarded-for': '1.1.1.1, 203.0.113.7' }))).toBe('203.0.113.7')
    expect(getClientIp(req({ 'x-real-ip': ' ' }))).toBe('unknown')
  })
})

describe('checkRateLimit', () => {
  it('dois IPs diferentes nao dividem o balde', () => {
    const config = { prefix: 'task9-test', limit: 1, windowMs: 1000 }
    expect(checkRateLimit('a', config)).toBe(true)
    expect(checkRateLimit('a', config)).toBe(false)
    expect(checkRateLimit('b', config)).toBe(true)
  })

  it('the cleanup run by a short-window limiter keeps a long-window count', () => {
    jest.useFakeTimers()
    try {
      const hour = { prefix: 'cleanup-long', limit: 1, windowMs: 60 * 60_000 }
      expect(checkRateLimit('a', hour)).toBe(true)
      jest.advanceTimersByTime(6 * 60_000) // past the cleanup interval, well inside the hour
      expect(checkRateLimit('b', { prefix: 'cleanup-short', limit: 1, windowMs: 1000 })).toBe(true) // runs the cleanup
      expect(checkRateLimit('a', hour)).toBe(false)
    } finally {
      jest.useRealTimers()
    }
  })
})

describe('RATE_LIMITS.smsCodeGlobal', () => {
  it('30 codes an hour for the whole process, under one key with no phone in it', () => {
    expect(RATE_LIMITS.smsCodeGlobal).toMatchObject({ limit: 30, windowMs: 60 * 60_000 })
    expect(RATE_LIMITS.smsCodeGlobal.prefix).not.toBe(RATE_LIMITS.smsCode.prefix)
    expect(SMS_CODE_GLOBAL_KEY).not.toMatch(/\d/)

    const now = jest.spyOn(Date, 'now')
    try {
      const t0 = 1_800_000_000_000
      now.mockReturnValue(t0)
      for (let i = 0; i < 30; i++) expect(checkRateLimit(SMS_CODE_GLOBAL_KEY, RATE_LIMITS.smsCodeGlobal)).toBe(true)
      expect(checkRateLimit(SMS_CODE_GLOBAL_KEY, RATE_LIMITS.smsCodeGlobal)).toBe(false)
      now.mockReturnValue(t0 + 59 * 60_000)
      expect(checkRateLimit(SMS_CODE_GLOBAL_KEY, RATE_LIMITS.smsCodeGlobal)).toBe(false)
      // The per-phone limit is another bucket
      expect(checkRateLimit('7045550199', RATE_LIMITS.smsCode)).toBe(true)
      now.mockReturnValue(t0 + 61 * 60_000)
      expect(checkRateLimit(SMS_CODE_GLOBAL_KEY, RATE_LIMITS.smsCodeGlobal)).toBe(true)
    } finally {
      now.mockRestore()
    }
  })
})

describe('isRateLimited', () => {
  it('says whether the next request would be refused, and counts nothing', () => {
    const config = { prefix: 'peek-test', limit: 2, windowMs: 60_000 }
    for (let i = 0; i < 10; i++) expect(isRateLimited('k', config)).toBe(false) // ten looks use nothing up
    expect(checkRateLimit('k', config)).toBe(true)
    expect(isRateLimited('k', config)).toBe(false)
    expect(checkRateLimit('k', config)).toBe(true)
    expect(isRateLimited('k', config)).toBe(true)
    expect(checkRateLimit('k', config)).toBe(false)
    expect(isRateLimited('other', config)).toBe(false)

    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000)
    try {
      expect(isRateLimited('k', config)).toBe(false) // the window is over
    } finally {
      now.mockRestore()
    }
  })
})
