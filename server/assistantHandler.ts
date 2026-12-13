import fs from 'fs';
import path from 'path';
import { GoogleGenAI, Type } from '@google/genai';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { Auth, getAuth } from 'firebase-admin/auth';

const DEFAULT_FIREBASE_PROJECT_ID = 'gen-lang-client-0764197298';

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

function getFirebaseAdminAuth(): Auth {
  const projectId = resolveFirebaseProjectId();
  const adminApp =
    getApps().length > 0
      ? getApp()
      : initializeApp(projectId ? { projectId } : undefined);
  return getAuth(adminApp);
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
  data: string; // base64 for binary, UTF-8 text for text
}

interface RawCategoryInput {
  id: string;
  name: string;
  type: 'income' | 'expense';
}

export interface SanitizedSuggestedTransaction {
  description: string;
  amountCents: number;
  type: 'income' | 'expense';
  categoryId: string;
  categoryName: string;
  date: string;
  notes: string;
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
  userCategories: RawCategoryInput[]
): SanitizedSuggestedTransaction[] {
  if (!Array.isArray(rawList)) return [];

  const todayISO = getTodaySaoPauloISO();
  const catById = new Map(userCategories.map((c) => [c.id, c]));
  const catByNameLower = new Map(
    userCategories.map((c) => [`${c.type}:${c.name.toLowerCase()}`, c])
  );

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

    const categoryId = matchedCat?.id || (txType === 'income' ? 'cat-inc-outros' : 'cat-exp-outros');
    const categoryName = matchedCat?.name || (txType === 'income' ? 'Outros recebimentos' : 'Outros gastos');
    const notes = typeof obj.notes === 'string' ? obj.notes.trim().slice(0, 300) : '';

    sanitized.push({
      description: rawDesc.slice(0, 120),
      amountCents,
      type: txType,
      categoryId,
      categoryName,
      date,
      notes,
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
      const adminAuth = getFirebaseAdminAuth();
      decodedToken = await adminAuth.verifyIdToken(idToken);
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

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const {
      question,
      history,
      financialContext,
      mode,
      familyName,
      attachments,
      categories,
    } = body;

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
        if (data.length > 120_000) {
          validatedAttachments.push({
            name,
            mimeType: 'text/plain',
            kind: 'text',
            data: data.slice(0, 120_000),
          });
        } else {
          validatedAttachments.push({ name, mimeType: 'text/plain', kind: 'text', data });
        }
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

    const baseRoleInstruction = isFamilyMode
      ? `Você é o Agente Financeiro Compartilhado da família "${safeFamilyName}" no NEXO FINANCE AI.`
      : `Você é o Assistente Financeiro oficial do NEXO FINANCE AI.`;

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

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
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
        userCategories
      );

      return res.status(200).json({ reply, suggestedTransactions });
    }

    // Standard text-only conversation
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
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
    const message = error instanceof Error ? error.message : 'Erro interno no servidor';
    console.error('Assistant API error:', message);

    if (message.includes('429') || message.includes('RESOURCE_EXHAUSTED')) {
      return res.status(429).json({
        error: 'Cota temporária da IA excedida. Tente novamente em alguns instantes.',
      });
    }

    return res.status(500).json({
      error: 'Falha ao processar sua solicitação com o arquivo. Tente novamente.',
    });
  }
}
