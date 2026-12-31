import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCategoryBudgets,
  computeDashboardAnalytics,
  getBoletoDueStatus,
} from './analytics';
import {
  buildBankFingerprint,
  normalizeStatementDate,
  parseBankStatement,
  parseStatementAmountToCents,
} from './bankImportParser';
import { convertToBRLCents } from './fxRates';
import { reconcileCardInvoice } from './invoiceReconciliation';
import { buildAnnualIRCsv, computeAnnualIRSummary } from './irSummary';
import {
  computeSubscriptionSummary,
  getMonthlyEquivalentCents,
  isRecurringEnded,
} from './subscriptions';
import { Category, RecurringTransaction, Transaction } from '../types/finance';

function makeCat(id: string, name: string, type: 'income' | 'expense'): Category {
  return {
    id,
    uid: 'u1',
    name,
    type,
    color: '#3B82F6',
    isDefault: true,
  };
}

function makeTx(overrides: Partial<Transaction>): Transaction {
  return {
    id: overrides.id ?? 'tx1',
    uid: 'u1',
    description: overrides.description ?? 'Item',
    amountCents: overrides.amountCents ?? 10000,
    type: overrides.type ?? 'expense',
    categoryId: overrides.categoryId ?? 'c_exp',
    categoryName: overrides.categoryName ?? 'Alimentação',
    date: overrides.date ?? '2026-12-10',
    ...overrides,
  };
}

describe('computeDashboardAnalytics — double-counting protection', () => {
  it('excludes invoice payments and transfers from totals and category summaries', () => {
    const categories = [
      makeCat('c_inc', 'Salário', 'income'),
      makeCat('c_exp', 'Alimentação', 'expense'),
      makeCat('c_inv', 'Fatura', 'expense'),
    ];
    const transactions: Transaction[] = [
      makeTx({ id: '1', type: 'income', categoryId: 'c_inc', categoryName: 'Salário', amountCents: 500000 }),
      makeTx({ id: '2', type: 'expense', categoryId: 'c_exp', categoryName: 'Alimentação', amountCents: 120000 }),
      makeTx({
        id: '3',
        type: 'expense',
        categoryId: 'c_inv',
        categoryName: 'Fatura',
        amountCents: 200000,
        isInvoicePayment: true,
      }),
      makeTx({
        id: '4',
        type: 'expense',
        categoryId: 'c_exp',
        categoryName: 'Transferência',
        amountCents: 100000,
        isTransfer: true,
      }),
      makeTx({
        id: '5',
        type: 'income',
        categoryId: 'c_inc',
        categoryName: 'Transferência',
        amountCents: 100000,
        isTransfer: true,
      }),
    ];

    const res = computeDashboardAnalytics(transactions, categories, 12, 2026);
    assert.equal(res.monthIncomeCents, 500000);
    assert.equal(res.monthExpenseCents, 120000);
    assert.equal(res.monthResultCents, 380000);
    assert.equal(res.currentBalanceCents, 380000);
    assert.equal(res.expensesByCategory.length, 1);
    assert.equal(res.expensesByCategory[0].totalCents, 120000);
  });
});

describe('bankImportParser — OFX & CSV parsing', () => {
  it('normalizes OFX, ISO, and BR dates', () => {
    assert.equal(normalizeStatementDate('20261215120000[-3:BRT]'), '2026-12-15');
    assert.equal(normalizeStatementDate('2026-12-05'), '2026-12-05');
    assert.equal(normalizeStatementDate('05/12/2026'), '2026-12-05');
    assert.equal(normalizeStatementDate('invalid-date'), null);
  });

  it('parses BR and US monetary decimals into signed integer cents', () => {
    assert.equal(parseStatementAmountToCents('-1.234,56'), -123456);
    assert.equal(parseStatementAmountToCents('R$ 250,90'), 25090);
    assert.equal(parseStatementAmountToCents('-1,234.56'), -123456);
    assert.equal(parseStatementAmountToCents('(45,00)'), -4500);
    assert.equal(parseStatementAmountToCents('0,00'), 0);
  });

  it('parses SGML OFX statements with unclosed tags', () => {
    const ofx = `
<OFX>
  <BANKMSGSRSV1>
    <STMTTRNRS>
      <STMTRS>
        <BANKACCTFROM><BANKID>260<ACCTID>123456</BANKACCTFROM>
        <BANKTRANLIST>
          <STMTTRN>
            <TRNTYPE>DEBIT
            <DTPOSTED>20261210100000[-3:BRT]
            <TRNAMT>-89.90
            <FITID>abc-1
            <MEMO>PADARIA PAO QUENTE
          </STMTTRN>
          <STMTTRN>
            <TRNTYPE>CREDIT
            <DTPOSTED>20261205100000[-3:BRT]
            <TRNAMT>4500.00
            <FITID>abc-2
            <NAME>SALARIO EMPRESA
          </STMTTRN>
        </BANKTRANLIST>
      </STMTRS>
    </STMTTRNRS>
  </BANKMSGSRSV1>
</OFX>`;

    const result = parseBankStatement(ofx, 'extrato.ofx');
    assert.equal(result.format, 'ofx');
    assert.equal(result.lines.length, 2);
    assert.equal(result.bankId, '260');
    assert.equal(result.lines[0].type, 'expense');
    assert.equal(result.lines[0].amountCents, 8990);
    assert.equal(result.lines[0].date, '2026-12-10');
    assert.equal(result.lines[1].type, 'income');
    assert.equal(result.lines[1].amountCents, 450000);
  });

  it('parses semicolon CSV statements with BR decimals and deduplication fingerprints', () => {
    const csv = [
      'Data;Descrição;Valor',
      '10/12/2026;Uber *Trip;-32,50',
      '11/12/2026;Reembolso Cliente;1.050,00',
      'linha-invalida',
    ].join('\n');

    const result = parseBankStatement(csv, 'banco.csv');
    assert.equal(result.format, 'csv');
    assert.equal(result.lines.length, 2);
    assert.equal(result.skippedCount, 1);
    assert.equal(result.lines[0].type, 'expense');
    assert.equal(result.lines[0].amountCents, 3250);
    assert.equal(result.lines[1].type, 'income');
    assert.equal(result.lines[1].amountCents, 105000);

    const fp = buildBankFingerprint('2026-12-10', 3250, 'expense', 'uber trip!');
    assert.equal(fp, result.lines[0].fingerprint);
  });
});

describe('goal pace & proportional split math', () => {
  it('computes monthly savings required and ETA without negative division', () => {
    const remainingCents = 600000; // R$ 6.000
    const monthsLeft = 12;
    const monthlyNeeded = Math.ceil(remainingCents / monthsLeft);
    assert.equal(monthlyNeeded, 50000);

    const avgSurplus = 150000; // R$ 1.500/mês
    const etaMonths = avgSurplus > 0 ? Math.ceil(remainingCents / avgSurplus) : null;
    assert.equal(etaMonths, 4);

    const zeroSurplusEta = 0 > 0 ? Math.ceil(remainingCents / 0) : null;
    assert.equal(zeroSurplusEta, null);
  });

  it('falls back to equal split when proportional incomes sum to zero', () => {
    const amountCents = 10000;
    const participants = [
      { uid: 'a', incomeCents: 0 },
      { uid: 'b', incomeCents: 0 },
    ];
    const totalIncome = participants.reduce((acc, p) => acc + p.incomeCents, 0);
    const shares = participants.map((p) =>
      totalIncome > 0
        ? Math.round((amountCents * p.incomeCents) / totalIncome)
        : Math.round(amountCents / participants.length)
    );
    assert.deepEqual(shares, [5000, 5000]);
  });
});

describe('reconcileCardInvoice', () => {
  it('classifies matched, missing, and amount_mismatch rows accurately', () => {
    const appTxs: Transaction[] = [
      makeTx({ id: 't1', description: 'Uber Trip', amountCents: 3500, date: '2026-12-10', cardId: 'c1' }),
      makeTx({ id: 't2', description: 'Restaurante Sabor', amountCents: 8000, date: '2026-12-11', cardId: 'c1' }),
    ];
    const lines = [
      { id: 'l1', date: '2026-12-10', description: 'UBER *TRIP', amountCents: 3500, type: 'expense' as const, fingerprint: 'fp1' },
      { id: 'l2', date: '2026-12-11', description: 'RESTAURANTE SABOR LTDA', amountCents: 8900, type: 'expense' as const, fingerprint: 'fp2' },
      { id: 'l3', date: '2026-12-12', description: 'FARMACIA CENTRAL', amountCents: 4500, type: 'expense' as const, fingerprint: 'fp3' },
    ];

    const summary = reconcileCardInvoice(lines, appTxs);
    assert.equal(summary.matchedCount, 1);
    assert.equal(summary.mismatchCount, 1);
    assert.equal(summary.missingCount, 1);
    assert.equal(summary.statementTotalCents, 16900);
    assert.equal(summary.appTotalCents, 11500);
    assert.equal(summary.differenceCents, 5400);
  });
});

describe('subscriptions helpers', () => {
  it('computes monthly equivalents, ended status, and annualized totals', () => {
    const base: RecurringTransaction = {
      id: 'r1',
      uid: 'u1',
      description: 'Netflix Premium',
      amountCents: 5990,
      type: 'expense',
      categoryId: 'cat1',
      categoryName: 'Assinaturas',
      dayOfMonth: 5,
      active: true,
      lastGeneratedMonth: '',
      frequency: 'monthly',
    };
    const yearly: RecurringTransaction = {
      ...base,
      id: 'r2',
      description: 'Amazon Prime Anual',
      amountCents: 16680,
      frequency: 'yearly',
    };
    const ended: RecurringTransaction = {
      ...base,
      id: 'r3',
      description: 'Spotify Antigo',
      amountCents: 2190,
      endDate: '2026-11-30',
      active: false,
    };

    assert.equal(getMonthlyEquivalentCents(yearly), 1390);
    assert.equal(isRecurringEnded(ended, '2026-12-15'), true);
    assert.equal(isRecurringEnded(base, '2026-12-15'), false);

    const summary = computeSubscriptionSummary([base, yearly, ended], false);
    assert.equal(summary.activeCount, 2);
    assert.equal(summary.totalMonthlyCents, 5990 + 1390);
    assert.equal(summary.totalAnnualCents, (5990 + 1390) * 12);
  });
});

describe('FX conversion & IR summary', () => {
  it('converts USD and EUR wallets to BRL cents using provided rates', () => {
    const rates = { BRL: 1, USD: 5.5, EUR: 6.2 };
    assert.equal(convertToBRLCents(10000, 'BRL', rates), 10000);
    assert.equal(convertToBRLCents(10000, 'USD', rates), 55000);
    assert.equal(convertToBRLCents(10000, 'EUR', rates), 62000);
  });

  it('aggregates deductible IR expenses and generates semicolon CSV with BOM', () => {
    const txs: Transaction[] = [
      makeTx({ id: 'i1', type: 'income', categoryName: 'Salário', amountCents: 800000, date: '2026-05-05' }),
      makeTx({ id: 'd1', type: 'expense', categoryName: 'Saúde', amountCents: 150000, date: '2026-06-10' }),
      makeTx({ id: 'd2', type: 'expense', categoryName: 'Educação', amountCents: 90000, date: '2026-07-01' }),
      makeTx({ id: 'd3', type: 'expense', categoryName: 'Lazer', amountCents: 40000, date: '2026-07-02' }),
      makeTx({ id: 'x1', type: 'expense', categoryName: 'Saúde', amountCents: 50000, date: '2025-12-01' }),
    ];

    const summary = computeAnnualIRSummary(2026, txs, [], [], [], { BRL: 1, USD: 5.8, EUR: 6.3 });
    assert.equal(summary.totalIncomeCents, 800000);
    assert.equal(summary.deductibleExpenses.length, 2);

    const csv = buildAnnualIRCsv(summary);
    assert.ok(csv.startsWith('\uFEFF'));
    assert.ok(csv.includes('Saúde'));
    assert.ok(csv.includes('Educação'));
    assert.ok(csv.includes(';'));
  });
});

describe('rollover budgets & boleto due status', () => {
  it('applies unused budget rollover from previous month', () => {
    const cat: Category = {
      ...makeCat('c_food', 'Mercado', 'expense'),
      monthlyLimitCents: 100000,
      rolloverEnabled: true,
    };
    const txs: Transaction[] = [
      makeTx({ id: 'p1', categoryId: 'c_food', categoryName: 'Mercado', amountCents: 75000, date: '2026-11-12' }),
      makeTx({ id: 'c1', categoryId: 'c_food', categoryName: 'Mercado', amountCents: 40000, date: '2026-12-08' }),
    ];

    const [budget] = computeCategoryBudgets([cat], txs, 12, 2026);
    assert.equal(budget.rolloverCents, 25000);
    assert.equal(budget.limitCents, 125000);
    assert.equal(budget.spentCents, 40000);
  });

  it('returns correct boleto due statuses relative to today', () => {
    const baseBoleto = { isBoleto: true, type: 'expense' as const };
    assert.equal(getBoletoDueStatus(makeTx({ ...baseBoleto, date: '2026-12-01', boletoPaid: true }), '2026-12-10'), 'paid');
    assert.equal(getBoletoDueStatus(makeTx({ ...baseBoleto, date: '2026-12-05', boletoPaid: false }), '2026-12-10'), 'overdue');
    assert.equal(getBoletoDueStatus(makeTx({ ...baseBoleto, date: '2026-12-12', boletoPaid: false }), '2026-12-10'), 'due_soon');
    assert.equal(getBoletoDueStatus(makeTx({ ...baseBoleto, date: '2026-12-25', boletoPaid: false }), '2026-12-10'), 'open');
  });
});
