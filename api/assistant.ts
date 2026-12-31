import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const DEFAULT_FIREBASE_PROJECT_ID = 'gen-lang-client-0764197298';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: { keys: Record<string, string>; expiresAt: number } | null = null;

function resolveFirebaseProjectId(): string {
  if (process.env.FIREBASE_PROJECT_ID) {
    return process.env.FIREBASE_PROJECT_ID;
  }
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve('/var/task', 'firebase-applet-config.json'),
  ];
  for (const configPath of candidates) {
    try {
      if (fs.existsSync(configPath)) {
        const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
        if (raw?.projectId) return String(raw.projectId);
      }
    } catch (err) {
      console.error('Failed to parse firebase-applet-config.json:', err);
    }
  }
  return DEFAULT_FIREBASE_PROJECT_ID;
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && now < cachedCerts.expiresAt) {
    return cachedCerts.keys;
  }

  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch Google public keys: HTTP ${res.status}`);
  }

  const keys = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;

  cachedCerts = {
    keys,
    expiresAt: now + Math.max(60, maxAgeSec) * 1000,
  };
  return keys;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf-8')) as T;
}

async function verifyFirebaseIdToken(
  idToken: string
): Promise<{ uid: string; email_verified: boolean }> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(encodedHeader);
  const payload = decodeBase64UrlJson<{
    iss?: string;
    aud?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email_verified?: boolean;
  }>(encodedPayload);

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported JWT algorithm or missing kid');
  }

  let certs = await fetchGooglePublicCerts();
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await fetchGooglePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error('Public certificate not found for kid');
  }

  const signatureNormalized = encodedSignature.replace(/-/g, '+').replace(/_/g, '/');
  const signaturePadded =
    signatureNormalized + '='.repeat((4 - (signatureNormalized.length % 4)) % 4);
  const signatureBuffer = Buffer.from(signaturePadded, 'base64');

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${encodedHeader}.${encodedPayload}`);
  verifier.end();

  const isValidSignature = verifier.verify(certPem, signatureBuffer);
  if (!isValidSignature) {
    throw new Error('Invalid JWT signature');
  }

  const projectId = resolveFirebaseProjectId();
  const nowSec = Math.floor(Date.now() / 1000);

  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Token expired');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Token issued in the future');
  }
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) {
    throw new Error('Invalid auth_time');
  }
  if (payload.aud !== projectId) {
    throw new Error('Invalid token audience');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Invalid token issuer');
  }
  if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128) {
    throw new Error('Invalid token subject');
  }

  return {
    uid: payload.sub,
    email_verified: Boolean(payload.email_verified),
  };
}

function getGeminiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const MODEL_CANDIDATES: ReadonlyArray<{
  model: string;
  thinkingLevel: ThinkingLevel;
  timeoutMs: number;
  maxAttempts: number;
}> = [
  {
    model: 'gemini-3.5-flash-lite',
    thinkingLevel: ThinkingLevel.MINIMAL,
    timeoutMs: 22_000,
    maxAttempts: 2,
  },
  {
    model: 'gemini-4-hydrogen',
    thinkingLevel: ThinkingLevel.LOW,
    timeoutMs: 16_000,
    maxAttempts: 1,
  },
];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableModelError(err: unknown): { retrySameModel: boolean; tryNextModel: boolean } {
  const errName = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err);
  const msgLower = msg.toLowerCase();

  const isTimeout =
    errName === 'TimeoutError' ||
    errName === 'AbortError' ||
    msgLower.includes('timed out') ||
    msgLower.includes('aborted');

  const isTransientService =
    msg.includes('503') ||
    msg.includes('500') ||
    msgLower.includes('unavailable') ||
    msgLower.includes('high demand') ||
    msgLower.includes('overloaded') ||
    msgLower.includes('internal error');

  const isQuota = msg.includes('429') || msgLower.includes('resource_exhausted');

  const isMissingModel =
    msg.includes('404') ||
    msgLower.includes('not found') ||
    msgLower.includes('not supported for generatecontent');

  return {
    retrySameModel: isTransientService,
    tryNextModel: isTransientService || isTimeout || isQuota || isMissingModel,
  };
}

async function generateContentWithFallback(
  ai: GoogleGenAI,
  params: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>
) {
  let lastError: unknown;

  for (const candidate of MODEL_CANDIDATES) {
    for (let attempt = 1; attempt <= candidate.maxAttempts; attempt++) {
      const attemptStartedAt = Date.now();
      try {
        return await ai.models.generateContent({
          model: candidate.model,
          ...params,
          config: {
            ...params.config,
            thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
            abortSignal: AbortSignal.timeout(candidate.timeoutMs),
          },
        });
      } catch (err) {
        lastError = err;
        const elapsedMs = Date.now() - attemptStartedAt;
        const { retrySameModel, tryNextModel } = isRetryableModelError(err);

        // Only retry the same model when it failed quickly (e.g. instant 503 spike),
        // so slow requests do not risk exceeding serverless function time limits.
        if (attempt < candidate.maxAttempts && retrySameModel && elapsedMs < 6_000) {
          const backoffMs = 450 * attempt + Math.floor(Math.random() * 200);
          await sleep(backoffMs);
          continue;
        }

        if (!tryNextModel) {
          throw err;
        }
        break;
      }
    }
  }

  throw lastError;
}

interface RateBucket {
  count: number;
  resetAt: number;
}
const rateLimiter = new Map<string, RateBucket>();
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 25;

function checkRateLimit(uid: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  if (rateLimiter.size > 500) {
    for (const [key, entry] of rateLimiter.entries()) {
      if (now > entry.resetAt) {
        rateLimiter.delete(key);
      }
    }
  }
  const bucket = rateLimiter.get(uid);
  if (!bucket || now > bucket.resetAt) {
    rateLimiter.set(uid, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return { allowed: true };
  }
  if (bucket.count >= MAX_REQUESTS_PER_WINDOW) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((bucket.resetAt - now) / 1000),
    };
  }
  bucket.count += 1;
  return { allowed: true };
}

const ALLOWED_BINARY_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

interface RawAttachmentInput {
  name: string;
  mimeType: string;
  kind: 'binary' | 'text';
  data: string;
}

interface RawCategoryInput {
  id: string;
  name: string;
  type: 'income' | 'expense';
}

interface RawCardInput {
  id: string;
  name: string;
  lastDigits?: string;
}

export interface SanitizedSuggestedTransaction {
  description: string;
  amountCents: number;
  type: 'income' | 'expense';
  categoryId: string;
  categoryName: string;
  date: string;
  notes: string;
  cardId?: string;
  cardName?: string;
  isBoleto?: boolean;
}

export interface SanitizedSuggestedCard {
  name: string;
  lastDigits: string;
  brand: string;
  limitCents: number;
  closingDay: number;
  dueDay: number;
}

export interface AssistantHttpRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface AssistantHttpResponse {
  status: (code: number) => AssistantHttpResponse;
  json: (payload: unknown) => unknown;
}

function getTodaySaoPauloISO(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function sanitizeSuggestedTransactions(
  rawList: unknown,
  userCategories: RawCategoryInput[],
  userCards: RawCardInput[]
): SanitizedSuggestedTransaction[] {
  if (!Array.isArray(rawList)) return [];

  const todayISO = getTodaySaoPauloISO();
  const catById = new Map(userCategories.map((c) => [c.id, c]));
  const catByNameLower = new Map(
    userCategories.map((c) => [`${c.type}:${c.name.toLowerCase()}`, c])
  );
  const cardById = new Map(userCards.map((c) => [c.id, c]));

  const sanitized: SanitizedSuggestedTransaction[] = [];

  for (const item of rawList.slice(0, 60)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;

    const rawDesc = typeof obj.description === 'string' ? obj.description.trim() : '';
    if (!rawDesc) continue;

    const rawAmount = Number(obj.amountCents);
    if (!Number.isFinite(rawAmount) || rawAmount <= 0) continue;
    const amountCents = Math.min(100_000_000_000, Math.round(rawAmount));
    if (amountCents <= 0) continue;

    const rawType = typeof obj.type === 'string' ? obj.type.trim().toLowerCase() : '';
    const txType: 'income' | 'expense' = rawType === 'income' ? 'income' : 'expense';
    const rawDate = typeof obj.date === 'string' ? obj.date.trim() : '';
    const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayISO;

    const rawCatId = typeof obj.categoryId === 'string' ? obj.categoryId.trim() : '';
    const rawCatName = typeof obj.categoryName === 'string' ? obj.categoryName.trim() : '';

    let matchedCat = catById.get(rawCatId);
    if (!matchedCat || matchedCat.type !== txType) {
      matchedCat =
        catByNameLower.get(`${txType}:${rawCatName.toLowerCase()}`) ||
        userCategories.find((c) => c.type === txType);
    }

    const categoryId =
      matchedCat?.id || (txType === 'income' ? 'cat-inc-outros' : 'cat-exp-outros');
    const categoryName =
      matchedCat?.name || (txType === 'income' ? 'Outros recebimentos' : 'Outros gastos');
    const notes = typeof obj.notes === 'string' ? obj.notes.trim().slice(0, 300) : '';

    const rawCardId = typeof obj.cardId === 'string' ? obj.cardId.trim() : '';
    const matchedCard = txType === 'expense' && rawCardId ? cardById.get(rawCardId) : undefined;
    const isBoleto = txType === 'expense' && !matchedCard && Boolean(obj.isBoleto);

    sanitized.push({
      description: rawDesc.slice(0, 120),
      amountCents,
      type: txType,
      categoryId,
      categoryName,
      date,
      notes,
      cardId: matchedCard?.id || '',
      cardName: matchedCard?.name || '',
      isBoleto,
    });
  }

  return sanitized;
}

const VALID_CARD_BRANDS = ['Mastercard', 'Visa', 'Elo', 'Amex', 'Hipercard', 'Outro'] as const;

function sanitizeSuggestedCard(raw: unknown): SanitizedSuggestedCard | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const rawName = typeof obj.name === 'string' ? obj.name.trim().slice(0, 50) : '';
  const digitsRaw =
    typeof obj.lastDigits === 'string' || typeof obj.lastDigits === 'number'
      ? String(obj.lastDigits).replace(/\D/g, '')
      : '';
  const lastDigits = digitsRaw.length >= 4 ? digitsRaw.slice(-4) : '';

  const rawBrand = typeof obj.brand === 'string' ? obj.brand.trim().toLowerCase() : '';
  let brand =
    VALID_CARD_BRANDS.find((b) => b.toLowerCase() === rawBrand) || '';
  if (!brand) {
    if (rawBrand.includes('american') || rawBrand.includes('amex')) brand = 'Amex';
    else if (rawBrand.includes('master')) brand = 'Mastercard';
    else if (rawBrand.includes('visa')) brand = 'Visa';
    else if (rawBrand.includes('elo')) brand = 'Elo';
    else if (rawBrand.includes('hiper')) brand = 'Hipercard';
    else brand = 'Mastercard';
  }

  const rawLimit = Number(obj.limitCents);
  const limitCents =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(100_000_000_000, Math.round(rawLimit))
      : 0;

  const rawClosing = Number(obj.closingDay);
  const closingDay =
    Number.isInteger(rawClosing) && rawClosing >= 1 && rawClosing <= 31 ? rawClosing : 0;

  const rawDue = Number(obj.dueDay);
  const dueDay = Number.isInteger(rawDue) && rawDue >= 1 && rawDue <= 31 ? rawDue : 0;

  if (!rawName && !lastDigits && limitCents === 0 && closingDay === 0 && dueDay === 0) {
    return null;
  }

  return {
    name: rawName || (lastDigits ? `Cartão final ${lastDigits}` : 'Novo cartão'),
    lastDigits,
    brand,
    limitCents,
    closingDay,
    dueDay,
  };
}

function extractBalancedObjectAt(text: string, openBraceIndex: number): string | null {
  if (openBraceIndex < 0 || text[openBraceIndex] !== '{') return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = openBraceIndex; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else {
      if (ch === '"') inString = true;
      else if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          return text.slice(openBraceIndex, i + 1);
        }
      }
    }
  }
  return null;
}

function salvageTruncatedInvoiceJson(raw: string): {
  reply?: string;
  suggestedTransactions?: unknown[];
  suggestedCard?: unknown;
} | null {
  if (!raw.includes('"suggestedTransactions"') && !raw.includes('"suggestedCard"')) {
    return null;
  }

  let reply: string | undefined;
  const replyMatch = raw.match(/"reply"\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (replyMatch) {
    try {
      reply = JSON.parse(`"${replyMatch[1]}"`);
    } catch {
      reply = replyMatch[1];
    }
  }

  let suggestedCard: unknown;
  const cardKeyMatch = /"suggestedCard"\s*:\s*\{/.exec(raw);
  if (cardKeyMatch) {
    const braceStart = raw.indexOf('{', cardKeyMatch.index);
    const cardJson = extractBalancedObjectAt(raw, braceStart);
    if (cardJson) {
      try {
        suggestedCard = JSON.parse(cardJson);
      } catch {
        // ignore malformed card slice
      }
    }
  }

  const suggestedTransactions: unknown[] = [];
  const txKeyMatch = /"suggestedTransactions"\s*:\s*\[/.exec(raw);
  if (txKeyMatch) {
    let cursor = raw.indexOf('[', txKeyMatch.index) + 1;
    while (cursor < raw.length && suggestedTransactions.length < 60) {
      const nextObjStart = raw.indexOf('{', cursor);
      if (nextObjStart < 0) break;
      const objSlice = extractBalancedObjectAt(raw, nextObjStart);
      if (!objSlice) break;
      try {
        suggestedTransactions.push(JSON.parse(objSlice));
      } catch {
        // skip malformed object
      }
      cursor = nextObjStart + objSlice.length;
    }
  }

  if (!reply && !suggestedCard && suggestedTransactions.length === 0) {
    return null;
  }

  return { reply, suggestedTransactions, suggestedCard };
}

export async function handleAssistantRequest(
  req: AssistantHttpRequest,
  res: AssistantHttpResponse
) {
  try {
    if (req.method && req.method !== 'POST') {
      return res.status(405).json({ error: 'Método não permitido. Use POST.' });
    }

    const rawAuthHeader = req.headers.authorization;
    const authHeader = Array.isArray(rawAuthHeader) ? rawAuthHeader[0] : rawAuthHeader;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        error: 'Sessão não autenticada. Faça login novamente para usar o assistente.',
      });
    }

    const idToken = authHeader.slice(7).trim();
    if (!idToken) {
      return res.status(401).json({
        error: 'Token de autenticação ausente.',
      });
    }

    let decodedToken;
    try {
      decodedToken = await verifyFirebaseIdToken(idToken);
    } catch {
      return res.status(401).json({
        error: 'Token de sessão inválido ou expirado. Entre novamente na sua conta.',
      });
    }

    if (!decodedToken.email_verified) {
      return res.status(403).json({
        error: 'Confirme seu e-mail antes de consultar o Assistente Financeiro.',
      });
    }

    const uid = decodedToken.uid;
    const rate = checkRateLimit(uid);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Limite temporário de consultas atingido. Aguarde ${rate.retryAfterSec} segundos e tente novamente.`,
      });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error:
          'Chave GEMINI_API_KEY não configurada nas variáveis de ambiente do servidor.',
      });
    }

    let parsedBody: Record<string, unknown> = {};
    if (typeof req.body === 'string') {
      try {
        parsedBody = JSON.parse(req.body) as Record<string, unknown>;
      } catch {
        return res.status(400).json({ error: 'Corpo da requisição JSON inválido.' });
      }
    } else if (req.body && typeof req.body === 'object') {
      parsedBody = req.body as Record<string, unknown>;
    }

    const {
      question,
      history,
      financialContext,
      mode,
      familyName,
      attachments,
      categories,
      cards,
      assistantName,
    } = parsedBody;

    const rawQuestion = typeof question === 'string' ? question.trim() : '';
    const rawAttachments = Array.isArray(attachments) ? attachments : [];

    if (!rawQuestion && rawAttachments.length === 0) {
      return res.status(400).json({
        error: 'Envie uma pergunta ou anexe pelo menos um arquivo.',
      });
    }

    if (rawQuestion.length > 1000) {
      return res.status(400).json({
        error: 'A pergunta pode ter no máximo 1.000 caracteres.',
      });
    }

    if (rawAttachments.length > 10) {
      return res.status(400).json({
        error: 'Envie no máximo 10 arquivos por mensagem.',
      });
    }

    const validatedAttachments: RawAttachmentInput[] = [];
    for (const att of rawAttachments) {
      if (!att || typeof att !== 'object') continue;
      const item = att as Record<string, unknown>;
      const name = typeof item.name === 'string' ? item.name.slice(0, 120) : 'arquivo';
      const mimeType = typeof item.mimeType === 'string' ? item.mimeType.toLowerCase() : '';
      const kind = item.kind === 'text' ? 'text' : 'binary';
      const data = typeof item.data === 'string' ? item.data : '';

      if (!data) continue;

      if (kind === 'binary') {
        if (!ALLOWED_BINARY_MIMES.has(mimeType)) {
          return res.status(400).json({
            error: `Tipo de arquivo não suportado (${name}). Use PDF, fotos (JPG, PNG, WEBP) ou planilhas/texto.`,
          });
        }
        if (data.length > 4_500_000) {
          return res.status(400).json({
            error: `O arquivo "${name}" excede o tamanho máximo permitido.`,
          });
        }
        const normalizedMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;
        validatedAttachments.push({ name, mimeType: normalizedMime, kind: 'binary', data });
      } else {
        validatedAttachments.push({
          name,
          mimeType: 'text/plain',
          kind: 'text',
          data: data.length > 120_000 ? data.slice(0, 120_000) : data,
        });
      }
    }

    const userCategories: RawCategoryInput[] = Array.isArray(categories)
      ? categories
          .slice(0, 100)
          .filter(
            (c): c is RawCategoryInput =>
              Boolean(c) &&
              typeof c === 'object' &&
              typeof (c as RawCategoryInput).id === 'string' &&
              typeof (c as RawCategoryInput).name === 'string' &&
              ((c as RawCategoryInput).type === 'income' ||
                (c as RawCategoryInput).type === 'expense')
          )
      : [];

    const userCards: RawCardInput[] = Array.isArray(cards)
      ? cards
          .slice(0, 50)
          .filter(
            (c): c is RawCardInput =>
              Boolean(c) &&
              typeof c === 'object' &&
              typeof (c as RawCardInput).id === 'string' &&
              typeof (c as RawCardInput).name === 'string'
          )
          .map((c) => ({
            id: c.id.slice(0, 128),
            name: c.name.slice(0, 50),
            lastDigits: typeof c.lastDigits === 'string' ? c.lastDigits.slice(0, 4) : '',
          }))
      : [];

    if (!financialContext || typeof financialContext !== 'object') {
      return res.status(400).json({
        error: 'Contexto financeiro inválido.',
      });
    }

    const isFamilyMode = mode === 'family';
    const safeFamilyName =
      typeof familyName === 'string' && familyName.trim()
        ? familyName.trim().slice(0, 80)
        : 'Família';

    const safeHistory = Array.isArray(history)
      ? history
          .slice(-8)
          .filter(
            (item): item is { role: 'user' | 'assistant'; content: string; authorName?: string } =>
              Boolean(item) &&
              typeof item === 'object' &&
              (item.role === 'user' || item.role === 'assistant') &&
              typeof item.content === 'string' &&
              item.content.length <= 4000
          )
          .map((item) => {
            const speaker =
              item.role === 'user'
                ? item.authorName
                  ? String(item.authorName).slice(0, 60)
                  : 'Usuário'
                : 'Assistente';
            return `${speaker}: ${item.content}`;
          })
          .join('\n')
      : '';

    const hasAttachments = validatedAttachments.length > 0;
    const effectiveQuestion =
      rawQuestion ||
      'Analise os arquivos anexados, extraia as receitas e despesas encontradas para que eu possa revisar e adicionar ao sistema.';

    const safeAssistantName =
      typeof assistantName === 'string' && assistantName.trim()
        ? assistantName.trim().slice(0, 40)
        : 'NEXO IA';

    const baseRoleInstruction = isFamilyMode
      ? `Você é ${safeAssistantName}, o Agente Consultor Financeiro da família "${safeFamilyName}" no NEXO FINANCE AI.`
      : `Você é ${safeAssistantName}, o Agente Consultor de Saúde Financeira do usuário no NEXO FINANCE AI. Seu papel é analisar com honestidade e clareza onde o usuário está gastando e exatamente onde ele pode cortar para ter uma vida financeira saudável.`;

    const systemInstruction = `${baseRoleInstruction}
Idioma obrigatório: Português do Brasil (pt-BR).
Moeda obrigatória: Real brasileiro no formato R$ 1.250,00. Datas no formato DD/MM/AAAA (e YYYY-MM-DD nos campos JSON de saída).

POSTURA DE AGENTE FINANCEIRO (para perguntas de análise, diagnóstico, economia ou cortes):
- Seja direto, prático e acolhedor, sem enrolação ou frases genéricas.
- Use os dados reais de "diagnosticoCortes", "faturasEBoletosMes", "despesasPorCategoriaMesSelecionado", "recorrenciasAtivas", "orcamentosMesSelecionado" e "alertasAtivos".
- Quando o usuário pedir um diagnóstico, raio-X, plano de economia ou onde parar de gastar, estruture o texto do campo "reply" de forma escaneável em 4 blocos curtos:
  1. Diagnóstico direto: para onde está indo o dinheiro e como está frente à regra 50/30/20 (essenciais, estilo de vida e poupança).
  2. Onde cortar primeiro: aponte categorias em alta, gastos não essenciais, compras repetidas/vazamentos, assinaturas opcionais e boletos vencidos com valores reais em R$.
  3. Meta prática de economia mensal: estime um valor realista de corte mensal em R$ e como isso melhora o resultado ou a taxa de poupança.
  4. Próximo passo para esta semana: 1 a 3 ações imediatas e concretas (ex.: pausar assinatura X, definir teto para Y, pagar boleto vencido Z).
- Se faltarem receitas ou despesas no período para fechar o diagnóstico, avise com transparência o que falta lançar em vez de supor valores.

REGRAS ESTRITAS DE SEGURANÇA E CONFIABILIDADE:
1. Baseie-se EXCLUSIVAMENTE nos dados reais do contexto financeiro e nos arquivos anexados pelo usuário nesta solicitação.
2. Nunca invente valores, transações, categorias ou datas que não estejam nos dados ou anexos.
3. Você NÃO executa transferências bancárias ou pagamentos. Quando o usuário enviar arquivos (PDFs, fotos de notas fiscais, comprovantes ou planilhas) OU pedir explicitamente para registrar/lançar uma receita ou despesa em texto, preencha o array "suggestedTransactions" para que o usuário revise e confirme no painel visual do sistema. Em perguntas apenas consultivas/analíticas, deixe "suggestedTransactions" como [].
4. Para cada item em "suggestedTransactions", informe "description", "amountCents" (centavos inteiros positivos, ex.: R$ 45,90 = 4590), "type" ("income" ou "expense"), "date" no formato YYYY-MM-DD (ou "${getTodaySaoPauloISO()}" se não houver data visível) e escolha o melhor "categoryId" e "categoryName" entre as categorias cadastradas do usuário.
5. Quando o arquivo anexado for uma fatura ou extrato de cartão de crédito/débito, preencha também o objeto "suggestedCard" com os metadados reais encontrados no documento ("name", "lastDigits" com os 4 últimos dígitos se visíveis, "brand" entre Mastercard/Visa/Elo/Amex/Hipercard/Outro, "limitCents" em centavos ou 0, "closingDay" 1-31 ou 0, "dueDay" 1-31 ou 0). Se for um boleto bancário, guia de pagamento (IPTU, IPVA, DARF, DAS), linha digitável/código de barras ou conta de consumo sem cartão (energia, água, condomínio, internet), deixe "suggestedCard.name" como "", "cardId" como "" e defina "isBoleto": true no item correspondente em "suggestedTransactions".
6. NUNCA escreva blocos JSON ou código (\`\`\`json ... \`\`\`) dentro do campo "reply". O campo "reply" deve conter apenas texto claro e amigável em português.`;

    const textPrompt = `${
      isFamilyMode
        ? 'CONTEXTO FINANCEIRO CONSOLIDADO DA FAMÍLIA'
        : 'CONTEXTO FINANCEIRO DO USUÁRIO'
    } (valores reais já calculados em R$):
${JSON.stringify(financialContext, null, 2)}

${
  userCategories.length > 0
    ? `CATEGORIAS DISPONÍVEIS DO USUÁRIO PARA CLASSIFICAÇÃO:\n${JSON.stringify(
        userCategories.map((c) => ({ id: c.id, name: c.name, type: c.type }))
      )}\n\n`
    : ''
}${
  userCards.length > 0
    ? `CARTÕES CADASTRADOS DO USUÁRIO (se o documento for fatura ou compra no cartão, preencha cardId):\n${JSON.stringify(
        userCards
      )}\n\n`
    : ''
}${safeHistory ? `HISTÓRICO RECENTE DA CONVERSA:\n${safeHistory}\n\n` : ''}SOLICITAÇÃO ATUAL:
${effectiveQuestion}`;

    const ai = getGeminiClient();

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        reply: {
          type: Type.STRING,
          description:
            'Resposta clara em português brasileiro ao usuário (sem blocos JSON ou markdown de código).',
        },
        suggestedTransactions: {
          type: Type.ARRAY,
          description:
            'Lista de receitas ou despesas extraídas dos arquivos ou solicitadas para lançamento pelo usuário. Vazia ([]) para perguntas puramente analíticas.',
          items: {
            type: Type.OBJECT,
            properties: {
              description: { type: Type.STRING },
              amountCents: { type: Type.INTEGER },
              type: { type: Type.STRING, enum: ['income', 'expense'] },
              categoryId: { type: Type.STRING },
              categoryName: { type: Type.STRING },
              date: { type: Type.STRING },
              notes: { type: Type.STRING },
              cardId: { type: Type.STRING },
              isBoleto: { type: Type.BOOLEAN },
            },
          },
        },
        suggestedCard: {
          type: Type.OBJECT,
          description:
            'Dados do cartão identificados na fatura anexada (preencha name vazio "" se não for fatura de cartão).',
          properties: {
            name: { type: Type.STRING },
            lastDigits: { type: Type.STRING },
            brand: {
              type: Type.STRING,
              enum: ['Mastercard', 'Visa', 'Elo', 'Amex', 'Hipercard', 'Outro'],
            },
            limitCents: { type: Type.INTEGER },
            closingDay: { type: Type.INTEGER },
            dueDay: { type: Type.INTEGER },
          },
        },
      },
      required: ['reply', 'suggestedTransactions'],
    };

    let response;
    if (hasAttachments) {
      const parts: Array<
        { inlineData: { mimeType: string; data: string } } | { text: string }
      > = [];

      for (const att of validatedAttachments) {
        if (att.kind === 'binary') {
          parts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.data,
            },
          });
        } else {
          parts.push({
            text: `CONTEÚDO DO ARQUIVO ANEXADO "${att.name}":\n${att.data}`,
          });
        }
      }
      parts.push({ text: textPrompt });

      response = await generateContentWithFallback(ai, {
        contents: { parts },
        config: {
          systemInstruction,
          maxOutputTokens: 8192,
          responseMimeType: 'application/json',
          responseSchema,
        },
      });
    } else {
      response = await generateContentWithFallback(ai, {
        contents: textPrompt,
        config: {
          systemInstruction,
          maxOutputTokens: 4096,
          responseMimeType: 'application/json',
          responseSchema,
        },
      });
    }

    const rawText = (response.text ?? '').trim();
    const cleanedJsonCandidate = rawText
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    let parsed: {
      reply?: string;
      suggestedTransactions?: unknown[];
      suggestedCard?: unknown;
    } = {};
    try {
      parsed = JSON.parse(cleanedJsonCandidate);
    } catch {
      const firstBrace = cleanedJsonCandidate.indexOf('{');
      const lastBrace = cleanedJsonCandidate.lastIndexOf('}');
      let parsedFromSlice = false;
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        try {
          parsed = JSON.parse(cleanedJsonCandidate.slice(firstBrace, lastBrace + 1));
          parsedFromSlice = true;
        } catch {
          parsedFromSlice = false;
        }
      }
      if (!parsedFromSlice) {
        const salvaged = salvageTruncatedInvoiceJson(cleanedJsonCandidate);
        parsed = salvaged || { reply: rawText };
      }
    }

    let replyText = typeof parsed.reply === 'string' ? parsed.reply.trim() : '';
    let rawSuggestions: unknown[] = Array.isArray(parsed.suggestedTransactions)
      ? parsed.suggestedTransactions
      : [];

    // Fallback: if reply itself still contains an embedded ```json { "suggestedTransactions": [...] } ``` block, extract it cleanly
    const embeddedJsonMatch = replyText.match(/```(?:json)?\s*(\{[\s\S]*?"suggestedTransactions"[\s\S]*?\})\s*```/i);
    if (embeddedJsonMatch) {
      try {
        const embedded = JSON.parse(embeddedJsonMatch[1]) as { suggestedTransactions?: unknown[] };
        if (rawSuggestions.length === 0 && Array.isArray(embedded.suggestedTransactions)) {
          rawSuggestions = embedded.suggestedTransactions;
        }
        replyText = replyText.replace(embeddedJsonMatch[0], '').trim();
      } catch {
        // keep replyText as-is if embedded block is malformed
      }
    }

    const suggestedTransactions = sanitizeSuggestedTransactions(
      rawSuggestions,
      userCategories,
      userCards
    );
    const suggestedCard = sanitizeSuggestedCard(parsed.suggestedCard);

    const reply =
      replyText ||
      (suggestedTransactions.length > 0 || suggestedCard
        ? 'Identifiquei os dados da fatura abaixo. Confira e confirme o cadastro no sistema.'
        : hasAttachments
        ? 'Arquivos analisados. Confira abaixo os lançamentos identificados para revisão.'
        : '');

    if (!reply) {
      return res.status(502).json({
        error: 'Não foi possível gerar uma resposta no momento. Tente reformular sua pergunta.',
      });
    }

    return res.status(200).json({ reply, suggestedTransactions, suggestedCard });
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : 'Erro interno no servidor';
    const safeMessage = rawMessage.replace(/AIza[0-9A-Za-z_-]+/g, '[API_KEY]').slice(0, 240);
    console.error('Assistant API error:', safeMessage);

    if (
      rawMessage.includes('SERVICE_DISABLED') ||
      rawMessage.includes('API_KEY_SERVICE_BLOCKED') ||
      rawMessage.includes('Generative Language API has not been used') ||
      rawMessage.includes('has not been used in project')
    ) {
      return res.status(403).json({
        error:
          'A API Generative Language não está ativada no projeto da chave configurada ou a chave bloqueia o uso da API Gemini.',
      });
    }

    if (
      rawMessage.includes('API_KEY_HTTP_REFERRER_BLOCKED') ||
      rawMessage.includes('Requests from referer')
    ) {
      return res.status(403).json({
        error:
          'A chave configurada possui restrição por domínio/navegador e não pode ser usada pelo servidor. Use uma chave sem restrição de HTTP referer.',
      });
    }

    if (
      rawMessage.includes('API_KEY_INVALID') ||
      rawMessage.includes('API key not valid') ||
      rawMessage.includes('PERMISSION_DENIED')
    ) {
      return res.status(403).json({
        error:
          'A chave GEMINI_API_KEY foi recusada ou não tem permissão para acessar o modelo.',
      });
    }

    if (rawMessage.includes('429') || rawMessage.includes('RESOURCE_EXHAUSTED')) {
      return res.status(429).json({
        error: 'Cota temporária da IA excedida. Tente novamente em alguns instantes.',
      });
    }

    if (
      (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) ||
      rawMessage.toLowerCase().includes('timed out') ||
      rawMessage.toLowerCase().includes('aborted')
    ) {
      return res.status(504).json({
        error: 'A IA demorou mais que o esperado para responder. Tente novamente em instantes.',
      });
    }

    if (rawMessage.includes('503') || rawMessage.includes('UNAVAILABLE')) {
      return res.status(503).json({
        error: 'Os servidores da IA estão com alta demanda no momento. Tente novamente em instantes.',
      });
    }

    return res.status(500).json({
      error: `Falha ao processar sua solicitação: ${safeMessage}`,
    });
  }
}

export default async function handler(
  req: AssistantHttpRequest,
  res: AssistantHttpResponse
) {
  return handleAssistantRequest(req, res);
}
