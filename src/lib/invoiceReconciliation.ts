import { Transaction } from '../types/finance';
import { ParsedBankLine } from './bankImportParser';
import { diffDaysISO } from './analytics';

export type ReconciliationStatus = 'matched' | 'missing' | 'amount_mismatch';

export interface ReconciliationRow {
  id: string;
  status: ReconciliationStatus;
  line: ParsedBankLine;
  matchedTx?: Transaction;
  amountDiffCents?: number; // line - tx
}

export interface ReconciliationSummary {
  rows: ReconciliationRow[];
  matchedCount: number;
  missingCount: number;
  mismatchCount: number;
  statementTotalCents: number;
  appTotalCents: number;
  differenceCents: number;
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function textSimilarityScore(a: string, b: string): number {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.8;
  const tokensA = new Set(na.split(' ').filter((t) => t.length >= 3));
  const tokensB = new Set(nb.split(' ').filter((t) => t.length >= 3));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap += 1;
  }
  return overlap / Math.max(tokensA.size, tokensB.size);
}

/**
 * Compares parsed card statement lines against existing card transactions
 * for the selected card & month. Only expense lines are reconciled by default.
 */
export function reconcileCardInvoice(
  statementLines: ParsedBankLine[],
  cardTransactions: Transaction[],
  dateWindowDays = 3,
  exactToleranceCents = 2
): ReconciliationSummary {
  const appExpenses = cardTransactions.filter(
    (tx) => tx.type === 'expense' && !tx.isInvoicePayment && !tx.isTransfer
  );
  const usedTxIds = new Set<string>();
  const rows: ReconciliationRow[] = [];

  const expenseLines = statementLines.filter((l) => l.type === 'expense');

  // Pass 1: exact or near-exact amount match within date window
  const pendingIndices: number[] = [];
  expenseLines.forEach((line, idx) => {
    let bestTx: Transaction | undefined;
    let bestScore = -1;

    for (const tx of appExpenses) {
      if (usedTxIds.has(tx.id)) continue;
      const dayGap = Math.abs(diffDaysISO(line.date, tx.date));
      if (dayGap > dateWindowDays) continue;
      const amountGap = Math.abs(line.amountCents - tx.amountCents);
      if (amountGap > exactToleranceCents) continue;

      const sim = textSimilarityScore(line.description, tx.description);
      const score = sim * 10 - dayGap * 0.5 - amountGap * 0.01;
      if (score > bestScore) {
        bestScore = score;
        bestTx = tx;
      }
    }

    if (bestTx) {
      usedTxIds.add(bestTx.id);
      rows.push({
        id: `${idx}-${line.fingerprint}`,
        status: 'matched',
        line,
        matchedTx: bestTx,
        amountDiffCents: line.amountCents - bestTx.amountCents,
      });
    } else {
      pendingIndices.push(idx);
    }
  });

  // Pass 2: look for amount mismatches with strong text similarity & close date
  for (const idx of pendingIndices) {
    const line = expenseLines[idx];
    let bestTx: Transaction | undefined;
    let bestSim = 0;

    for (const tx of appExpenses) {
      if (usedTxIds.has(tx.id)) continue;
      const dayGap = Math.abs(diffDaysISO(line.date, tx.date));
      if (dayGap > dateWindowDays + 2) continue;
      const sim = textSimilarityScore(line.description, tx.description);
      if (sim >= 0.45 && sim > bestSim) {
        bestSim = sim;
        bestTx = tx;
      }
    }

    if (bestTx) {
      usedTxIds.add(bestTx.id);
      rows.push({
        id: `${idx}-${line.fingerprint}`,
        status: 'amount_mismatch',
        line,
        matchedTx: bestTx,
        amountDiffCents: line.amountCents - bestTx.amountCents,
      });
    } else {
      rows.push({
        id: `${idx}-${line.fingerprint}`,
        status: 'missing',
        line,
      });
    }
  }

  // Sort: mismatches first, then missing, then matched
  const order: Record<ReconciliationStatus, number> = {
    amount_mismatch: 0,
    missing: 1,
    matched: 2,
  };
  rows.sort((a, b) => order[a.status] - order[b.status] || a.line.date.localeCompare(b.line.date));

  const matchedCount = rows.filter((r) => r.status === 'matched').length;
  const missingCount = rows.filter((r) => r.status === 'missing').length;
  const mismatchCount = rows.filter((r) => r.status === 'amount_mismatch').length;
  const statementTotalCents = expenseLines.reduce((s, l) => s + l.amountCents, 0);
  const appTotalCents = appExpenses.reduce((s, tx) => s + tx.amountCents, 0);

  return {
    rows,
    matchedCount,
    missingCount,
    mismatchCount,
    statementTotalCents,
    appTotalCents,
    differenceCents: statementTotalCents - appTotalCents,
  };
}
