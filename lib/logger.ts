// lib/logger.ts
type LogLevel = 'debug' | 'info' | 'warn' | 'error'

interface LogEntry {
    level: LogLevel
    message: string
    timestamp: string
    context?: Record<string, unknown>
}

const SENSITIVE_KEY = /phone|telefone|email|address|endereco|nome|^name$|message|content/i
const MAX_DEPTH = 8

// Returns a copy with values of personal keys replaced; never mutates the input.
export function redact(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
    if (value === null || typeof value !== 'object') return value
    if (value instanceof Error || value instanceof Date) return value
    if (depth >= MAX_DEPTH) return '[max-depth]'
    if (seen.has(value)) return '[circular]'
    seen.add(value)
    if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1, seen))
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
        out[k] = SENSITIVE_KEY.test(k) ? '[redacted]' : redact(v, depth + 1, seen)
    }
    return out
}

class Logger {
    private isDev = process.env.NODE_ENV === 'development'

    private log(level: LogLevel, message: string, rawContext?: Record<string, unknown>) {
        const context = rawContext && (redact(rawContext) as Record<string, unknown>)
        const entry: LogEntry = {
            level,
            message,
            timestamp: new Date().toISOString(),
            context,
        }

        if (this.isDev) {
            // Console colorido em dev
            const colors = {
                debug: '\x1b[36m',
                info: '\x1b[32m',
                warn: '\x1b[33m',
                error: '\x1b[31m',
            }
            console.log(
                `${colors[level]}[${level.toUpperCase()}]\x1b[0m ${message}`,
                context || ''
            )
        } else {
            // JSON em produção (para agregadores de log)
            try {
                console.log(JSON.stringify(entry))
            } catch {
                console.error(message, '[context serialization failed]')
            }
        }
    }

    debug(message: string, context?: Record<string, unknown>) {
        if (this.isDev) this.log('debug', message, context)
    }

    info(message: string, context?: Record<string, unknown>) {
        this.log('info', message, context)
    }

    warn(message: string, context?: Record<string, unknown>) {
        this.log('warn', message, context)
    }

    error(message: string, context?: Record<string, unknown>) {
        this.log('error', message, context)
    }
}

export const logger = new Logger()
