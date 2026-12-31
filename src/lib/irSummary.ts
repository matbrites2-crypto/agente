import { DebtItem, InvestmentItem, Transaction, Wallet } from '../types/finance';
import { formatCurrencyBRL } from './formatters';
import { convertToBRLCents, DEFAULT_FX_RATES, FxRatesMap } from './fxRates';

export interface AnnualIRCategoryLine {
  categoryName: string;
  totalCents: number;
  count: number;
}

export interface AnnualIRSummary {
  year: number;
  totalIncomeCents: number;
  totalExpenseCents: number;
  netResultCents: number;
  incomesByCategory: AnnualIRCategoryLine[];
  deductibleExpenses: AnnualIRCategoryLine[];
  otherExpensesByCategory: AnnualIRCategoryLine[];
  investmentsTotalCents: number;
  investmentsInvestedCents: number;
  walletsTotalBRLCents: number;
  debtsTotalCents: number;
}

const DEDUCTIBLE_KEYWORDS = [
  'saude',
  'saúde',
  'medic',
  'médic',
  'hospital',
  'plano de saude',
  'odont',
  'dentist',
  'educac',
  'educaç',
  'escola',
  'faculdade',
  'curso',
  'universidade',
  'pensao',
  'pensão',
  'previdencia',
  'previdência',
];

function isPotentiallyDeductibleCategory(categoryName: string): boolean {
  const lower = categoryName.toLowerCase();
  return DEDUCTIBLE_KEYWORDS.some((kw) => lower.includes(kw));
}

export function computeAnnualIRSummary(
  year: number,
  transactions: Transaction[],
  investments: InvestmentItem[] = [],
  wallets: Wallet[] = [],
  debts: DebtItem[] = [],
  fxRates: FxRatesMap = DEFAULT_FX_RATES
): AnnualIRSummary {
  const prefix = `${year}-`;
  let totalIncomeCents = 0;
  let totalExpenseCents = 0;

  const incomeMap = new Map<string, { totalCents: number; count: number }>();
  const deductibleMap = new Map<string, { totalCents: number; count: number }>();
  const otherExpenseMap = new Map<string, { totalCents: number; count: number }>();

  for (const tx of transactions) {
    if (tx.isInvoicePayment || tx.isTransfer) continue;
    if (!tx.date.startsWith(prefix)) continue;

    const catName = tx.categoryName || 'Outros';
    if (tx.type === 'income') {
      totalIncomeCents += tx.amountCents;
      const cur = incomeMap.get(catName) || { totalCents: 0, count: 0 };
      cur.totalCents += tx.amountCents;
      cur.count += 1;
      incomeMap.set(catName, cur);
    } else {
      totalExpenseCents += tx.amountCents;
      const targetMap = isPotentiallyDeductibleCategory(catName)
        ? deductibleMap
        : otherExpenseMap;
      const cur = targetMap.get(catName) || { totalCents: 0, count: 0 };
      cur.totalCents += tx.amountCents;
      cur.count += 1;
      targetMap.set(catName, cur);
    }
  }

  const sortLines = (map: Map<string, { totalCents: number; count: number }>): AnnualIRCategoryLine[] =>
    Array.from(map.entries())
      .map(([categoryName, info]) => ({
        categoryName,
        totalCents: info.totalCents,
        count: info.count,
      }))
      .sort((a, b) => b.totalCents - a.totalCents);

  const investmentsTotalCents = investments.reduce((s, i) => s + i.currentCents, 0);
  const investmentsInvestedCents = investments.reduce((s, i) => s + i.investedCents, 0);
  const walletsTotalBRLCents = wallets.reduce(
    (s, w) => s + convertToBRLCents(w.balanceCents, w.currency, fxRates),
    0
  );
  const debtsTotalCents = debts.reduce((s, d) => s + d.balanceCents, 0);

  return {
    year,
    totalIncomeCents,
    totalExpenseCents,
    netResultCents: totalIncomeCents - totalExpenseCents,
    incomesByCategory: sortLines(incomeMap),
    deductibleExpenses: sortLines(deductibleMap),
    otherExpensesByCategory: sortLines(otherExpenseMap),
    investmentsTotalCents,
    investmentsInvestedCents,
    walletsTotalBRLCents,
    debtsTotalCents,
  };
}

function escapeCsvCell(value: string): string {
  const safe = value.replace(/"/g, '""');
  return `"${safe}"`;
}

export function buildAnnualIRCsv(summary: AnnualIRSummary): string {
  const rows: string[] = [
    ['Bloco', 'Categoria / Item', 'Quantidade', 'Valor (R$)'].map(escapeCsvCell).join(';'),
    ['Resumo', `Receitas Totais ${summary.year}`, '', formatCurrencyBRL(summary.totalIncomeCents)]
      .map(escapeCsvCell)
      .join(';'),
    ['Resumo', `Despesas Totais ${summary.year}`, '', formatCurrencyBRL(summary.totalExpenseCents)]
      .map(escapeCsvCell)
      .join(';'),
    ['Resumo', `Resultado Líquido ${summary.year}`, '', formatCurrencyBRL(summary.netResultCents)]
      .map(escapeCsvCell)
      .join(';'),
    ['Bens e Direitos', 'Saldo Consolidado em Bancos (BRL)', '', formatCurrencyBRL(summary.walletsTotalBRLCents)]
      .map(escapeCsvCell)
      .join(';'),
    ['Bens e Direitos', 'Investimentos - Custo Aplicado', '', formatCurrencyBRL(summary.investmentsInvestedCents)]
      .map(escapeCsvCell)
      .join(';'),
    ['Bens e Direitos', 'Investimentos - Posição Atual', '', formatCurrencyBRL(summary.investmentsTotalCents)]
      .map(escapeCsvCell)
      .join(';'),
    ['Dívidas e Ônus', 'Saldo Devedor Total', '', formatCurrencyBRL(summary.debtsTotalCents)]
      .map(escapeCsvCell)
      .join(';'),
  ];

  for (const line of summary.incomesByCategory) {
    rows.push(
      ['Rendimentos', line.categoryName, String(line.count), formatCurrencyBRL(line.totalCents)]
        .map(escapeCsvCell)
        .join(';')
    );
  }
  for (const line of summary.deductibleExpenses) {
    rows.push(
      [
        'Potencialmente Dedutível',
        line.categoryName,
        String(line.count),
        formatCurrencyBRL(line.totalCents),
      ]
        .map(escapeCsvCell)
        .join(';')
    );
  }
  for (const line of summary.otherExpensesByCategory) {
    rows.push(
      ['Outras Despesas', line.categoryName, String(line.count), formatCurrencyBRL(line.totalCents)]
        .map(escapeCsvCell)
        .join(';')
    );
  }

  return '\uFEFF' + rows.join('\n');
}
