import React, { useEffect, useState } from 'react';
import { Download, Loader2, Trash2, X } from 'lucide-react';
import { Transaction, TransactionReceipt } from '../../types/finance';
import {
  deleteTransactionReceipt,
  getTransactionReceipt,
} from '../../services/firestoreService';
import { formatCurrencyBRL, formatDateBR, formatUserErrorMessage } from '../../lib/formatters';
import { useConfirm, useToast } from '../AppFeedback';

interface CardReceiptLightboxProps {
  uid: string;
  transaction: Transaction | null;
  onClose: () => void;
}

export const CardReceiptLightbox: React.FC<CardReceiptLightboxProps> = ({
  uid,
  transaction,
  onClose,
}) => {
  const toast = useToast();
  const confirm = useConfirm();
  const [receipt, setReceipt] = useState<TransactionReceipt | null>(null);
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!transaction) {
      setReceipt(null);
      setErrorMsg('');
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMsg('');
    getTransactionReceipt(uid, transaction.id)
      .then((res) => {
        if (cancelled) return;
        if (!res) {
          setErrorMsg('Comprovante não encontrado para este lançamento.');
        }
        setReceipt(res);
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMsg(formatUserErrorMessage(err, 'Erro ao carregar comprovante.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [uid, transaction]);

  useEffect(() => {
    if (!transaction) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [transaction, onClose]);

  if (!transaction) return null;

  const handleDownload = () => {
    if (!receipt) return;
    const link = document.createElement('a');
    link.href = receipt.dataUrl;
    link.download = receipt.fileName || `comprovante-${transaction.date}.jpg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleDelete = async () => {
    const ok = await confirm({
      title: 'Remover comprovante',
      message: `Remover o comprovante anexado a "${transaction.description}"?`,
      confirmLabel: 'Remover',
      tone: 'danger',
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await deleteTransactionReceipt(uid, transaction.id);
      toast.success('Comprovante removido.');
      onClose();
    } catch (err) {
      toast.error(formatUserErrorMessage(err, 'Não foi possível remover o comprovante.'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Visualizar comprovante"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-800 bg-[#111827] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-100 truncate">
              {transaction.description}
            </h3>
            <p className="text-xs font-mono-tabular text-slate-400">
              {formatDateBR(transaction.date)} · {formatCurrencyBRL(transaction.amountCents)}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {receipt && (
              <>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleDelete}
                  aria-label="Remover comprovante"
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar comprovante"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex min-h-[280px] max-h-[75vh] items-center justify-center bg-slate-950/60 p-4 overflow-auto">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              Carregando comprovante...
            </div>
          ) : errorMsg ? (
            <p className="text-sm text-slate-400 text-center">{errorMsg}</p>
          ) : receipt ? (
            <img
              src={receipt.dataUrl}
              alt={`Comprovante de ${transaction.description}`}
              className="max-h-[68vh] w-auto rounded-lg object-contain"
            />
          ) : null}
        </div>
      </div>
    </div>
  );
};
