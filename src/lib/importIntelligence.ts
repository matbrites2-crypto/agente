import {
  Category,
  CategoryRule,
  CreditCard,
  SuggestedTransaction,
  Transaction,
  TransactionType,
} from '../types/finance';

export function normalizeMatchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractMerchantPattern(description: string): string {
  const withoutInstallments = description
    .replace(/\(\s*\d+\s*\/\s*\d+\s*\)/g, ' ')
    .replace(/\bparcela\s*\d+\s*(de|\/)\s*\d+\b/gi, ' ')
    .replace(/\b\d{2}\/\d{2}(\/\d{2,4})?\b/g, ' ');

  const cleaned = withoutInstallments
    .replace(/[*#@_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const words = cleaned
    .split(' ')
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !/^\d+$/.test(w));

  if (words.length === 0) {
    return description.trim().toLowerCase().slice(0, 40);
  }

  return words.slice(0, 2).join(' ').toLowerCase().slice(0, 40);
}

const BOLETO_KEYWORD_REGEX =
  /\b(boleto|boletos|linha digitavel|codigo de barras|guia de pagamento|darf|das|iptu|ipva|condominio|conta de luz|conta de agua|conta de gas|fatura de energia|fatura de agua)\b/;

export function isBoletoDescriptionOrNotes(description: string, notes?: string): boolean {
  const combined = normalizeMatchText(`${description || ''} ${notes || ''}`);
  if (!combined) return false;
  return BOLETO_KEYWORD_REGEX.test(combined);
}

export function isBoletoTransaction(tx: Transaction): boolean {
  if (tx.isInvoicePayment || tx.type !== 'expense' || tx.cardId) return false;
  if (tx.isBoleto) return true;
  return isBoletoDescriptionOrNotes(tx.description, tx.notes);
}

export function applyCategoryRulesToSuggestions(
  items: SuggestedTransaction[],
  rules: CategoryRule[],
  cards: CreditCard[],
  categories: Category[]
): SuggestedTransaction[] {
  if (items.length === 0) return items;

  const sortedRules = [...rules].sort(
    (a, b) => normalizeMatchText(b.pattern).length - normalizeMatchText(a.pattern).length
  );

  return items.map((item) => {
    if (item.saved) return item;
    const normDesc = normalizeMatchText(item.description);

    const matchedRule =
      normDesc && sortedRules.length > 0
        ? sortedRules.find((rule) => {
            if (rule.type !== item.type) return false;
            const normPattern = normalizeMatchText(rule.pattern);
            return normPattern.length >= 2 && normDesc.includes(normPattern);
          })
        : undefined;

    if (!matchedRule) {
      if (item.type === 'expense' && !item.cardId && !item.isBoleto) {
        if (isBoletoDescriptionOrNotes(item.description, item.notes)) {
          return { ...item, isBoleto: true };
        }
      }
      return item;
    }

    const validCategory = categories.find(
      (c) => c.id === matchedRule.categoryId && c.type === item.type
    );
    const validCard =
      item.type === 'expense' && matchedRule.cardId
        ? cards.find((c) => c.id === matchedRule.cardId)
        : undefined;

    const assignedCardId = item.cardId || validCard?.id || '';
    const detectedBoleto =
      item.type === 'expense' && !assignedCardId
        ? Boolean(item.isBoleto || isBoletoDescriptionOrNotes(item.description, item.notes))
        : false;

    const mergedTags = Array.from(
      new Set([
        ...(Array.isArray(item.tags) ? item.tags : []),
        ...(Array.isArray(matchedRule.tags) ? matchedRule.tags : []),
      ])
    ).slice(0, 10);

    return {
      ...item,
      ...(validCategory
        ? {
            categoryId: validCategory.id,
            categoryName: validCategory.name,
          }
        : {}),
      ...(validCard && !item.cardId
        ? {
            cardId: validCard.id,
            cardName: validCard.name,
          }
        : {}),
      ...(mergedTags.length > 0 ? { tags: mergedTags } : {}),
      isBoleto: detectedBoleto,
    };
  });
}

function parseISODateUTC(dateStr: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export interface DuplicateMatch {
  transactionId: string;
  description: string;
  date: string;
}

export function findDuplicateTransaction(
  candidate: {
    description: string;
    date: string;
    amountCents: number;
    type: TransactionType;
  },
  existingTransactions: Transaction[]
): DuplicateMatch | null {
  if (!candidate.amountCents || candidate.amountCents <= 0 || existingTransactions.length === 0) {
    return null;
  }

  const candidateTime = parseISODateUTC(candidate.date);
  const candidateNorm = normalizeMatchText(candidate.description);
  const candidateTokens = new Set(
    candidateNorm.split(' ').filter((token) => token.length >= 3)
  );

  for (const tx of existingTransactions) {
    if (tx.isInvoicePayment) continue;
    if (tx.type !== candidate.type) continue;
    if (tx.amountCents !== candidate.amountCents) continue;

    const txTime = parseISODateUTC(tx.date);
    if (candidateTime !== null && txTime !== null) {
      const diffDays = Math.abs(candidateTime - txTime) / 86_400_000;
      if (diffDays > 3) continue;
      if (diffDays === 0) {
        return {
          transactionId: tx.id,
          description: tx.description,
          date: tx.date,
        };
      }
    }

    const txNorm = normalizeMatchText(tx.description);
    if (!candidateNorm || !txNorm) continue;

    if (candidateNorm === txNorm || candidateNorm.includes(txNorm) || txNorm.includes(candidateNorm)) {
      return {
        transactionId: tx.id,
        description: tx.description,
        date: tx.date,
      };
    }

    const txTokens = txNorm.split(' ').filter((token) => token.length >= 3);
    const hasSharedToken = txTokens.some((token) => candidateTokens.has(token));
    if (hasSharedToken) {
      return {
        transactionId: tx.id,
        description: tx.description,
        date: tx.date,
      };
    }
  }

  return null;
}
