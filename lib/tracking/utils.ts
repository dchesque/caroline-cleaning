// lib/tracking/utils.ts

/**
 * Gera um event_id único para deduplicação.
 * Funciona tanto no Node.js quanto no browser.
 */
export function generateEventId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `evt_${crypto.randomUUID()}`;
    }
    // Fallback seguro para ambientes sem crypto API
    return `evt_${Date.now()}_${Math.random().toString(36).slice(2, 15)}`;
}

/**
 * Normaliza telefone para formato E.164
 */
export function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');

  // Already has US country code (1 + 10 digits)
  if (digits.length === 11 && digits.startsWith('1')) {
    return digits;
  }

  // Standard US number (10 digits: area code + number)
  if (digits.length === 10) {
    return `1${digits}`;
  }

  // International format or already complete
  if (digits.length > 11) {
    return digits;
  }

  // Fallback: return as-is (too short or ambiguous)
  return digits;
}

/** City as Meta matches it: letters only, without the state ("Fort Mill, SC" -> "fortmill"). */
export function normalizeCity(city: string): string {
  return city.split(',')[0].toLowerCase().replace(/[^\p{L}]/gu, '');
}

/**
 * Extrai cookies do Facebook (fbc, fbp)
 */
export function getFacebookCookies(): { fbc: string | null; fbp: string | null } {
    if (typeof document === 'undefined') {
        return { fbc: null, fbp: null };
    }

    const getCookie = (name: string): string | null => {
        const value = `; ${document.cookie}`;
        const parts = value.split(`; ${name}=`);
        if (parts.length === 2) {
            return parts.pop()?.split(';').shift() || null;
        }
        return null;
    };

    return {
        fbc: getCookie('_fbc'),
        fbp: getCookie('_fbp'),
    };
}

/**
 * Obtém parâmetros UTM da URL
 */
export function getUtmParams(): Record<string, string> {
    if (typeof window === 'undefined') return {};

    const params = new URLSearchParams(window.location.search);
    const utmParams: Record<string, string> = {};

    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid', 'ttclid'].forEach(param => {
        const value = params.get(param);
        if (value) {
            utmParams[param] = value;
        }
    });

    return utmParams;
}
