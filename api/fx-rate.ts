interface FxCache {
  USD: number;
  EUR: number;
  fetchedAt: number;
  source: string;
}

let fxCache: FxCache | null = null;

export default async function handler(req: { method?: string }, res: {
  status: (code: number) => { json: (body: unknown) => void };
  setHeader: (name: string, value: string) => void;
}) {
  if (req.method && req.method !== 'GET') {
    return res.status(405).json({ error: 'Método não permitido.' });
  }

  const now = Date.now();
  res.setHeader('Cache-Control', 's-maxage=1800, stale-while-revalidate=3600');

  if (fxCache && now - fxCache.fetchedAt < 1000 * 60 * 30) {
    return res.status(200).json({
      USD: fxCache.USD,
      EUR: fxCache.EUR,
      source: fxCache.source,
      cached: true,
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch('https://economia.awesomeapi.com.br/last/USD-BRL,EUR-BRL', {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = (await response.json()) as {
      USDBRL?: { bid?: string };
      EURBRL?: { bid?: string };
    };
    const usd = Number.parseFloat(data?.USDBRL?.bid || '');
    const eur = Number.parseFloat(data?.EURBRL?.bid || '');
    if (!Number.isFinite(usd) || usd <= 0 || !Number.isFinite(eur) || eur <= 0) {
      throw new Error('Cotação inválida');
    }
    fxCache = {
      USD: Number(usd.toFixed(4)),
      EUR: Number(eur.toFixed(4)),
      fetchedAt: now,
      source: 'awesomeapi',
    };
    return res.status(200).json({
      USD: fxCache.USD,
      EUR: fxCache.EUR,
      source: 'awesomeapi',
      cached: false,
    });
  } catch {
    return res.status(200).json({
      USD: fxCache?.USD ?? 5.8,
      EUR: fxCache?.EUR ?? 6.3,
      source: 'fallback',
      cached: Boolean(fxCache),
    });
  } finally {
    clearTimeout(timer);
  }
}
