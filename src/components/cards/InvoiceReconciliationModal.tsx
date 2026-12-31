import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileUp,
  PlusCircle,
  X,
} from 'lucide-react';
import { Category, CreditCard, Transaction } from '../../types/finance';
import { parseBankStatement, ParsedBankLine } from '../../lib/bankImportParser';
import { reconcileCardInvoice } from '../../lib/invoiceReconciliation';
import { formatCurrencyBRL, formatDateBR } from '../../lib/formatters';
import { createTransaction } from '../../services/firestoreService';
import { useToast } from '../AppFeedback';

interface InvoiceReconciliationModalProps {
  open: boolean;
  onClose: () => void;
  uid: string;
  card: CreditCard;
  monthKey: string; // YYYY-MM
  cardTransactions: Transaction[];
  categories: Category[];
}

export const InvoiceReconciliationModal: React.FC<InvoiceReconciliationModalProps> = ({
  open,
  onClose,
  uid,
  card,
  monthKey,
  cardTransactions,
  categories,
}) => {
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState('');
  const [lines, setLines] = useState<ParsedBankLine[]>([]);
  const [importedIds, setImportedIds] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const defaultExpenseCat = useMemo(
    () => categories.find((c) => c.type === 'expense') || categories[0],
    [categories]
  );

  const monthCardTxs = useMemo(
    () => cardTransactions.filter((t) => t.cardId === card.id && t.date.startsWith(monthKey)),
    [cardTransactions, card.id, monthKey]
  );

  const summary = useMemo(
    () => reconcileCardInvoice(lines, monthCardTxs),
    [lines, monthCardTxs]
  );

  if (!open) return null;

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseBankStatement(text, file.name);
      setFileName(file.name);
      setLines(parsed.lines);
      setImportedIds(new Set());
      if (parsed.lines.length === 0) {
        toast.error('Nenhuma linha válida encontrada no arquivo.');
      }
    } catch {
      toast.error('Não foi possível ler o arquivo selecionado.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleImportOne = async (rowId: string, line: ParsedBankLine) => {
    if (!defaultExpenseCat || importedIds.has(rowId)) return;
    setBusyId(rowId);
    try {
      await createTransaction(uid, {
        description: line.description.slice(0, 120),
        amountCents: line.amountCents,
        type: 'expense',
        categoryId: defaultExpenseCat.id,
        categoryName: defaultExpenseCat.name,
        date: line.date,
        cardId: card.id,
        cardName: card.name,
        notes: 'Importado via conciliação de fatura',
      });
      setImportedIds((prev) => new Set(prev).add(rowId));
      toast.success('Lançamento importado para a fatura.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao importar item.');
    } finally {
      setBusyId(null);
    }
  };

  const handleImportAllMissing = async () => {
    if (!defaultExpenseCat) return;
    const missingRows = summary.rows.filter(
      (r) => r.status === 'missing' && !importedIds.has(r.id)
    );
    if (missingRows.length === 0) return;
    setBulkBusy(true);
    let count = 0;
    try {
      for (const r of missingRows) {
        await createTransaction(uid, {
          description: r.line.description.slice(0, 120),
          amountCents: r.line.amountCents,
          type: 'expense',
          categoryId: defaultExpenseCat.id,
          categoryName: defaultExpenseCat.name,
          date: r.line.date,
          cardId: card.id,
          cardName: card.name,
          notes: 'Importado via conciliação de fatura',
        });
        count += 1;
        setImportedIds((prev) => new Set(prev).add(r.id));
      }
      toast.success(`${count} lançamento(s) faltante(s) importado(s).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Falha parcial ao importar itens.');
    } finally {
      setBulkBusy(false);
    }
  };

  const missingPendingCount = summary.rows.filter(
    (r) => r.status === 'missing' && !importedIds.has(r.id)
  ).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col bg-[#111827] border border-slate-800 rounded-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-white">
              Conciliar fatura · {card.name}
            </h2>
            <p className="text-xs text-slate-400">
              Competência {monthKey} · Envie o arquivo OFX ou CSV da fatura para comparar com o app.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-700 bg-slate-900/40 px-4 py-4">
            <div className="text-xs text-slate-300">
              {fileName ? (
                <span>
                  Arquivo carregado: <strong className="text-white">{fileName}</strong>
                </span>
              ) : (
                <span>Selecione o extrato da fatura (.ofx ou .csv)</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".ofx,.csv,.txt"
                onChange={handleFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 h-9 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors"
              >
                <FileUp className="w-3.5 h-3.5" />
                {fileName ? 'Trocar arquivo' : 'Carregar OFX / CSV'}
              </button>
            </div>
          </div>

          {lines.length > 0 && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
                  <span className="text-slate-400">Bateu</span>
                  <p className="mt-1 text-base font-semibold font-mono-tabular text-emerald-400">
                    {summary.matchedCount}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
                  <span className="text-slate-400">Faltando no app</span>
                  <p className="mt-1 text-base font-semibold font-mono-tabular text-blue-400">
                    {summary.missingCount}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
                  <span className="text-slate-400">Valor divergente</span>
                  <p className="mt-1 text-base font-semibold font-mono-tabular text-amber-400">
                    {summary.mismatchCount}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
                  <span className="text-slate-400">Diferença total</span>
                  <p
                    className={`mt-1 text-base font-semibold font-mono-tabular ${
                      summary.differenceCents === 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatCurrencyBRL(summary.differenceCents)}
                  </p>
                </div>
              </div>

              {missingPendingCount > 0 && defaultExpenseCat && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={handleImportAllMissing}
                    className="inline-flex items-center gap-2 h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white transition-colors"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    {bulkBusy
                      ? 'Importando...'
                      : `Importar ${missingPendingCount} faltante(s)`}
                  </button>
                </div>
              )}

              <div className="divide-y divide-slate-800 rounded-xl border border-slate-800 overflow-hidden">
                {summary.rows.map((row) => {
                  const isImported = importedIds.has(row.id);
                  return (
                    <div
                      key={row.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-slate-900/30 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          {row.status === 'matched' || isImported ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          ) : row.status === 'amount_mismatch' ? (
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          ) : (
                            <PlusCircle className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                          )}
                          <span className="font-medium text-slate-100 truncate">
                            {row.line.description}
                          </span>
                        </div>
                        <p className="text-slate-400 mt-0.5 ml-5">
                          {formatDateBR(row.line.date)} ·{' '}
                          {isImported
                            ? 'Importado agora'
                            : row.status === 'matched'
                            ? `Bateu com "${row.matchedTx?.description}"`
                            : row.status === 'amount_mismatch'
                            ? `Divergente de "${row.matchedTx?.description}" (${formatCurrencyBRL(
                                row.matchedTx?.amountCents || 0
                              )} no app)`
                            : 'Não encontrado nesta fatura do app'}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono-tabular font-semibold text-white">
                          {formatCurrencyBRL(row.line.amountCents)}
                        </span>
                        {row.status === 'missing' && !isImported && defaultExpenseCat && (
                          <button
                            type="button"
                            disabled={busyId === row.id}
                            onClick={() => handleImportOne(row.id, row.line)}
                            className="h-8 px-2.5 rounded-lg border border-blue-500/40 text-blue-300 hover:bg-blue-500/15 disabled:opacity-50"
                          >
                            {busyId === row.id ? '...' : 'Importar'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
