import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Plus,
  LayoutDashboard,
  ArrowLeftRight,
  CreditCard as CardIcon,
  CalendarRange,
  Tags,
  BarChart3,
  Bot,
  Users,
  User,
  Eye,
  EyeOff,
  Sun,
  Moon,
  Download,
  X,
} from 'lucide-react';
import { AppTab, Transaction } from '../types/finance';
import { formatCurrencyBRL, formatDateBR } from '../lib/formatters';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  transactions: Transaction[];
  privacyMode: boolean;
  theme: 'dark' | 'light';
  onNavigate: (tab: AppTab) => void;
  onNewTransaction: () => void;
  onSelectTransaction: (tx: Transaction) => void;
  onTogglePrivacy: () => void;
  onToggleTheme: () => void;
  onDownloadBackup: () => void;
}

interface ActionItem {
  id: string;
  label: string;
  hint?: string;
  icon: React.ComponentType<{ className?: string }>;
  run: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  transactions,
  privacyMode,
  theme,
  onNavigate,
  onNewTransaction,
  onSelectTransaction,
  onTogglePrivacy,
  onToggleTheme,
  onDownloadBackup,
}) => {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const actions = useMemo<ActionItem[]>(
    () => [
      { id: 'new-tx', label: 'Novo lançamento', hint: 'Receita, despesa ou voz', icon: Plus, run: onNewTransaction },
      { id: 'nav-dashboard', label: 'Ir para Visão Geral', icon: LayoutDashboard, run: () => onNavigate('dashboard') },
      { id: 'nav-transactions', label: 'Ir para Lançamentos', icon: ArrowLeftRight, run: () => onNavigate('transactions') },
      { id: 'nav-cards', label: 'Ir para Faturas e Cartões', icon: CardIcon, run: () => onNavigate('cards') },
      { id: 'nav-planning', label: 'Ir para Planejamento', hint: 'Carteiras, dívidas, provisão e mapa', icon: CalendarRange, run: () => onNavigate('planning') },
      { id: 'nav-categories', label: 'Ir para Categorias', icon: Tags, run: () => onNavigate('categories') },
      { id: 'nav-reports', label: 'Ir para Relatórios e Ano', icon: BarChart3, run: () => onNavigate('reports') },
      { id: 'nav-assistant', label: 'Ir para Assistente IA', icon: Bot, run: () => onNavigate('assistant') },
      { id: 'nav-family', label: 'Ir para Família', icon: Users, run: () => onNavigate('family') },
      { id: 'nav-profile', label: 'Ir para Perfil e Backup', icon: User, run: () => onNavigate('profile') },
      {
        id: 'toggle-privacy',
        label: privacyMode ? 'Mostrar valores na tela' : 'Ocultar valores na tela',
        icon: privacyMode ? Eye : EyeOff,
        run: onTogglePrivacy,
      },
      {
        id: 'toggle-theme',
        label: theme === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro',
        icon: theme === 'dark' ? Sun : Moon,
        run: onToggleTheme,
      },
      { id: 'backup', label: 'Baixar backup (JSON)', icon: Download, run: onDownloadBackup },
    ],
    [onNavigate, onNewTransaction, onTogglePrivacy, onToggleTheme, onDownloadBackup, privacyMode, theme]
  );

  const normalizedQuery = query.trim().toLowerCase();

  const filteredActions = useMemo(() => {
    if (!normalizedQuery) return actions;
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(normalizedQuery) ||
        (a.hint && a.hint.toLowerCase().includes(normalizedQuery))
    );
  }, [actions, normalizedQuery]);

  const matchedTransactions = useMemo(() => {
    if (!normalizedQuery) return transactions.slice(0, 5);
    return transactions
      .filter(
        (t) =>
          t.description.toLowerCase().includes(normalizedQuery) ||
          t.categoryName.toLowerCase().includes(normalizedQuery) ||
          (t.cardName && t.cardName.toLowerCase().includes(normalizedQuery))
      )
      .slice(0, 8);
  }, [transactions, normalizedQuery]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 backdrop-blur-xs pt-16 sm:pt-24 px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-slate-800 bg-[#111827] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar lançamento ou ação rápida..."
            className="flex-1 bg-transparent text-sm text-slate-100 placeholder-slate-500 outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 cursor-pointer"
            aria-label="Fechar busca"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[65vh] overflow-y-auto divide-y divide-slate-800/80">
          <div className="p-2">
            <p className="px-2.5 py-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Ações e telas
            </p>
            {filteredActions.length === 0 ? (
              <p className="px-3 py-2 text-xs text-slate-500">Nenhuma ação encontrada.</p>
            ) : (
              filteredActions.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      item.run();
                      onClose();
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left text-sm text-slate-200 hover:bg-slate-800/80 transition-colors cursor-pointer"
                  >
                    <Icon className="w-4 h-4 text-blue-400 shrink-0" />
                    <span className="flex-1 font-medium">{item.label}</span>
                    {item.hint && <span className="text-xs text-slate-500">{item.hint}</span>}
                  </button>
                );
              })
            )}
          </div>

          <div className="p-2">
            <p className="px-2.5 py-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500">
              {normalizedQuery ? 'Lançamentos encontrados' : 'Últimos lançamentos'}
            </p>
            {matchedTransactions.length === 0 ? (
              <p className="px-3 py-2 text-xs text-slate-500">Nenhum lançamento encontrado.</p>
            ) : (
              matchedTransactions.map((tx) => (
                <button
                  key={tx.id}
                  type="button"
                  onClick={() => {
                    onSelectTransaction(tx);
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-left hover:bg-slate-800/80 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-sm text-slate-200 truncate">{tx.description}</p>
                    <p className="text-xs text-slate-500 truncate">
                      {formatDateBR(tx.date)} • {tx.categoryName}
                      {tx.cardName ? ` • ${tx.cardName}` : ''}
                    </p>
                  </div>
                  <span
                    className={`font-mono-tabular text-sm font-medium shrink-0 ${
                      tx.type === 'income' ? 'text-emerald-400' : 'text-slate-200'
                    }`}
                  >
                    {tx.type === 'income' ? '+' : '-'}
                    {formatCurrencyBRL(tx.amountCents)}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="flex items-center justify-between px-4 py-2 border-t border-slate-800 bg-slate-900/50 text-[11px] text-slate-500">
          <span>Dica: use Ctrl+K (ou Cmd+K) em qualquer tela</span>
          <span>ESC para fechar</span>
        </div>
      </div>
    </div>
  );
};
