import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  FileSpreadsheet,
  FileUp,
  Sparkles,
  Wallet as WalletIcon,
  X,
} from 'lucide-react';
import {
  Category,
  CategoryRule,
  CreditCard,
  Transaction,
  Wallet,
} from '../types/finance';
import {
  ParsedBankLine,
  buildBankFingerprint,
  parseBankStatement,
} from '../lib/bankImportParser';
import {
  findDuplicateTransaction,
  normalizeMatchText,
} from '../lib/importIntelligence';
import {
  formatCurrencyBRL,
  formatDateBR,
  formatUserErrorMessage,
} from '../lib/formatters';
import { importBankTransactionsBatch } from '../services/firestoreService';
import { useToast } from './AppFeedback';

interface BankImportModalProps {
  uid: string;
  isOpen: boolean;
  onClose: () => void;
  wallets: Wallet[];
  categories: Category[];
  cards: CreditCard[];
  categoryRules: CategoryRule[];
  existingTransactions: Transaction[];
}

interface ReviewRow extends ParsedBankLine {
  localId: string;
  selected: boolean;
  isDuplicate: boolean;
  duplicateReason?: string;
  categoryId: string;
  categoryName: string;
  tags: string[];
  matchedRule: boolean;
}

export const BankImportModal: React.FC<BankImportModalProps> = ({
  uid,
  isOpen,
  onClose,
  wallets,
  categories,
  categoryRules,
  existingTransactions,
}) => {
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedWalletId, setSelectedWalletId] = useState<string>(wallets[0]?.id ?? '');
  const [fileName, setFileName] = useState<string>('');
  const [format, setFormat] = useState<'ofx' | 'csv' | null>(null);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [skippedInvalid, setSkippedInvalid] = useState(0);
  const [hideDuplicates, setHideDuplicates] = useState(false);
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense'),
    [categories]
  );
  const incomeCategories = useMemo(
    () => categories.filter((c) => c.type === 'income'),
    [categories]
  );

  const sortedRules = useMemo(
    () =>
      [...categoryRules].sort(
        (a, b) => normalizeMatchText(b.pattern).length - normalizeMatchText(a.pattern).length
      ),
    [categoryRules]
  );

  const existingFingerprints = useMemo(() => {
    const set = new Set<string>();
    for (const tx of existingTransactions) {
      if (tx.isInvoicePayment) continue;
      set.add(buildBankFingerprint(tx.date, tx.amountCents, tx.type, tx.description));
    }
    return set;
  }, [existingTransactions]);

  if (!isOpen) return null;

  const fallbackCatForType = (type: 'income' | 'expense') => {
    const list = type === 'income' ? incomeCategories : expenseCategories;
    const other = list.find((c) => normalizeMatchText(c.name).includes('outro'));
    return other ?? list[0] ?? categories[0];
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMsg('');
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('Arquivo muito grande. Envie um extrato OFX ou CSV de até 5 MB.');
      return;
    }

    try {
      const text = await file.text();
      const parsed = parseBankStatement(text, file.name);
      if (parsed.lines.length === 0) {
        setErrorMsg(
          'Nenhum lançamento válido foi encontrado. Verifique se o arquivo é um OFX ou CSV com colunas de data, descrição e valor.'
        );
        setRows([]);
        setFormat(null);
        return;
      }

      const seenInFile = new Set<string>();
      const built: ReviewRow[] = parsed.lines.map((line, idx) => {
        const normDesc = normalizeMatchText(line.description);
        const matchedRule = sortedRules.find((rule) => {
          if (rule.type !== line.type) return false;
          const normPattern = normalizeMatchText(rule.pattern);
          return normPattern.length >= 2 && normDesc.includes(normPattern);
        });

        const ruleCategory = matchedRule
          ? categories.find((c) => c.id === matchedRule.categoryId && c.type === line.type)
          : undefined;
        const chosenCat = ruleCategory ?? fallbackCatForType(line.type);

        const dupInDb = existingFingerprints.has(line.fingerprint);
        const fuzzyDup = !dupInDb
          ? findDuplicateTransaction(
              {
                description: line.description,
                date: line.date,
                amountCents: line.amountCents,
                type: line.type,
              },
              existingTransactions
            )
          : null;
        const dupInFile = seenInFile.has(line.fingerprint);
        seenInFile.add(line.fingerprint);

        const isDuplicate = dupInDb || Boolean(fuzzyDup) || dupInFile;
        const duplicateReason = dupInDb
          ? 'Já existe no extrato'
          : fuzzyDup
            ? `Parecido com "${fuzzyDup.description}" (${formatDateBR(fuzzyDup.date)})`
            : dupInFile
              ? 'Repetido no arquivo'
              : undefined;

        return {
          ...line,
          localId: `row-${idx}-${line.fingerprint}`,
          selected: !isDuplicate,
          isDuplicate,
          duplicateReason,
          categoryId: chosenCat?.id ?? '',
          categoryName: chosenCat?.name ?? 'Outros',
          tags: Array.isArray(matchedRule?.tags) ? matchedRule.tags.slice(0, 10) : [],
          matchedRule: Boolean(matchedRule),
        };
      });

      setFileName(file.name);
      setFormat(parsed.format);
      setSkippedInvalid(parsed.skippedCount);
      setRows(built);
      if (!selectedWalletId && wallets[0]) {
        setSelectedWalletId(wallets[0].id);
      }
    } catch (err) {
      setErrorMsg(formatUserErrorMessage(err, 'Não foi possível ler o arquivo selecionado.'));
    }
  };

  const toggleRow = (localId: string) => {
    setRows((prev) =>
      prev.map((r) => (r.localId === localId ? { ...r, selected: !r.selected } : r))
    );
  };

  const updateRowCategory = (localId: string, categoryId: string) => {
    const cat = categories.find((c) => c.id === categoryId);
    if (!cat) return;
    setRows((prev) =>
      prev.map((r) =>
        r.localId === localId
          ? { ...r, categoryId: cat.id, categoryName: cat.name }
          : r
      )
    );
  };

  const selectAllNonDuplicates = () => {
    setRows((prev) => prev.map((r) => ({ ...r, selected: !r.isDuplicate })));
  };

  const clearSelection = () => {
    setRows((prev) => prev.map((r) => ({ ...r, selected: false })));
  };

  const selectedRows = rows.filter((r) => r.selected && r.categoryId);
  const duplicateCount = rows.filter((r) => r.isDuplicate).length;
  const ruleMatchCount = rows.filter((r) => r.matchedRule).length;
  const visibleRows = hideDuplicates ? rows.filter((r) => !r.isDuplicate) : rows;
  const netDeltaCents = selectedRows.reduce(
    (acc, r) => acc + (r.type === 'income' ? r.amountCents : -r.amountCents),
    0
  );

  const handleImport = async () => {
    if (selectedRows.length === 0) return;
    setImporting(true);
    setErrorMsg('');
    try {
      const targetWallet = wallets.find((w) => w.id === selectedWalletId) ?? null;
      const count = await importBankTransactionsBatch(
        uid,
        targetWallet,
        selectedRows.map((r) => ({
          description: r.description,
          amountCents: r.amountCents,
          type: r.type,
          categoryId: r.categoryId,
          categoryName: r.categoryName,
          date: r.date,
          tags: r.tags,
          notes: r.fitId ? `Importado ${format?.toUpperCase() || ''} (${r.fitId})` : `Importado ${format?.toUpperCase() || ''}`.trim(),
        }))
      );
      toast.success(
        `${count} lançamento(s) importado(s)${targetWallet ? ` na carteira ${targetWallet.name}` : ''}.`
      );
      onClose();
    } catch (err) {
      setErrorMsg(formatUserErrorMessage(err, 'Erro ao importar lançamentos.'));
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Importar extrato OFX ou CSV"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#111827] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800/90 px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <FileSpreadsheet className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-100 truncate">
                Importar Extrato OFX / CSV
              </h2>
              <p className="text-xs text-slate-400 truncate">
                Categorização automática, tags pelas suas regras e detecção de duplicados
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar importação"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Controls */}
          <div className="grid gap-3 sm:grid-cols-[1fr_auto] items-end">
            <div>
              <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <WalletIcon className="h-3.5 w-3.5 text-slate-400" />
                Carteira de destino (atualiza o saldo automaticamente)
              </label>
              <select
                value={selectedWalletId}
                onChange={(e) => setSelectedWalletId(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-800/60 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                <option value="">Sem vincular carteira</option>
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({formatCurrencyBRL(w.balanceCents)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".ofx,.qfx,.csv,.txt"
                className="hidden"
                onChange={handleFileChange}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition-colors cursor-pointer"
              >
                <FileUp className="h-4 w-4" />
                {fileName ? 'Trocar arquivo' : 'Selecionar OFX ou CSV'}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-700/80 bg-slate-800/20 px-5 py-10 text-center">
              <FileSpreadsheet className="mx-auto h-9 w-9 text-slate-500" />
              <p className="mt-3 text-sm font-medium text-slate-200">
                Envie o extrato do seu banco (.ofx ou .csv)
              </p>
              <p className="mt-1 text-xs text-slate-400 max-w-md mx-auto">
                Suporta arquivos OFX/QFX e planilhas CSV com separador vírgula ou ponto e vírgula
                (Nubank, Itaú, Inter, Bradesco, C6, Santander e outros).
              </p>
            </div>
          ) : (
            <>
              {/* Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl border border-slate-800 bg-slate-800/35 px-3 py-2.5">
                  <p className="text-[11px] text-slate-400">Arquivo</p>
                  <p className="mt-0.5 text-xs font-semibold text-slate-100 truncate">
                    {format?.toUpperCase()} · {fileName}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-800/35 px-3 py-2.5">
                  <p className="text-[11px] text-slate-400">Selecionados</p>
                  <p className="mt-0.5 text-sm font-semibold font-mono-tabular text-emerald-400">
                    {selectedRows.length} / {rows.length}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-800/35 px-3 py-2.5">
                  <p className="text-[11px] text-slate-400">Duplicados detectados</p>
                  <p className="mt-0.5 text-sm font-semibold font-mono-tabular text-amber-300">
                    {duplicateCount}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-800/35 px-3 py-2.5">
                  <p className="text-[11px] text-slate-400">Impacto líquido</p>
                  <p
                    data-nexo-currency="true"
                    className={`mt-0.5 text-sm font-semibold font-mono-tabular ${
                      netDeltaCents >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {netDeltaCents >= 0 ? '+' : ''}
                    {formatCurrencyBRL(netDeltaCents)}
                  </p>
                </div>
              </div>

              {/* Quick actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={selectAllNonDuplicates}
                    className="rounded-lg border border-slate-700 bg-slate-800/60 px-2.5 py-1.5 text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    Marcar inéditos
                  </button>
                  <button
                    type="button"
                    onClick={clearSelection}
                    className="rounded-lg border border-slate-700 bg-slate-800/60 px-2.5 py-1.5 text-slate-300 hover:bg-slate-800 cursor-pointer"
                  >
                    Limpar seleção
                  </button>
                  {duplicateCount > 0 && (
                    <label className="inline-flex items-center gap-1.5 text-slate-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={hideDuplicates}
                        onChange={(e) => setHideDuplicates(e.target.checked)}
                        className="rounded border-slate-600 accent-emerald-500"
                      />
                      Ocultar duplicados
                    </label>
                  )}
                </div>
                <div className="flex items-center gap-3 text-slate-400">
                  {ruleMatchCount > 0 && (
                    <span className="inline-flex items-center gap-1 text-emerald-400">
                      <Sparkles className="h-3.5 w-3.5" />
                      {ruleMatchCount} com regra aplicada
                    </span>
                  )}
                  {skippedInvalid > 0 && <span>{skippedInvalid} linha(s) ignorada(s)</span>}
                </div>
              </div>

              {/* Rows list */}
              <div className="overflow-x-auto rounded-xl border border-slate-800/90">
                <table className="w-full min-w-[660px] text-left text-xs">
                  <thead className="bg-slate-800/60 text-slate-400">
                    <tr>
                      <th className="w-9 px-3 py-2.5"></th>
                      <th className="px-2 py-2.5 font-medium">Data</th>
                      <th className="px-2 py-2.5 font-medium">Descrição</th>
                      <th className="px-2 py-2.5 font-medium">Categoria</th>
                      <th className="px-3 py-2.5 font-medium text-right">Valor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {visibleRows.map((row) => {
                      const catOptions =
                        row.type === 'income' ? incomeCategories : expenseCategories;
                      return (
                        <tr
                          key={row.localId}
                          className={`${
                            row.isDuplicate ? 'bg-amber-950/15 opacity-75' : 'hover:bg-slate-800/30'
                          }`}
                        >
                          <td className="px-3 py-2.5">
                            <button
                              type="button"
                              onClick={() => toggleRow(row.localId)}
                              aria-label={row.selected ? 'Desmarcar linha' : 'Marcar linha'}
                              className={`flex h-4.5 w-4.5 items-center justify-center rounded border transition-colors cursor-pointer ${
                                row.selected
                                  ? 'border-emerald-500 bg-emerald-500 text-slate-950'
                                  : 'border-slate-600 bg-slate-900'
                              }`}
                            >
                              {row.selected && <Check className="h-3 w-3 stroke-[3]" />}
                            </button>
                          </td>
                          <td className="px-2 py-2.5 font-mono-tabular text-slate-300 whitespace-nowrap">
                            {formatDateBR(row.date)}
                          </td>
                          <td className="px-2 py-2.5">
                            <div className="font-medium text-slate-100">{row.description}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                              {row.isDuplicate && (
                                <span className="text-amber-300">{row.duplicateReason}</span>
                              )}
                              {row.matchedRule && (
                                <span className="text-emerald-400">regra</span>
                              )}
                              {row.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className="text-sky-300 font-mono"
                                >
                                  #{tag}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="px-2 py-2.5">
                            <select
                              value={row.categoryId}
                              onChange={(e) => updateRowCategory(row.localId, e.target.value)}
                              className="w-full max-w-[180px] rounded-lg border border-slate-700 bg-slate-900/70 px-2 py-1 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
                            >
                              {catOptions.map((cat) => (
                                <option key={cat.id} value={cat.id}>
                                  {cat.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td
                            data-nexo-currency="true"
                            className={`px-3 py-2.5 text-right font-mono-tabular font-semibold whitespace-nowrap ${
                              row.type === 'income' ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {row.type === 'income' ? '+' : '-'}
                            {formatCurrencyBRL(row.amountCents)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-800/90 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={importing || selectedRows.length === 0}
            onClick={handleImport}
            className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            {importing
              ? 'Importando...'
              : `Importar ${selectedRows.length} lançamento(s)`}
          </button>
        </div>
      </div>
    </div>
  );
};
