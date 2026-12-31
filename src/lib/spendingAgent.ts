import {
  AppTab,
  Category,
  CreditCard,
  FinancialContextForAI,
  RecurringTransaction,
  SpendingGroupPreference,
  Transaction,
} from '../types/finance';
import {
  computeCategoryBudgets,
  computeInvoicesAndBoletosSummary,
} from './analytics';
import {
  formatCurrencyBRL,
  getCurrentMonthYearSaoPaulo,
  getTodaySaoPauloISO,
} from './formatters';

export type SpendingGroup = 'essencial' | 'nao_essencial' | 'outros';

export interface SpendingGroupSummary {
  essentialsCents: number;
  discretionaryCents: number;
  otherCents: number;
  totalExpenseCents: number;
  essentialsSharePct: number;
  discretionarySharePct: number;
  otherSharePct: number;
}

export interface Rule503020Breakdown {
  hasIncome: boolean;
  incomeCents: number;
  essentialsCents: number;
  essentialsPct: number;
  essentialsTargetCents: number;
  discretionaryCents: number;
  discretionaryPct: number;
  discretionaryTargetCents: number;
  otherCents: number;
  otherPct: number;
  savingsCents: number;
  savingsPct: number;
  savingsTargetCents: number;
}

export interface MerchantLeak {
  key: string;
  label: string;
  group: SpendingGroup;
  categoryName: string;
  count: number;
  totalCents: number;
  avgTicketCents: number;
}

export interface CategorySpike {
  categoryId: string;
  categoryName: string;
  currentCents: number;
  prevCents: number;
  deltaCents: number;
  deltaPct: number | null;
}

export interface DiscretionaryRecurringItem {
  id: string;
  description: string;
  categoryName: string;
  amountCents: number;
  dayOfMonth: number;
}

export interface CutRecommendation {
  id: string;
  title: string;
  reason: string;
  monthlySavingsCents: number;
  severity: 'high' | 'medium' | 'low';
  actionLabel: string;
  actionTab: AppTab;
  aiPrompt: string;
  suggestedLimit?: {
    categoryId: string;
    categoryName: string;
    limitCents: number;
  };
}

export interface SpendingPaceSummary {
  status: 'ok' | 'fast';
  dayOfMonth: number;
  daysInMonth: number;
  monthProgressPct: number;
  spentIncomePct: number;
  message: string;
}

export interface SpendingDiagnosticReport {
  hasData: boolean;
  monthIncomeCents: number;
  monthExpenseCents: number;
  monthResultCents: number;
  prevMonthExpenseCents: number;
  expenseGroups: SpendingGroupSummary;
  rule503020: Rule503020Breakdown;
  merchantLeaks: MerchantLeak[];
  categorySpikes: CategorySpike[];
  discretionaryRecurrings: DiscretionaryRecurringItem[];
  recommendations: CutRecommendation[];
  totalPotentialMonthlySavingsCents: number;
  projectedResultAfterCutsCents: number;
  projectedSavingsRateAfterCutsPct: number;
  headlineText: string;
  biggestLeakSummary: string;
  paceSummary?: SpendingPaceSummary;
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const DISCRETIONARY_DESC_KEYWORDS = [
  'ifood',
  'i food',
  'rappi',
  'uber eats',
  'ubereats',
  'ze delivery',
  'aiqfome',
  'delivery',
  'restaurante',
  'pizzaria',
  'pizza',
  'hamburguer',
  'burger',
  'mc donald',
  'mcdonald',
  'burger king',
  'outback',
  'starbucks',
  'cafeteria',
  'cafe ',
  'padaria',
  'acai',
  'sorvete',
  'gelato',
  'bar ',
  'choperia',
  'cerveja',
  'pub ',
  'balada',
  'show ',
  'cinema',
  'ingresso',
  'teatro',
  'netflix',
  'spotify',
  'disney',
  'hbo',
  'max ',
  'prime video',
  'amazon prime',
  'globoplay',
  'youtube premium',
  'deezer',
  'crunchyroll',
  'apple tv',
  'paramount',
  'twitch',
  'steam',
  'playstation',
  'psn',
  'xbox',
  'nintendo',
  'riot',
  'game',
  'aposta',
  'bet',
  'loteria',
  'shein',
  'shopee',
  'aliexpress',
  'zara',
  'renner',
  'riachuelo',
  'c&a',
  'cea ',
  'shopping',
  'boutique',
  'perfum',
  'sephora',
  'boticario',
  'natura',
  'salao',
  'barbearia',
  'manicure',
  'estetica',
  'uber ',
  '99app',
  '99 pop',
  '99pop',
  'cabify',
  'indrive',
  'hotel',
  'airbnb',
  'booking',
  'cvc',
  'decolar',
  'viagem',
  'presente',
  'floricultura',
  'assinatura',
  'clube ',
  'mercadolivre',
  'mercado livre',
  'magalu',
  'magazine luiza',
  'apple.com',
  'google play',
  'app store',
];

const ESSENTIAL_DESC_KEYWORDS = [
  'supermercado',
  'hipermercado',
  'atacadao',
  'assai',
  'carrefour',
  'pao de acucar',
  'extra mercado',
  'hortifruti',
  'sacolao',
  'feira',
  'acougue',
  'aluguel',
  'condominio',
  'iptu',
  'ipva',
  'energia',
  'enel',
  'cemig',
  'copel',
  'cpfl',
  'celesc',
  'light ',
  'luz ',
  'agua ',
  'sabesp',
  'sanepar',
  'copasa',
  'embasa',
  'gas ',
  'comgas',
  'ultragaz',
  'internet',
  'vivo ',
  'claro ',
  'tim ',
  'oi fibra',
  'net ',
  'telefone',
  'celular',
  'farmacia',
  'drogaria',
  'droga raia',
  'drogasil',
  'pague menos',
  'panvel',
  'medico',
  'consulta',
  'exame',
  'laboratorio',
  'hospital',
  'dentista',
  'odonto',
  'plano de saude',
  'unimed',
  'amil',
  'bradesco saude',
  'sulamerica',
  'hapvida',
  'escola',
  'faculdade',
  'universidade',
  'mensalidade',
  'creche',
  'material escolar',
  'combustivel',
  'gasolina',
  'etanol',
  'diesel',
  'posto ',
  'shell',
  'ipiranga',
  'petrobras',
  'pedagio',
  'sem parar',
  'veloe',
  'estacionamento',
  'onibus',
  'metro',
  'bilhete unico',
  'seguro auto',
  'seguro residencial',
  'oficina',
  'mecanico',
  'darf',
  'das ',
  'inss',
  'irpf',
  'imposto',
  'financiamento',
  'pensao',
  'emprestimo',
  'fatura energia',
  'conta de luz',
  'conta de agua',
];

const DISCRETIONARY_CATEGORY_KEYWORDS = [
  'lazer',
  'entretenimento',
  'restaurante',
  'delivery',
  'bar',
  'viagem',
  'compras',
  'vestuario',
  'roupa',
  'moda',
  'beleza',
  'estetica',
  'assinatura',
  'streaming',
  'hobby',
  'presente',
  'supérfluo',
  'superfluo',
  'estilo de vida',
  'jogos',
  'diversao',
  'academia',
];

const ESSENTIAL_CATEGORY_KEYWORDS = [
  'moradia',
  'casa',
  'habitacao',
  'aluguel',
  'condominio',
  'saude',
  'farmacia',
  'medico',
  'educacao',
  'escola',
  'faculdade',
  'supermercado',
  'mercado',
  'contas',
  'utilidades',
  'energia',
  'agua',
  'internet',
  'telefone',
  'imposto',
  'tributo',
  'transporte',
  'combustivel',
  'seguro',
  'divida',
  'financiamento',
  'familia',
  'filho',
  'pet',
];

function includesAny(haystack: string, keywords: string[]): boolean {
  const padded = ` ${haystack} `;
  return keywords.some((kw) => padded.includes(kw));
}

export function classifyExpenseSpendingGroup(
  description: string,
  categoryName: string,
  notes?: string,
  txOverride?: SpendingGroupPreference,
  categoryOverride?: SpendingGroupPreference
): SpendingGroup {
  if (txOverride === 'essencial' || txOverride === 'nao_essencial') {
    return txOverride;
  }
  if (categoryOverride === 'essencial' || categoryOverride === 'nao_essencial') {
    return categoryOverride;
  }

  const descNorm = normalizeText(`${description} ${notes || ''}`);
  const catNorm = normalizeText(categoryName);

  // Description takes precedence for mixed categories like "Alimentação" (supermercado vs. iFood)
  if (includesAny(descNorm, DISCRETIONARY_DESC_KEYWORDS)) {
    return 'nao_essencial';
  }
  if (includesAny(descNorm, ESSENTIAL_DESC_KEYWORDS)) {
    return 'essencial';
  }

  // Exact neutral/generic category "Alimentação" defaults to essential unless merchant says otherwise
  if (catNorm.includes('alimenta')) {
    return 'essencial';
  }

  if (includesAny(catNorm, DISCRETIONARY_CATEGORY_KEYWORDS)) {
    return 'nao_essencial';
  }
  if (includesAny(catNorm, ESSENTIAL_CATEGORY_KEYWORDS)) {
    return 'essencial';
  }

  return 'outros';
}

function normalizeMerchantKey(description: string): { key: string; label: string } {
  const cleanedLabel = description
    .replace(/\bparc(?:ela)?\.?\s*\d+\s*(?:\/|de)\s*\d+\b/gi, '')
    .replace(/\(\s*\d+\s*\/\s*\d+\s*\)/g, '')
    .replace(/\b\d+\s*\/\s*\d+\b/g, '')
    .replace(/\s+\d{4,}$/g, '')
    .replace(/[-–•*]+\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const label = cleanedLabel || description.trim() || 'Despesa';
  const key = normalizeText(label).replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
  return { key: key || 'despesa', label };
}

function toMonthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function getPreviousMonth(year: number, month: number): { year: number; month: number } {
  if (month === 1) return { year: year - 1, month: 12 };
  return { year, month: month - 1 };
}

function roundToReaisCents(cents: number): number {
  return Math.max(0, Math.round(cents / 100) * 100);
}

export function computeSpendingDiagnostic(
  transactions: Transaction[],
  categories: Category[],
  cards: CreditCard[],
  recurringTransactions: RecurringTransaction[],
  selectedMonth: number,
  selectedYear: number
): SpendingDiagnosticReport {
  const selectedKey = toMonthKey(selectedYear, selectedMonth);
  const prev = getPreviousMonth(selectedYear, selectedMonth);
  const prevKey = toMonthKey(prev.year, prev.month);

  const categoryNameById = new Map<string, string>();
  const categoryGroupById = new Map<string, SpendingGroupPreference | undefined>();
  for (const cat of categories) {
    categoryNameById.set(cat.id, cat.name);
    categoryGroupById.set(cat.id, cat.spendingGroup);
  }

  let monthIncomeCents = 0;
  let monthExpenseCents = 0;
  let prevMonthExpenseCents = 0;

  let essentialsCents = 0;
  let discretionaryCents = 0;
  let otherCents = 0;

  const currCatMap = new Map<string, { name: string; totalCents: number }>();
  const discretionaryCatTotals = new Map<string, { name: string; totalCents: number }>();
  const prevCatMap = new Map<string, number>();
  const merchantMap = new Map<string, MerchantLeak>();

  for (const tx of transactions) {
    if (tx.isInvoicePayment || tx.isTransfer) continue;
    const mKey = tx.date.slice(0, 7);

    if (mKey === selectedKey) {
      if (tx.type === 'income') {
        monthIncomeCents += tx.amountCents;
      } else {
        monthExpenseCents += tx.amountCents;
        const catName = categoryNameById.get(tx.categoryId) || tx.categoryName || 'Outros';
        const catOverride = categoryGroupById.get(tx.categoryId);
        const group = classifyExpenseSpendingGroup(
          tx.description,
          catName,
          tx.notes,
          tx.spendingGroup,
          catOverride
        );

        if (group === 'essencial') essentialsCents += tx.amountCents;
        else if (group === 'nao_essencial') {
          discretionaryCents += tx.amountCents;
          const dEntry = discretionaryCatTotals.get(tx.categoryId) || {
            name: catName,
            totalCents: 0,
          };
          dEntry.totalCents += tx.amountCents;
          discretionaryCatTotals.set(tx.categoryId, dEntry);
        } else otherCents += tx.amountCents;

        const existingCat = currCatMap.get(tx.categoryId) || { name: catName, totalCents: 0 };
        existingCat.totalCents += tx.amountCents;
        currCatMap.set(tx.categoryId, existingCat);

        const { key, label } = normalizeMerchantKey(tx.description);
        const existingMerchant = merchantMap.get(key) || {
          key,
          label,
          group,
          categoryName: catName,
          count: 0,
          totalCents: 0,
          avgTicketCents: 0,
        };
        existingMerchant.count += 1;
        existingMerchant.totalCents += tx.amountCents;
        existingMerchant.avgTicketCents = Math.round(
          existingMerchant.totalCents / existingMerchant.count
        );
        merchantMap.set(key, existingMerchant);
      }
    } else if (mKey === prevKey && tx.type === 'expense') {
      prevMonthExpenseCents += tx.amountCents;
      prevCatMap.set(tx.categoryId, (prevCatMap.get(tx.categoryId) ?? 0) + tx.amountCents);
    }
  }

  const hasData = monthIncomeCents > 0 || monthExpenseCents > 0;
  const monthResultCents = monthIncomeCents - monthExpenseCents;

  const expenseGroups: SpendingGroupSummary = {
    essentialsCents,
    discretionaryCents,
    otherCents,
    totalExpenseCents: monthExpenseCents,
    essentialsSharePct:
      monthExpenseCents > 0 ? Math.round((essentialsCents / monthExpenseCents) * 1000) / 10 : 0,
    discretionarySharePct:
      monthExpenseCents > 0 ? Math.round((discretionaryCents / monthExpenseCents) * 1000) / 10 : 0,
    otherSharePct:
      monthExpenseCents > 0 ? Math.round((otherCents / monthExpenseCents) * 1000) / 10 : 0,
  };

  const hasIncome = monthIncomeCents > 0;
  const baseForPct = hasIncome ? monthIncomeCents : monthExpenseCents;

  const rule503020: Rule503020Breakdown = {
    hasIncome,
    incomeCents: monthIncomeCents,
    essentialsCents,
    essentialsPct: baseForPct > 0 ? Math.round((essentialsCents / baseForPct) * 1000) / 10 : 0,
    essentialsTargetCents: hasIncome ? Math.round(monthIncomeCents * 0.5) : 0,
    discretionaryCents,
    discretionaryPct:
      baseForPct > 0 ? Math.round((discretionaryCents / baseForPct) * 1000) / 10 : 0,
    discretionaryTargetCents: hasIncome ? Math.round(monthIncomeCents * 0.3) : 0,
    otherCents,
    otherPct: baseForPct > 0 ? Math.round((otherCents / baseForPct) * 1000) / 10 : 0,
    savingsCents: monthResultCents,
    savingsPct: hasIncome ? Math.round((monthResultCents / monthIncomeCents) * 1000) / 10 : 0,
    savingsTargetCents: hasIncome ? Math.round(monthIncomeCents * 0.2) : 0,
  };

  // Repeated purchases / top merchant leaks
  const allMerchants = Array.from(merchantMap.values());
  const merchantLeaks = allMerchants
    .filter((m) => m.count >= 2 || (m.group === 'nao_essencial' && m.totalCents >= 10000))
    .sort((a, b) => {
      const aScore = (a.count >= 2 ? 1 : 0) * 1000000 + (a.group === 'nao_essencial' ? 500000 : 0) + a.totalCents;
      const bScore = (b.count >= 2 ? 1 : 0) * 1000000 + (b.group === 'nao_essencial' ? 500000 : 0) + b.totalCents;
      return bScore - aScore;
    })
    .slice(0, 6);

  // Month-over-month category spikes
  const categorySpikes: CategorySpike[] = [];
  for (const [categoryId, curr] of currCatMap.entries()) {
    const prevVal = prevCatMap.get(categoryId) ?? 0;
    const deltaCents = curr.totalCents - prevVal;
    if (prevVal > 0 && deltaCents >= 5000) {
      const deltaPct = Math.round((deltaCents / prevVal) * 1000) / 10;
      if (deltaPct >= 15 || deltaCents >= 20000) {
        categorySpikes.push({
          categoryId,
          categoryName: curr.name,
          currentCents: curr.totalCents,
          prevCents: prevVal,
          deltaCents,
          deltaPct,
        });
      }
    }
  }
  categorySpikes.sort((a, b) => b.deltaCents - a.deltaCents);

  // Active discretionary recurring items (subscriptions & optional fixed expenses)
  const discretionaryRecurrings: DiscretionaryRecurringItem[] = recurringTransactions
    .filter((r) => {
      if (!r.active || r.type !== 'expense') return false;
      const catName = categoryNameById.get(r.categoryId) || r.categoryName || '';
      const catOverride = categoryGroupById.get(r.categoryId);
      return (
        classifyExpenseSpendingGroup(r.description, catName, r.notes, undefined, catOverride) ===
        'nao_essencial'
      );
    })
    .map((r) => ({
      id: r.id,
      description: r.description,
      categoryName: categoryNameById.get(r.categoryId) || r.categoryName || 'Outros',
      amountCents: r.amountCents,
      dayOfMonth: r.dayOfMonth,
    }))
    .sort((a, b) => b.amountCents - a.amountCents);

  const budgets = computeCategoryBudgets(categories, transactions, selectedMonth, selectedYear);
  const invoicesSummary = computeInvoicesAndBoletosSummary(
    transactions,
    cards,
    selectedMonth,
    selectedYear
  );

  const recommendations: CutRecommendation[] = [];

  // 1. Overdue boletos (prevents interest/fines)
  if (invoicesSummary.boletosOverdueCount > 0) {
    recommendations.push({
      id: 'rec-overdue-boletos',
      title: `Evite juros regularizando ${invoicesSummary.boletosOverdueCount} ${
        invoicesSummary.boletosOverdueCount === 1 ? 'boleto vencido' : 'boletos vencidos'
      }`,
      reason: `Há ${formatCurrencyBRL(
        invoicesSummary.boletosOverdueCents
      )} em atraso. Pagar ou renegociar primeiro corta multas e juros imediatos.`,
      monthlySavingsCents: 0,
      severity: 'high',
      actionLabel: 'Abrir Faturas',
      actionTab: 'cards',
      aiPrompt: `Tenho ${invoicesSummary.boletosOverdueCount} boletos vencidos somando ${formatCurrencyBRL(
        invoicesSummary.boletosOverdueCents
      )}. Monte uma ordem de prioridade para eu quitar sem gerar mais juros neste mês.`,
    });
  }

  // 2. Exceeded budgets
  const exceededBudgets = budgets.filter((b) => b.status === 'exceeded').slice(0, 2);
  for (const b of exceededBudgets) {
    const excessCents = Math.max(0, b.spentCents - b.limitCents);
    recommendations.push({
      id: `rec-budget-${b.categoryId}`,
      title: `Cortar excesso em ${b.categoryName}`,
      reason: `Gasto atual de ${formatCurrencyBRL(b.spentCents)} superou o teto mensal de ${formatCurrencyBRL(
        b.limitCents
      )} (${b.percentage.toFixed(0)}%).`,
      monthlySavingsCents: roundToReaisCents(excessCents),
      severity: 'high',
      actionLabel: 'Ver teto',
      actionTab: 'categories',
      aiPrompt: `Minha categoria ${b.categoryName} estourou o orçamento em ${formatCurrencyBRL(
        excessCents
      )}. Analise meus lançamentos dessa categoria e diga exatamente o que cortar ou substituir.`,
    });
  }

  // 3. Biggest MoM category spike (skip if already recommended via exceeded budget)
  const exceededCatIds = new Set(exceededBudgets.map((b) => b.categoryId));
  const topSpike = categorySpikes.find((s) => !exceededCatIds.has(s.categoryId));
  if (topSpike) {
    const spikeTargetLimit = roundToReaisCents(Math.max(5000, topSpike.prevCents));
    recommendations.push({
      id: `rec-spike-${topSpike.categoryId}`,
      title: `Reverter alta em ${topSpike.categoryName}`,
      reason: `Subiu de ${formatCurrencyBRL(topSpike.prevCents)} para ${formatCurrencyBRL(
        topSpike.currentCents
      )} (+${topSpike.deltaPct?.toFixed(0) ?? 0}% vs. mês anterior).`,
      monthlySavingsCents: roundToReaisCents(topSpike.deltaCents),
      severity: topSpike.deltaCents >= 30000 ? 'high' : 'medium',
      actionLabel: 'Ver gastos',
      actionTab: 'transactions',
      aiPrompt: `Meus gastos em ${topSpike.categoryName} subiram ${formatCurrencyBRL(
        topSpike.deltaCents
      )} em relação ao mês passado. O que pode estar puxando esse aumento e como volto ao patamar anterior?`,
      suggestedLimit: {
        categoryId: topSpike.categoryId,
        categoryName: topSpike.categoryName,
        limitCents: spikeTargetLimit,
      },
    });
  }

  // Pick largest discretionary category for optional 1-click ceiling suggestion
  const topDiscretionaryCat = Array.from(discretionaryCatTotals.entries()).sort(
    (a, b) => b[1].totalCents - a[1].totalCents
  )[0];

  // 4. Discretionary spending above 30% rule (or starter 25% cut when income isn't recorded)
  if (hasIncome && discretionaryCents > rule503020.discretionaryTargetCents + 5000) {
    const excessDiscretionary = discretionaryCents - rule503020.discretionaryTargetCents;
    const suggestedLimit =
      topDiscretionaryCat && topDiscretionaryCat[1].totalCents >= 10000
        ? {
            categoryId: topDiscretionaryCat[0],
            categoryName: topDiscretionaryCat[1].name,
            limitCents: roundToReaisCents(
              Math.max(
                5000,
                topDiscretionaryCat[1].totalCents - Math.min(excessDiscretionary, topDiscretionaryCat[1].totalCents * 0.4)
              )
            ),
          }
        : undefined;

    recommendations.push({
      id: 'rec-discretionary-30',
      title: 'Reduzir gastos de estilo de vida para 30% da renda',
      reason: `Despesas não essenciais somam ${formatCurrencyBRL(
        discretionaryCents
      )} (${rule503020.discretionaryPct.toFixed(0)}% da renda), acima da referência de ${formatCurrencyBRL(
        rule503020.discretionaryTargetCents
      )}.`,
      monthlySavingsCents: roundToReaisCents(excessDiscretionary),
      severity: rule503020.discretionaryPct >= 40 ? 'high' : 'medium',
      actionLabel: 'Analisar com IA',
      actionTab: 'assistant',
      aiPrompt: `Meus gastos não essenciais estão em ${formatCurrencyBRL(
        discretionaryCents
      )} (${rule503020.discretionaryPct.toFixed(
        1
      )}% da minha renda). Monte um plano realista para trazer esse grupo para 30% (${formatCurrencyBRL(
        rule503020.discretionaryTargetCents
      )}).`,
      suggestedLimit,
    });
  } else if (!hasIncome && discretionaryCents >= 20000) {
    const suggestedCut = roundToReaisCents(discretionaryCents * 0.25);
    const suggestedLimit =
      topDiscretionaryCat && topDiscretionaryCat[1].totalCents >= 10000
        ? {
            categoryId: topDiscretionaryCat[0],
            categoryName: topDiscretionaryCat[1].name,
            limitCents: roundToReaisCents(
              Math.max(5000, topDiscretionaryCat[1].totalCents * 0.75)
            ),
          }
        : undefined;

    recommendations.push({
      id: 'rec-discretionary-pct',
      title: 'Enxugar 25% dos gastos não essenciais',
      reason: `Gastos opcionais somam ${formatCurrencyBRL(
        discretionaryCents
      )} (${expenseGroups.discretionarySharePct.toFixed(0)}% das despesas do mês).`,
      monthlySavingsCents: suggestedCut,
      severity: 'medium',
      actionLabel: 'Analisar com IA',
      actionTab: 'assistant',
      aiPrompt: `Quero reduzir em 25% meus gastos não essenciais (${formatCurrencyBRL(
        discretionaryCents
      )} neste mês). Quais itens devo cortar primeiro sem prejudicar o essencial?`,
      suggestedLimit,
    });
  }

  // 5. Repeated discretionary merchant leak (3+ times or high repeated total)
  const topRepeatedLeak = merchantLeaks.find(
    (m) => m.count >= 2 && m.group === 'nao_essencial' && m.totalCents >= 8000
  );
  if (topRepeatedLeak) {
    const trimSavings = roundToReaisCents(topRepeatedLeak.totalCents * 0.5);
    recommendations.push({
      id: `rec-leak-${topRepeatedLeak.key}`,
      title: `Diminuir compras repetidas em ${topRepeatedLeak.label}`,
      reason: `${topRepeatedLeak.count}x neste mês somando ${formatCurrencyBRL(
        topRepeatedLeak.totalCents
      )} (ticket médio de ${formatCurrencyBRL(
        topRepeatedLeak.avgTicketCents
      )}). Cortar metade já alivia o orçamento.`,
      monthlySavingsCents: trimSavings,
      severity: topRepeatedLeak.totalCents >= 25000 ? 'medium' : 'low',
      actionLabel: 'Ver lançamentos',
      actionTab: 'transactions',
      aiPrompt: `Gastei ${topRepeatedLeak.count} vezes em "${topRepeatedLeak.label}" totalizando ${formatCurrencyBRL(
        topRepeatedLeak.totalCents
      )} neste mês. Sugira hábitos e metas práticas para reduzir esse gasto pela metade.`,
    });
  }

  // 6. Active non-essential recurring subscriptions
  if (discretionaryRecurrings.length > 0) {
    const totalSubCents = discretionaryRecurrings.reduce((sum, r) => sum + r.amountCents, 0);
    const previewNames = discretionaryRecurrings
      .slice(0, 3)
      .map((r) => r.description)
      .join(', ');
    recommendations.push({
      id: 'rec-subscriptions',
      title: `Revisar ${discretionaryRecurrings.length} ${
        discretionaryRecurrings.length === 1
          ? 'assinatura ou gasto fixo opcional'
          : 'assinaturas e gastos fixos opcionais'
      }`,
      reason: `${previewNames}${
        discretionaryRecurrings.length > 3 ? '...' : ''
      } somam ${formatCurrencyBRL(totalSubCents)}/mês. Cancelar ou pausar o que pouco usa gera economia automática.`,
      monthlySavingsCents: roundToReaisCents(totalSubCents * 0.5),
      severity: totalSubCents >= 20000 ? 'medium' : 'low',
      actionLabel: 'Ver recorrentes',
      actionTab: 'transactions',
      aiPrompt: `Tenho estas despesas fixas opcionais ativas: ${discretionaryRecurrings
        .map((r) => `${r.description} (${formatCurrencyBRL(r.amountCents)})`)
        .join(', ')}. Me ajude a avaliar quais vale manter, trocar de plano ou cancelar.`,
    });
  }

  // 7. Fallback recommendation when savings rate is below 20% and list is short
  if (
    hasIncome &&
    monthResultCents < rule503020.savingsTargetCents &&
    recommendations.length < 3
  ) {
    const shortfall = Math.max(0, rule503020.savingsTargetCents - monthResultCents);
    recommendations.push({
      id: 'rec-savings-gap',
      title: 'Criar margem para poupar 20% da renda',
      reason: `Faltam ${formatCurrencyBRL(
        shortfall
      )} para atingir a meta saudável de ${formatCurrencyBRL(
        rule503020.savingsTargetCents
      )} neste mês.`,
      monthlySavingsCents: roundToReaisCents(shortfall),
      severity: monthResultCents < 0 ? 'high' : 'medium',
      actionLabel: 'Montar plano na IA',
      actionTab: 'assistant',
      aiPrompt: `Quero chegar a uma taxa de poupança de 20% da minha renda (${formatCurrencyBRL(
        rule503020.savingsTargetCents
      )}/mês), mas faltam ${formatCurrencyBRL(
        shortfall
      )}. Monte um plano de cortes realista olhando meus gastos atuais.`,
    });
  }

  // Order by severity then estimated savings
  const severityRank: Record<CutRecommendation['severity'], number> = {
    high: 0,
    medium: 1,
    low: 2,
  };
  const finalRecs = recommendations
    .sort((a, b) => {
      if (severityRank[a.severity] !== severityRank[b.severity]) {
        return severityRank[a.severity] - severityRank[b.severity];
      }
      return b.monthlySavingsCents - a.monthlySavingsCents;
    })
    .slice(0, 6);

  // Conservative deduplicated monthly savings estimate:
  // Sum the non-zero suggestions capped at 100% of discretionary + exceeded/spike or 40% of total expenses
  const rawSavingsSum = finalRecs.reduce((sum, r) => sum + r.monthlySavingsCents, 0);
  const realisticCap =
    discretionaryCents > 0
      ? Math.max(
          discretionaryCents,
          Math.round(monthExpenseCents * 0.35)
        )
      : Math.round(monthExpenseCents * 0.3);
  const totalPotentialMonthlySavingsCents = hasData
    ? Math.min(rawSavingsSum, realisticCap)
    : 0;

  const projectedResultAfterCutsCents = monthResultCents + totalPotentialMonthlySavingsCents;
  const projectedSavingsRateAfterCutsPct = hasIncome
    ? Math.round((projectedResultAfterCutsCents / monthIncomeCents) * 1000) / 10
    : 0;

  let headlineText =
    'Registre suas receitas e despesas do mês para que o agente identifique onde cortar gastos e aumentar sua poupança.';
  if (hasData) {
    if (monthResultCents < 0) {
      headlineText = `Atenção: seus gastos superaram a renda em ${formatCurrencyBRL(
        Math.abs(monthResultCents)
      )}. Aplicando os cortes abaixo, você pode recuperar cerca de ${formatCurrencyBRL(
        totalPotentialMonthlySavingsCents
      )}/mês.`;
    } else if (hasIncome && rule503020.savingsPct < 20 && totalPotentialMonthlySavingsCents > 0) {
      headlineText = `Você encontrou cerca de ${formatCurrencyBRL(
        totalPotentialMonthlySavingsCents
      )}/mês em cortes possíveis, elevando sua poupança estimada para ${projectedSavingsRateAfterCutsPct
        .toFixed(1)
        .replace('.', ',')}% da renda.`;
    } else if (hasIncome && rule503020.savingsPct >= 20) {
      headlineText =
        totalPotentialMonthlySavingsCents > 0
          ? `Sua saúde financeira está equilibrada (${rule503020.savingsPct
              .toFixed(1)
              .replace('.', ',')}% poupado). Ainda há até ${formatCurrencyBRL(
              totalPotentialMonthlySavingsCents
            )}/mês em otimizações opcionais.`
          : `Ótimo ritmo: você está poupando ${rule503020.savingsPct
              .toFixed(1)
              .replace('.', ',')}% da renda sem alertas relevantes de corte neste mês.`;
    } else if (totalPotentialMonthlySavingsCents > 0) {
      headlineText = `Identificamos até ${formatCurrencyBRL(
        totalPotentialMonthlySavingsCents
      )}/mês em oportunidades de corte com base nas suas despesas do período.`;
    } else {
      headlineText =
        'Despesas registradas sem padrões críticos de repetição ou alta brusca neste período.';
    }
  }

  let biggestLeakSummary = 'Sem gastos repetidos relevantes identificados neste mês.';
  if (topRepeatedLeak) {
    biggestLeakSummary = `${topRepeatedLeak.label}: ${topRepeatedLeak.count}x no mês (${formatCurrencyBRL(
      topRepeatedLeak.totalCents
    )}).`;
  } else if (topSpike) {
    biggestLeakSummary = `Maior alta: ${topSpike.categoryName} (+${formatCurrencyBRL(
      topSpike.deltaCents
    )} vs. mês anterior).`;
  }

  const currentPeriod = getCurrentMonthYearSaoPaulo();
  const currentMonthKey = toMonthKey(currentPeriod.year, currentPeriod.month);
  let paceSummary: SpendingPaceSummary | undefined;
  if (selectedKey === currentMonthKey && hasIncome && monthExpenseCents > 0) {
    const todayDay = Number(getTodaySaoPauloISO().slice(8, 10));
    const daysInMonth = new Date(currentPeriod.year, currentPeriod.month, 0).getDate();
    const monthProgressPct = Math.round((todayDay / daysInMonth) * 100);
    const spentIncomePct = Math.round((monthExpenseCents / monthIncomeCents) * 100);
    const isFast =
      todayDay >= 5 && spentIncomePct >= 65 && spentIncomePct >= monthProgressPct + 25;
    paceSummary = {
      status: isFast ? 'fast' : 'ok',
      dayOfMonth: todayDay,
      daysInMonth,
      monthProgressPct,
      spentIncomePct,
      message: isFast
        ? `Ritmo acelerado: ${spentIncomePct}% da renda usada no dia ${todayDay} de ${daysInMonth}.`
        : `Ritmo do mês: ${spentIncomePct}% da renda usada até o dia ${todayDay} de ${daysInMonth}.`,
    };
  }

  return {
    hasData,
    monthIncomeCents,
    monthExpenseCents,
    monthResultCents,
    prevMonthExpenseCents,
    expenseGroups,
    rule503020,
    merchantLeaks,
    categorySpikes,
    discretionaryRecurrings,
    recommendations: finalRecs,
    totalPotentialMonthlySavingsCents,
    projectedResultAfterCutsCents,
    projectedSavingsRateAfterCutsPct,
    headlineText,
    biggestLeakSummary,
    paceSummary,
  };
}

export function buildSpendingDiagnosticForAI(
  diagnostic: SpendingDiagnosticReport
): NonNullable<FinancialContextForAI['diagnosticoCortes']> {
  const fmtPct = (v: number) => `${v.toFixed(1).replace('.', ',')}%`;
  return {
    gastosEssenciais: formatCurrencyBRL(diagnostic.expenseGroups.essentialsCents),
    gastosNaoEssenciais: formatCurrencyBRL(diagnostic.expenseGroups.discretionaryCents),
    gastosNaoClassificados: formatCurrencyBRL(diagnostic.expenseGroups.otherCents),
    distribuicao503020: {
      essenciaisPctDaRenda: fmtPct(diagnostic.rule503020.essentialsPct),
      estiloVidaPctDaRenda: fmtPct(diagnostic.rule503020.discretionaryPct),
      poupancaPctDaRenda: fmtPct(diagnostic.rule503020.savingsPct),
      metaEssenciais50: formatCurrencyBRL(diagnostic.rule503020.essentialsTargetCents),
      metaEstiloVida30: formatCurrencyBRL(diagnostic.rule503020.discretionaryTargetCents),
      metaPoupanca20: formatCurrencyBRL(diagnostic.rule503020.savingsTargetCents),
    },
    economiaPotencialMensalEstimada: formatCurrencyBRL(
      diagnostic.totalPotentialMonthlySavingsCents
    ),
    resultadoProjetadoAposCortes: formatCurrencyBRL(diagnostic.projectedResultAfterCutsCents),
    poupancaProjetadaAposCortesPct: fmtPct(diagnostic.projectedSavingsRateAfterCutsPct),
    oportunidadesDeCorte: diagnostic.recommendations.map((r) => ({
      prioridade: r.severity === 'high' ? 'Alta' : r.severity === 'medium' ? 'Média' : 'Baixa',
      acao: r.title,
      motivo: r.reason,
      economiaMensalEstimada:
        r.monthlySavingsCents > 0
          ? formatCurrencyBRL(r.monthlySavingsCents)
          : 'Evita juros e multas',
    })),
    gastosRepetidosEVazamentos: diagnostic.merchantLeaks.map((m) => ({
      estabelecimento: m.label,
      grupo:
        m.group === 'nao_essencial'
          ? 'Não essencial'
          : m.group === 'essencial'
          ? 'Essencial'
          : 'Outros',
      frequencia: m.count,
      totalMes: formatCurrencyBRL(m.totalCents),
      ticketMedio: formatCurrencyBRL(m.avgTicketCents),
    })),
    categoriasEmAlta: diagnostic.categorySpikes.slice(0, 5).map((s) => ({
      categoria: s.categoryName,
      mesAnterior: formatCurrencyBRL(s.prevCents),
      mesAtual: formatCurrencyBRL(s.currentCents),
      aumento: `${formatCurrencyBRL(s.deltaCents)}${
        s.deltaPct !== null ? ` (+${s.deltaPct.toFixed(0)}%)` : ''
      }`,
    })),
    assinaturasEGastosFixosOpcionais: diagnostic.discretionaryRecurrings.slice(0, 10).map((r) => ({
      descricao: r.description,
      categoria: r.categoryName,
      valorMensal: formatCurrencyBRL(r.amountCents),
    })),
  };
}
