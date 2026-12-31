import { SupportedCurrency } from '../types/finance';

export interface FxRatesMap {
  BRL: number;
  USD: number;
  EUR: number;
  source?: string;
  updatedAt?: string;
}

export const DEFAULT_FX_RATES: FxRatesMap = {
  BRL: 1,
  USD: 5.8,
  EUR: 6.3,
  source: 'fallback',
};

const FX_CACHE_KEY = 'nexo_fx_rates_cache_v1';
const FX_CACHE_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours

export function convertToBRLCents(
  amountCents: number,
  currency: SupportedCurrency | undefined,
  rates: FxRatesMap = DEFAULT_FX_RATES
): number {
  const safeCurrency: SupportedCurrency = currency || 'BRL';
  if (safeCurrency === 'BRL') return amountCents;
  const rate = safeCurrency === 'USD' ? rates.USD : rates.EUR;
  if (!Number.isFinite(rate) || rate <= 0) return amountCents;
  return Math.round(amountCents * rate);
}

export function formatCurrencyByCode(
  amountCents: number,
  currency: SupportedCurrency = 'BRL'
): string {
  return (amountCents / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency,
  });
}

export function readCachedFxRates(): FxRatesMap {
  if (typeof window === 'undefined') return DEFAULT_FX_RATES;
  try {
    const raw = window.localStorage.getItem(FX_CACHE_KEY);
    if (!raw) return DEFAULT_FX_RATES;
    const parsed = JSON.parse(raw) as { ts?: number; rates?: FxRatesMap };
    if (
      parsed &&
      typeof parsed.ts === 'number' &&
      parsed.rates &&
      typeof parsed.rates.USD === 'number' &&
      typeof parsed.rates.EUR === 'number' &&
      parsed.rates.USD > 0 &&
      parsed.rates.EUR > 0
    ) {
      return {
        BRL: 1,
        USD: parsed.rates.USD,
        EUR: parsed.rates.EUR,
        source: parsed.rates.source || 'cache',
        updatedAt: parsed.rates.updatedAt,
      };
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_FX_RATES;
}

export async function fetchFxRates(): Promise<FxRatesMap> {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(FX_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { ts?: number; rates?: FxRatesMap };
        if (
          parsed &&
          typeof parsed.ts === 'number' &&
          Date.now() - parsed.ts < FX_CACHE_TTL_MS &&
          parsed.rates &&
          parsed.rates.USD > 0 &&
          parsed.rates.EUR > 0
        ) {
          return parsed.rates;
        }
      }
    } catch {
      // continue to network fetch
    }
  }

  try {
    const [usdRes, eurRes] = await Promise.all([
      fetch('/api/fx-rate?from=USD'),
      fetch('/api/fx-rate?from=EUR'),
    ]);
    const usdJson = usdRes.ok ? ((await usdRes.json()) as { rate?: number; source?: string }) : null;
    const eurJson = eurRes.ok ? ((await eurRes.json()) as { rate?: number; source?: string }) : null;

    const next: FxRatesMap = {
      BRL: 1,
      USD:
        usdJson && typeof usdJson.rate === 'number' && usdJson.rate > 0
          ? usdJson.rate
          : DEFAULT_FX_RATES.USD,
      EUR:
        eurJson && typeof eurJson.rate === 'number' && eurJson.rate > 0
          ? eurJson.rate
          : DEFAULT_FX_RATES.EUR,
      source: usdJson?.source || eurJson?.source || 'fallback',
      updatedAt: new Date().toISOString(),
    };

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(FX_CACHE_KEY, JSON.stringify({ ts: Date.now(), rates: next }));
      } catch {
        // ignore quota errors
      }
    }
    return next;
  } catch {
    return readCachedFxRates();
  }
}
