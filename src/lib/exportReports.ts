import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  CategorySummaryItem,
  DebtItem,
  MonthlyPoint,
  Transaction,
  Wallet,
} from '../types/finance';
import { formatCurrencyBRL, formatDateBR, getTodaySaoPauloISO } from './formatters';

export interface ReportSummaryInput {
  incomeCents: number;
  expenseCents: number;
  resultCents: number;
  accumulatedBalanceCents: number;
  savingsRatePct?: number | null;
  essentialsCents?: number;
  discretionaryCents?: number;
  otherCents?: number;
}

export interface ReportExportExtra {
  wallets?: Wallet[];
  debts?: DebtItem[];
  annualComparison?: {
    year: number;
    incomeCents: number;
    expenseCents: number;
    prevYear: number;
    prevIncomeCents: number;
    prevExpenseCents: number;
  };
}

function sanitizeExportFileSlug(label: string): string {
  return (
    label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'periodo'
  );
}

export function exportReportToPDF(
  transactions: Transaction[],
  categoryBreakdown: CategorySummaryItem[],
  summary: ReportSummaryInput,
  periodLabel: string,
  userName: string,
  extra?: ReportExportExtra
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFillColor(11, 17, 32);
  doc.rect(0, 0, 210, 32, 'F');

  doc.setTextColor(248, 250, 252);
  doc.setFontSize(16);
  doc.text('NEXO FINANCE AI', 14, 14);
  doc.setFontSize(10);
  doc.setTextColor(148, 163, 184);
  doc.text(`Relatório Financeiro · ${periodLabel}`, 14, 21);
  doc.text(`Titular: ${userName} · Emitido em ${formatDateBR(getTodaySaoPauloISO())}`, 14, 27);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11);
  doc.text('Resumo do Período', 14, 42);

  const savingsLabel =
    summary.savingsRatePct !== undefined && summary.savingsRatePct !== null
      ? `${summary.savingsRatePct.toFixed(1).replace('.', ',')}%`
      : '—';

  autoTable(doc, {
    startY: 45,
    head: [['Receitas', 'Despesas', 'Resultado', 'Poupança (%)', 'Saldo Acumulado']],
    body: [
      [
        formatCurrencyBRL(summary.incomeCents),
        formatCurrencyBRL(summary.expenseCents),
        formatCurrencyBRL(summary.resultCents),
        savingsLabel,
        formatCurrencyBRL(summary.accumulatedBalanceCents),
      ],
    ],
    styles: { fontSize: 8.5, cellPadding: 3 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255 },
  });

  let nextY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 68;

  if (
    (summary.essentialsCents ?? 0) > 0 ||
    (summary.discretionaryCents ?? 0) > 0 ||
    (summary.otherCents ?? 0) > 0
  ) {
    const ess = summary.essentialsCents ?? 0;
    const disc = summary.discretionaryCents ?? 0;
    const oth = summary.otherCents ?? 0;
    const total = ess + disc + oth;
    const pct = (v: number) => (total > 0 ? `${Math.round((v / total) * 100)}%` : '0%');

    doc.setFontSize(11);
    doc.text('Divisão: Essenciais vs. Extras', 14, nextY + 9);
    autoTable(doc, {
      startY: nextY + 12,
      head: [['Grupo', 'Total', 'Participação nas despesas']],
      body: [
        ['Essenciais', formatCurrencyBRL(ess), pct(ess)],
        ['Extras (cortáveis)', formatCurrencyBRL(disc), pct(disc)],
        ['Outros / Automático', formatCurrencyBRL(oth), pct(oth)],
      ],
      styles: { fontSize: 8.5, cellPadding: 2.5 },
      headStyles: { fillColor: [71, 85, 105], textColor: 255 },
    });
    nextY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? nextY + 28;
  }

  if (categoryBreakdown.length > 0) {
    doc.setFontSize(11);
    doc.text('Despesas por Categoria', 14, nextY + 9);

    autoTable(doc, {
      startY: nextY + 12,
      head: [['Categoria', 'Movimentações', 'Participação', 'Total']],
      body: categoryBreakdown.map((cat) => [
        cat.categoryName,
        String(cat.count),
        `${cat.percentage.toFixed(1).replace('.', ',')}%`,
        formatCurrencyBRL(cat.totalCents),
      ]),
      styles: { fontSize: 8.5, cellPadding: 2.5 },
      headStyles: { fillColor: [59, 130, 246], textColor: 255 },
    });
  }

  const afterCatsY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? nextY + 16;
  let extraCursorY = afterCatsY;

  if (extra?.annualComparison) {
    const ac = extra.annualComparison;
    if (extraCursorY + 32 > 265) {
      doc.addPage();
      extraCursorY = 14;
    }
    doc.setFontSize(11);
    doc.text(`Comparativo Anual (${ac.year} vs ${ac.prevYear})`, 14, extraCursorY + 9);
    autoTable(doc, {
      startY: extraCursorY + 12,
      head: [['Ano', 'Receitas', 'Despesas', 'Resultado']],
      body: [
        [
          String(ac.year),
          formatCurrencyBRL(ac.incomeCents),
          formatCurrencyBRL(ac.expenseCents),
          formatCurrencyBRL(ac.incomeCents - ac.expenseCents),
        ],
        [
          String(ac.prevYear),
          formatCurrencyBRL(ac.prevIncomeCents),
          formatCurrencyBRL(ac.prevExpenseCents),
          formatCurrencyBRL(ac.prevIncomeCents - ac.prevExpenseCents),
        ],
      ],
      styles: { fontSize: 8.5, cellPadding: 2.5 },
      headStyles: { fillColor: [67, 56, 202], textColor: 255 },
    });
    extraCursorY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? extraCursorY + 30;
  }

  if (extra?.wallets && extra.wallets.length > 0) {
    if (extraCursorY + 32 > 265) {
      doc.addPage();
      extraCursorY = 14;
    }
    doc.setFontSize(11);
    doc.text('Carteiras e Contas', 14, extraCursorY + 9);
    autoTable(doc, {
      startY: extraCursorY + 12,
      head: [['Carteira', 'Tipo', 'Saldo Atual']],
      body: extra.wallets.map((w) => [w.name, w.kind, formatCurrencyBRL(w.balanceCents)]),
      styles: { fontSize: 8.5, cellPadding: 2.5 },
      headStyles: { fillColor: [16, 185, 129], textColor: 255 },
    });
    extraCursorY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? extraCursorY + 28;
  }

  if (extra?.debts && extra.debts.length > 0) {
    if (extraCursorY + 32 > 265) {
      doc.addPage();
      extraCursorY = 14;
    }
    doc.setFontSize(11);
    doc.text('Dívidas e Financiamentos', 14, extraCursorY + 9);
    autoTable(doc, {
      startY: extraCursorY + 12,
      head: [['Dívida', 'Saldo Devedor', 'Juros (% a.m.)', 'Parcela Mín.']],
      body: extra.debts.map((d) => [
        d.name,
        formatCurrencyBRL(d.balanceCents),
        `${d.monthlyInterestPct.toFixed(2).replace('.', ',')}%`,
        formatCurrencyBRL(d.minPaymentCents),
      ]),
      styles: { fontSize: 8.5, cellPadding: 2.5 },
      headStyles: { fillColor: [239, 68, 68], textColor: 255 },
    });
    extraCursorY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? extraCursorY + 28;
  }

  let historyHeadingY = extraCursorY + 10;
  if (historyHeadingY > 260) {
    doc.addPage();
    historyHeadingY = 20;
  }

  doc.setFontSize(11);
  doc.text('Histórico de Movimentações', 14, historyHeadingY);

  autoTable(doc, {
    startY: historyHeadingY + 3,
    head: [['Data', 'Tipo', 'Descrição', 'Categoria', 'Valor']],
    body:
      transactions.length > 0
        ? transactions.map((t) => [
            formatDateBR(t.date),
            t.isTransfer
              ? 'Transferência'
              : t.isInvoicePayment
              ? 'Pagamento fatura'
              : t.type === 'income'
              ? 'Receita'
              : 'Despesa',
            t.description,
            t.categoryName,
            t.isTransfer || t.isInvoicePayment
              ? formatCurrencyBRL(t.amountCents)
              : `${t.type === 'income' ? '+' : '-'} ${formatCurrencyBRL(t.amountCents)}`,
          ])
        : [['-', '-', 'Nenhuma movimentação encontrada neste período.', '-', '-']],
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
  });

  const safeFile = sanitizeExportFileSlug(periodLabel);
  doc.save(`nexo-finance-relatorio-${safeFile}.pdf`);
}

export function exportReportToExcel(
  transactions: Transaction[],
  categoryBreakdown: CategorySummaryItem[],
  monthlyEvolution: MonthlyPoint[],
  summary: ReportSummaryInput,
  periodLabel: string,
  extra?: ReportExportExtra
): void {
  const wb = XLSX.utils.book_new();

  const summarySheet = XLSX.utils.json_to_sheet([
    {
      Período: periodLabel,
      'Receitas (R$)': summary.incomeCents / 100,
      'Despesas (R$)': summary.expenseCents / 100,
      'Resultado Líquido (R$)': summary.resultCents / 100,
      'Poupança (%)':
        summary.savingsRatePct !== undefined && summary.savingsRatePct !== null
          ? Number(summary.savingsRatePct.toFixed(1))
          : '',
      'Essenciais (R$)': (summary.essentialsCents ?? 0) / 100,
      'Extras (R$)': (summary.discretionaryCents ?? 0) / 100,
      'Outros (R$)': (summary.otherCents ?? 0) / 100,
      'Saldo Acumulado (R$)': summary.accumulatedBalanceCents / 100,
      'Total de Movimentações': transactions.length,
    },
  ]);
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Resumo');

  const txRows = transactions.map((t) => ({
    Data: formatDateBR(t.date),
    Tipo: t.isTransfer
      ? 'Transferência'
      : t.isInvoicePayment
      ? 'Pagamento fatura'
      : t.type === 'income'
      ? 'Receita'
      : 'Despesa',
    Descrição: t.description,
    Categoria: t.categoryName,
    'Valor (R$)':
      t.isTransfer || t.isInvoicePayment
        ? t.amountCents / 100
        : (t.type === 'income' ? t.amountCents : -t.amountCents) / 100,
    Observações: t.notes || '',
  }));
  const txSheet = XLSX.utils.json_to_sheet(
    txRows.length > 0
      ? txRows
      : [{ Data: '-', Tipo: '-', Descrição: 'Sem movimentações', Categoria: '-', 'Valor (R$)': 0, Observações: '' }]
  );
  XLSX.utils.book_append_sheet(wb, txSheet, 'Movimentações');

  const catRows = categoryBreakdown.map((c) => ({
    Categoria: c.categoryName,
    Quantidade: c.count,
    'Participação (%)': c.percentage,
    'Total (R$)': c.totalCents / 100,
  }));
  const catSheet = XLSX.utils.json_to_sheet(
    catRows.length > 0 ? catRows : [{ Categoria: 'Sem despesas', Quantidade: 0, 'Participação (%)': 0, 'Total (R$)': 0 }]
  );
  XLSX.utils.book_append_sheet(wb, catSheet, 'Por Categoria');

  const evoRows = monthlyEvolution.map((m) => ({
    Mês: m.label,
    'Receitas (R$)': m.incomeCents / 100,
    'Despesas (R$)': m.expenseCents / 100,
    'Resultado (R$)': m.resultCents / 100,
    'Poupança (%)':
      m.incomeCents > 0
        ? Math.round(((m.incomeCents - m.expenseCents) / m.incomeCents) * 1000) / 10
        : '',
    'Saldo Acumulado (R$)': m.accumulatedBalanceCents / 100,
  }));
  const evoSheet = XLSX.utils.json_to_sheet(evoRows);
  XLSX.utils.book_append_sheet(wb, evoSheet, 'Evolução Mensal');

  if (extra?.annualComparison) {
    const ac = extra.annualComparison;
    const annualSheet = XLSX.utils.json_to_sheet([
      {
        Ano: ac.year,
        'Receitas (R$)': ac.incomeCents / 100,
        'Despesas (R$)': ac.expenseCents / 100,
        'Resultado (R$)': (ac.incomeCents - ac.expenseCents) / 100,
      },
      {
        Ano: ac.prevYear,
        'Receitas (R$)': ac.prevIncomeCents / 100,
        'Despesas (R$)': ac.prevExpenseCents / 100,
        'Resultado (R$)': (ac.prevIncomeCents - ac.prevExpenseCents) / 100,
      },
    ]);
    XLSX.utils.book_append_sheet(wb, annualSheet, 'Comparativo Anual');
  }

  if (extra?.wallets && extra.wallets.length > 0) {
    const walletsSheet = XLSX.utils.json_to_sheet(
      extra.wallets.map((w) => ({
        Carteira: w.name,
        Tipo: w.kind,
        'Saldo Atual (R$)': w.balanceCents / 100,
      }))
    );
    XLSX.utils.book_append_sheet(wb, walletsSheet, 'Carteiras');
  }

  if (extra?.debts && extra.debts.length > 0) {
    const debtsSheet = XLSX.utils.json_to_sheet(
      extra.debts.map((d) => ({
        Dívida: d.name,
        'Saldo Devedor (R$)': d.balanceCents / 100,
        'Juros (% a.m.)': d.monthlyInterestPct,
        'Parcela Mínima (R$)': d.minPaymentCents / 100,
        'Dia Vencimento': d.dueDay || '',
      }))
    );
    XLSX.utils.book_append_sheet(wb, debtsSheet, 'Dívidas');
  }

  const safeFile = sanitizeExportFileSlug(periodLabel);
  XLSX.writeFile(wb, `nexo-finance-relatorio-${safeFile}.xlsx`);
}
