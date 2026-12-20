import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { CategorySummaryItem, MonthlyPoint, Transaction } from '../types/finance';
import { formatCurrencyBRL, formatDateBR, getTodaySaoPauloISO } from './formatters';

export interface ReportSummaryInput {
  incomeCents: number;
  expenseCents: number;
  resultCents: number;
  accumulatedBalanceCents: number;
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
  userName: string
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

  autoTable(doc, {
    startY: 45,
    head: [['Receitas do Período', 'Despesas do Período', 'Resultado Líquido', 'Saldo Acumulado']],
    body: [
      [
        formatCurrencyBRL(summary.incomeCents),
        formatCurrencyBRL(summary.expenseCents),
        formatCurrencyBRL(summary.resultCents),
        formatCurrencyBRL(summary.accumulatedBalanceCents),
      ],
    ],
    styles: { fontSize: 9, cellPadding: 3 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255 },
  });

  const afterSummaryY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 68;

  if (categoryBreakdown.length > 0) {
    doc.setFontSize(11);
    doc.text('Despesas por Categoria', 14, afterSummaryY + 10);

    autoTable(doc, {
      startY: afterSummaryY + 13,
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

  const afterCatsY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? afterSummaryY + 16;

  let historyHeadingY = afterCatsY + 10;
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
            t.type === 'income' ? 'Receita' : 'Despesa',
            t.description,
            t.categoryName,
            `${t.type === 'income' ? '+' : '-'} ${formatCurrencyBRL(t.amountCents)}`,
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
  periodLabel: string
): void {
  const wb = XLSX.utils.book_new();

  const summarySheet = XLSX.utils.json_to_sheet([
    {
      Período: periodLabel,
      'Receitas (R$)': summary.incomeCents / 100,
      'Despesas (R$)': summary.expenseCents / 100,
      'Resultado Líquido (R$)': summary.resultCents / 100,
      'Saldo Acumulado (R$)': summary.accumulatedBalanceCents / 100,
      'Total de Movimentações': transactions.length,
    },
  ]);
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Resumo');

  const txRows = transactions.map((t) => ({
    Data: formatDateBR(t.date),
    Tipo: t.type === 'income' ? 'Receita' : 'Despesa',
    Descrição: t.description,
    Categoria: t.categoryName,
    'Valor (R$)': (t.type === 'income' ? t.amountCents : -t.amountCents) / 100,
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
    'Saldo Acumulado (R$)': m.accumulatedBalanceCents / 100,
  }));
  const evoSheet = XLSX.utils.json_to_sheet(evoRows);
  XLSX.utils.book_append_sheet(wb, evoSheet, 'Evolução Mensal');

  const safeFile = sanitizeExportFileSlug(periodLabel);
  XLSX.writeFile(wb, `nexo-finance-relatorio-${safeFile}.xlsx`);
}
