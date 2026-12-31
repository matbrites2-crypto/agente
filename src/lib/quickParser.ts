import { Category, CreditCard, TransactionType } from '../types/finance';
import { getTodaySaoPauloISO } from './formatters';

export interface ParsedQuickEntry {
  type: TransactionType;
  amountCents: number | null;
  description: string;
  date: string;
  categoryId?: string;
  cardId?: string;
  installments?: number;
}

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function shiftDateDays(baseISO: string, deltaDays: number): string {
  const [y, m, d] = baseISO.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate()
  ).padStart(2, '0')}`;
}

export function parseQuickEntry(
  rawText: string,
  categories: Category[],
  cards: CreditCard[]
): ParsedQuickEntry {
  const today = getTodaySaoPauloISO();
  const text = rawText.trim();
  const norm = normalize(text);

  // Detect transaction type
  const incomeHints = ['recebi', 'ganhei', 'salario', 'salário', 'freelance', 'freela', 'entrada', 'deposito', 'reembolso', 'rendimento'];
  const isIncome = incomeHints.some((w) => norm.includes(normalize(w)));
  const type: TransactionType = isIncome ? 'income' : 'expense';

  // Detect date
  let date = today;
  if (norm.includes('anteontem')) {
    date = shiftDateDays(today, -2);
  } else if (norm.includes('ontem')) {
    date = shiftDateDays(today, -1);
  } else if (norm.includes('amanha')) {
    date = shiftDateDays(today, 1);
  } else {
    const dmMatch = text.match(/\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?\b/);
    if (dmMatch) {
      const dd = Number(dmMatch[1]);
      const mm = Number(dmMatch[2]);
      const yyRaw = dmMatch[3] ? Number(dmMatch[3]) : Number(today.slice(0, 4));
      const yyyy = yyRaw < 100 ? 2000 + yyRaw : yyRaw;
      if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12) {
        date = `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      }
    }
  }

  // Detect installments (e.g. "em 3x", "3 parcelas", "10x")
  let installments: number | undefined;
  const instMatch = norm.match(/\b(?:em\s+)?(\d{1,2})\s*(?:x|vezes|parcelas)\b/);
  if (instMatch) {
    const n = Number(instMatch[1]);
    if (n >= 2 && n <= 48) {
      installments = n;
    }
  }

  // Detect amount (prefers R$ prefix or number with decimal, ignores installment number)
  let amountCents: number | null = null;
  const cleanedForAmount = text.replace(/\b(\d{1,2})\s*(?:x|vezes|parcelas)\b/gi, ' ');
  const amountMatches = cleanedForAmount.match(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})|\d+(?:[.,]\d{1,2})?)/gi);
  if (amountMatches && amountMatches.length > 0) {
    const prioritized = amountMatches.find((m) => /r\$|[.,]\d{1,2}/i.test(m)) || amountMatches[0];
    const numeric = prioritized
      .replace(/r\$/gi, '')
      .replace(/\s+/g, '')
      .replace(/\.(?=\d{3}(?:[.,]|$))/g, '')
      .replace(',', '.');
    const parsed = Number.parseFloat(numeric);
    if (Number.isFinite(parsed) && parsed > 0) {
      amountCents = Math.round(parsed * 100);
    }
  }

  // Detect card
  let matchedCard: CreditCard | undefined;
  for (const card of cards) {
    const cn = normalize(card.name);
    if (cn.length >= 2 && norm.includes(cn)) {
      matchedCard = card;
      break;
    }
  }

  // Detect category by name or common pt-BR keywords
  const availableCats = categories.filter((c) => c.type === type);
  let matchedCat: Category | undefined = availableCats.find((c) => {
    const cn = normalize(c.name);
    return cn.length >= 3 && norm.includes(cn);
  });

  if (!matchedCat) {
    const keywordMap: Array<[string[], string[]]> = [
      [['ifood', 'rappi', 'restaurante', 'almoco', 'jantar', 'pizza', 'lanche', 'cafe', 'padaria', 'mercado', 'supermercado', 'acai', 'delivery'], ['alimentacao', 'mercado', 'restaurante']],
      [['uber', '99', 'gasolina', 'combustivel', 'etanol', 'estacionamento', 'pedagio', 'onibus', 'metro'], ['transporte', 'combustivel']],
      [['farmacia', 'remedio', 'consulta', 'medico', 'dentista', 'exame', 'hospital'], ['saude']],
      [['cinema', 'netflix', 'spotify', 'show', 'bar', 'viagem', 'hotel', 'jogo'], ['lazer', 'assinatura', 'viagem']],
      [['aluguel', 'condominio', 'luz', 'energia', 'agua', 'internet', 'iptu'], ['moradia', 'casa', 'contas']],
      [['curso', 'faculdade', 'escola', 'livro', 'udemy'], ['educacao']],
      [['seguro', 'porto', 'azul'], ['seguro']],
      [['salario', 'holerite', 'pagamento'], ['salario']],
      [['freela', 'freelance', 'projeto'], ['freela', 'renda extra']],
    ];
    for (const [triggers, targets] of keywordMap) {
      if (triggers.some((t) => norm.includes(t))) {
        matchedCat = availableCats.find((c) =>
          targets.some((tg) => normalize(c.name).includes(tg))
        );
        if (matchedCat) break;
      }
    }
  }

  // Build clean description
  let desc = text
    .replace(/\b(?:gastei|paguei|comprei|recebi|ganhei|lancar|lançar|hoje|ontem|anteontem|amanha|amanhã)\b/gi, ' ')
    .replace(/\b(?:em\s+)?\d{1,2}\s*(?:x|vezes|parcelas)\b/gi, ' ')
    .replace(/(?:r\$\s*)?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})|\d+(?:[.,]\d{1,2})?/gi, ' ')
    .replace(/\b(?:no|na|nos|nas|de|do|da|dos|das|em|com|por|para|reais|real|cartao|cartão|credito|crédito|debito|débito|pix)\b/gi, ' ');

  if (matchedCard) {
    desc = desc.replace(new RegExp(matchedCard.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ');
  }

  desc = desc.replace(/\s+/g, ' ').trim();
  if (!desc) {
    desc = text.slice(0, 60);
  } else {
    desc = desc.charAt(0).toUpperCase() + desc.slice(1);
  }

  return {
    type,
    amountCents,
    description: desc.slice(0, 100),
    date,
    categoryId: matchedCat?.id,
    cardId: type === 'expense' ? matchedCard?.id : undefined,
    installments,
  };
}
