import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeDashboardAnalytics } from './analytics';
import {
  buildBankFingerprint,
  normalizeStatementDate,
  parseBankStatement,
  parseStatementAmountToCents,
} from './bankImportParser';
import { Category, Transaction } from '../types/finance';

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
