import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI, Type } from '@google/genai';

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

const MODEL_CANDIDATES = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'] as const;

async function generateContentWithFallback(
  ai: GoogleGenAI,
  params: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>
) {
  let lastError: unknown;
  for (const model of MODEL_CANDIDATES) {
    try {
      return await ai.models.generateContent({
        model,
        ...params,
      });
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isModelNotFound =
        msg.includes('404') ||
        msg.toLowerCase().includes('not found') ||
        msg.toLowerCase().includes('not supported for generatecontent');
      if (!isModelNotFound) {
        throw err;
      }
      console.warn(`Model ${model} unavailable on this endpoint, trying next fallback.`);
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

  for (const item of rawList.slice(0, 40)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;

    const rawDesc = typeof obj.description === 'string' ? obj.description.trim() : '';
    if (!rawDesc) continue;

    const rawAmount = Number(obj.amountCents);
    if (!Number.isFinite(rawAmount) || rawAmount <= 0) continue;
    const amountCents = Math.min(100_000_000_000, Math.round(rawAmount));
    if (amountCents <= 0) continue;

    const txType: 'income' | 'expense' = obj.type === 'income' ? 'income' : 'expense';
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
    });
  }

  return sanitized;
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

    if (rawAttachments.length > 3) {
      return res.status(400).json({
        error: 'Envie no máximo 3 arquivos por mensagem.',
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
      ? `Você é ${safeAssistantName}, o Agente Financeiro Compartilhado da família "${safeFamilyName}" no NEXO FINANCE AI.`
      : `Você é ${safeAssistantName}, o Assistente Financeiro oficial do usuário no NEXO FINANCE AI. Quando apropriado, responda em sintonia com o nome "${safeAssistantName}".`;

    const systemInstruction = `${baseRoleInstruction}
Idioma obrigatório: Português do Brasil (pt-BR).
Moeda obrigatória: Real brasileiro no formato R$ 1.250,00. Datas no formato DD/MM/AAAA (e YYYY-MM-DD nos campos JSON de saída).

REGRAS ESTRITAS DE SEGURANÇA E CONFIABILIDADE:
1. Baseie-se EXCLUSIVAMENTE nos dados reais do contexto financeiro e nos arquivos anexados pelo usuário nesta solicitação.
2. Nunca invente valores, transações, categorias ou datas que não estejam nos dados ou anexos.
3. Você NÃO executa transferências bancárias ou pagamentos. Ao extrair lançamentos de PDFs, fotos de notas fiscais, comprovantes ou planilhas, você os prepara em "suggestedTransactions" para que o usuário revise e confirme o cadastro no sistema.
4. Quando houver arquivos anexados, identifique receitas (type: "income") e despesas (type: "expense"), converta os valores para centavos inteiros positivos (amountCents, ex.: R$ 45,90 = 4590), use a data real do documento no formato YYYY-MM-DD (ou "${getTodaySaoPauloISO()}" se não houver data visível) e escolha o melhor categoryId e categoryName entre as categorias cadastradas do usuário.`;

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

      const response = await generateContentWithFallback(ai, {
        contents: { parts },
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: {
                type: Type.STRING,
                description:
                  'Explicação clara em português brasileiro sobre o que foi encontrado nos arquivos anexados e orientações úteis.',
              },
              suggestedTransactions: {
                type: Type.ARRAY,
                description:
                  'Lista de receitas ou despesas extraídas dos arquivos para revisão e confirmação do usuário.',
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
                  },
                },
              },
            },
          },
        },
      });

      const rawJson = (response.text ?? '{}').trim();
      let parsed: { reply?: string; suggestedTransactions?: unknown[] } = {};
      try {
        parsed = JSON.parse(rawJson);
      } catch {
        parsed = { reply: rawJson };
      }

      const reply =
        typeof parsed.reply === 'string' && parsed.reply.trim()
          ? parsed.reply.trim()
          : 'Arquivos analisados. Confira abaixo os lançamentos identificados para revisão.';

      const suggestedTransactions = sanitizeSuggestedTransactions(
        parsed.suggestedTransactions,
        userCategories,
        userCards
      );

      return res.status(200).json({ reply, suggestedTransactions });
    }

    const response = await generateContentWithFallback(ai, {
      contents: textPrompt,
      config: {
        systemInstruction,
      },
    });

    const reply = response.text?.trim();
    if (!reply) {
      return res.status(502).json({
        error: 'Não foi possível gerar uma resposta no momento. Tente reformular sua pergunta.',
      });
    }

    return res.status(200).json({ reply, suggestedTransactions: [] });
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : 'Erro interno no servidor';
    const safeMessage = rawMessage.replace(/AIza[0-9A-Za-z_-]+/g, '[API_KEY]').slice(0, 240);
    console.error('Assistant API error:', safeMessage);

    if (
      rawMessage.includes('SERVICE_DISABLED') ||
      rawMessage.includes('Generative Language API has not been used') ||
      rawMessage.includes('generativelanguage.googleapis.com')
    ) {
      return res.status(403).json({
        error:
          'A API Generative Language não está ativada neste projeto Google Cloud ou esta chave está bloqueada. Crie a chave diretamente em aistudio.google.com/apikey.',
      });
    }

    if (
      rawMessage.includes('API_KEY_INVALID') ||
      rawMessage.includes('API key not valid') ||
      rawMessage.includes('PERMISSION_DENIED')
    ) {
      return res.status(403).json({
        error:
          'A chave GEMINI_API_KEY configurada na Vercel foi recusada ou está inválida. Gere uma nova chave em aistudio.google.com/apikey e atualize na Vercel.',
      });
    }

    if (rawMessage.includes('429') || rawMessage.includes('RESOURCE_EXHAUSTED')) {
      return res.status(429).json({
        error: 'Cota temporária da IA excedida. Tente novamente em alguns instantes.',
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
