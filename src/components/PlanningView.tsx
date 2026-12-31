import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  CalendarDays,
  CheckCircle2,
  CloudUpload,
  Landmark,
  Pencil,
  Plus,
  ShieldCheck,
  Snowflake,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wallet as WalletIcon,
  Zap,
  CalendarRange,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  createAnnualProvision,
  createDebt,
  createWallet,
  deleteAnnualProvision,
  deleteDebt,
  deleteWallet,
  payDebtInstallment,
  transferBetweenWallets,
  updateDebt,
  updateWallet,
} from '../services/firestoreService';
import {
  formatCentsForInput,
  formatCurrencyBRL,
  formatUserErrorMessage,
  getFullMonthLabel,
  getTodaySaoPauloISO,
  parseBRLInputToCents,
} from '../lib/formatters';
import {
  AnnualProvision,
  Category,
  CreditCard,
  DebtItem,
  InvestmentItem,
  RecurringTransaction,
  Transaction,
  TransactionType,
  NetWorthSnapshot,
  SupportedCurrency,
  Wallet,
  WalletKind,
} from '../types/finance';
import { DueCalendarPanel } from './DueCalendarPanel';
import { InvestmentsPanel } from './InvestmentsPanel';
import { NetWorthEvolutionCard } from './planning/NetWorthEvolutionCard';
import { AnnualBudgetMatrixPanel } from './planning/AnnualBudgetMatrixPanel';
import { convertToBRLCents, DEFAULT_FX_RATES, formatCurrencyByCode, FxRatesMap } from '../lib/fxRates';
import { useConfirm, useToast } from './AppFeedback';

interface PlanningViewProps {
  uid: string;
  wallets: Wallet[];
  debts: DebtItem[];
  transactions: Transaction[];
  categories: Category[];
  cards?: CreditCard[];
  investments?: InvestmentItem[];
  netWorthSnapshots?: NetWorthSnapshot[];
  fxRates?: FxRatesMap;
  recurringTransactions: RecurringTransaction[];
  annualProvisions?: AnnualProvision[];
  selectedMonth: number;
  selectedYear: number;
  onQuickLaunch?: (preset?: {
    date?: string;
    description?: string;
    amountCents?: number;
    type?: TransactionType;
  }) => void;
}

const WALLET_KIND_LABELS: Record<WalletKind, string> = {
  checking: 'Conta Corrente',
  savings: 'Poupança',
  cash: 'Dinheiro',
  voucher: 'VR / VA',
  investment: 'Investimentos',
};

const WALLET_COLORS = ['#2563EB', '#10B981', '#8B5CF6', '#F59E0B', '#EC4899', '#06B6D4'];
const WEEKDAY_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTH_LABELS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

interface PayoffSimulation {
  months: number;
  totalInterestCents: number;
  orderNames: string[];
  capped: boolean;
}

function simulateDebtPayoff(
  debts: DebtItem[],
  extraMonthlyCents: number,
  strategy: 'avalanche' | 'snowball'
): PayoffSimulation {
  const active = debts
    .filter((d) => d.balanceCents > 0)
    .map((d) => ({
      name: d.name,
      balance: d.balanceCents,
      rate: Math.max(0, d.monthlyInterestPct) / 100,
      minPay: Math.max(100, d.minPaymentCents || Math.ceil(d.balanceCents * 0.05)),
    }));

  if (active.length === 0) {
    return { months: 0, totalInterestCents: 0, orderNames: [], capped: false };
  }

  const ordered = [...active].sort((a, b) =>
    strategy === 'avalanche' ? b.rate - a.rate : a.balance - b.balance
  );
  const orderNames = ordered.map((d) => d.name);

  let totalInterest = 0;
  let months = 0;
  const maxMonths = 240;

  while (ordered.some((d) => d.balance > 0) && months < maxMonths) {
    months += 1;
    let extraPool = Math.max(0, extraMonthlyCents);

    // Apply monthly interest
    for (const d of ordered) {
      if (d.balance <= 0) continue;
      const interest = Math.round(d.balance * d.rate);
      d.balance += interest;
      totalInterest += interest;
    }

    // Pay minimum on each active debt; freed minimums roll into extraPool
    for (const d of ordered) {
      if (d.balance <= 0) {
        extraPool += d.minPay;
        continue;
      }
      const pay = Math.min(d.balance, d.minPay);
      d.balance -= pay;
      if (pay < d.minPay) {
        extraPool += d.minPay - pay;
      }
    }

    // Apply extra pool to target debt in order
    for (const d of ordered) {
      if (d.balance <= 0 || extraPool <= 0) continue;
      const pay = Math.min(d.balance, extraPool);
      d.balance -= pay;
      extraPool -= pay;
    }
  }

  return {
    months,
    totalInterestCents: totalInterest,
    orderNames,
    capped: ordered.some((d) => d.balance > 0),
  };
}

const ESSENTIAL_KEYWORDS = [
  'moradia',
  'aluguel',
  'condomínio',
  'condominio',
  'energia',
  'luz',
  'água',
  'agua',
  'gás',
  'gas',
  'internet',
  'mercado',
  'supermercado',
  'alimentação',
  'alimentacao',
  'saúde',
  'saude',
  'farmácia',
  'farmacia',
  'plano de saúde',
  'transporte',
  'combustível',
  'combustivel',
  'educação',
  'educacao',
  'escola',
  'imposto',
  'seguro',
];

function isTxEssential(tx: Transaction, categoriesById: Map<string, Category>): boolean {
  if (tx.spendingGroup === 'essencial') return true;
  if (tx.spendingGroup === 'nao_essencial') return false;
  const cat = categoriesById.get(tx.categoryId);
  if (cat?.spendingGroup === 'essencial') return true;
  if (cat?.spendingGroup === 'nao_essencial') return false;
  const text = `${tx.categoryName} ${tx.description}`.toLowerCase();
  return ESSENTIAL_KEYWORDS.some((kw) => text.includes(kw));
}

function getMonthKeyOffset(baseYear: number, baseMonth: number, offset: number): { key: string; label: string; year: number; month: number } {
  const d = new Date(baseYear, baseMonth - 1 + offset, 1);
  const year = d.getFullYear();
  const month = d.getMonth() + 1;
  return {
    key: `${year}-${String(month).padStart(2, '0')}`,
    label: `${MONTH_LABELS[month - 1]}/${String(year).slice(2)}`,
    year,
    month,
  };
}

export function PlanningView({
  uid,
  wallets,
  debts,
  transactions,
  categories,
  cards = [],
  investments = [],
  netWorthSnapshots = [],
  fxRates = DEFAULT_FX_RATES,
  recurringTransactions,
  annualProvisions = [],
  selectedMonth,
  selectedYear,
  onQuickLaunch,
}: PlanningViewProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const [subTab, setSubTab] = useState<
    'wallets' | 'investments' | 'annual' | 'calendar' | 'debts' | 'provision' | 'heatmap'
  >('wallets');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Emergency reserve state
  const [reserveMonths, setReserveMonths] = useState<3 | 6 | 12>(6);
  const [reserveOnlyLiquid, setReserveOnlyLiquid] = useState(true);

  // Wallets state
  const walletFormRef = useRef<HTMLFormElement | null>(null);
  const walletNameInputRef = useRef<HTMLInputElement | null>(null);
  const [editingWalletId, setEditingWalletId] = useState<string | null>(null);
  const [wName, setWName] = useState('');
  const [wKind, setWKind] = useState<WalletKind>('checking');
  const [wCurrency, setWCurrency] = useState<SupportedCurrency>('BRL');
  const [wBalance, setWBalance] = useState('');
  const [wColor, setWColor] = useState(WALLET_COLORS[0]);
  const [savingWallet, setSavingWallet] = useState(false);

  const focusWalletForm = (resetForNew = false) => {
    setSubTab('wallets');
    setErrorMsg(null);
    setSuccessMsg(null);
    if (resetForNew) {
      setEditingWalletId(null);
      setWName('');
      setWBalance('');
      setWKind('checking');
      setWCurrency('BRL');
      setWColor(WALLET_COLORS[0]);
    }
    requestAnimationFrame(() => {
      walletFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      walletNameInputRef.current?.focus();
    });
  };

  // Transfer state
  const [tfFromId, setTfFromId] = useState('');
  const [tfToId, setTfToId] = useState('');
  const [tfAmount, setTfAmount] = useState('');
  const [savingTransfer, setSavingTransfer] = useState(false);

  // Debts state
  const [editingDebtId, setEditingDebtId] = useState<string | null>(null);
  const [dName, setDName] = useState('');
  const [dBalance, setDBalance] = useState('');
  const [dRate, setDRate] = useState('2,5');
  const [dMinPay, setDMinPay] = useState('');
  const [dDueDay, setDDueDay] = useState('10');
  const [extraMonthlyInput, setExtraMonthlyInput] = useState('300,00');
  const [savingDebt, setSavingDebt] = useState(false);

  // Quick debt payment state
  const [payingDebtId, setPayingDebtId] = useState<string | null>(null);
  const [payAmountInput, setPayAmountInput] = useState('');
  const [payDate, setPayDate] = useState(getTodaySaoPauloISO());
  const [payWalletId, setPayWalletId] = useState('');
  const [payCategoryId, setPayCategoryId] = useState('');
  const [submittingDebtPay, setSubmittingDebtPay] = useState(false);

  // Annual provision extras (cloud-synced, with legacy localStorage migration detection)
  const [thirteenthSalaryInput, setThirteenthSalaryInput] = useState('');
  const [legacyProvisions, setLegacyProvisions] = useState<
    Array<{ id: string; label: string; month: number; amountCents: number }>
  >(() => {
    try {
      const saved = window.localStorage.getItem(`nexo_custom_provisions_${uid}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [provLabel, setProvLabel] = useState('');
  const [provMonth, setProvMonth] = useState('1');
  const [provAmount, setProvAmount] = useState('');
  const [savingProvision, setSavingProvision] = useState(false);
  const [migratingProvisions, setMigratingProvisions] = useState(false);

  const totalAssetsCents = useMemo(
    () =>
      wallets.reduce(
        (sum, w) => sum + convertToBRLCents(w.balanceCents, w.currency, fxRates),
        0
      ),
    [wallets, fxRates]
  );
  const totalInvestmentsCents = useMemo(
    () => investments.reduce((sum, inv) => sum + inv.currentCents, 0),
    [investments]
  );
  const totalDebtsCents = useMemo(
    () => debts.reduce((sum, d) => sum + d.balanceCents, 0),
    [debts]
  );
  const netWorthCents = totalAssetsCents + totalInvestmentsCents - totalDebtsCents;

  const extraMonthlyCents = useMemo(() => parseBRLInputToCents(extraMonthlyInput) || 0, [extraMonthlyInput]);
  const avalanche = useMemo(
    () => simulateDebtPayoff(debts, extraMonthlyCents, 'avalanche'),
    [debts, extraMonthlyCents]
  );
  const snowball = useMemo(
    () => simulateDebtPayoff(debts, extraMonthlyCents, 'snowball'),
    [debts, extraMonthlyCents]
  );

  const categoriesById = useMemo(() => {
    const map = new Map<string, Category>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense'),
    [categories]
  );

  // Provision items (yearly recurrings + cloud-synced annualProvisions)
  const annualItems = useMemo(() => {
    const fromRecurring = recurringTransactions
      .filter((r) => r.active && r.type === 'expense' && r.frequency === 'yearly')
      .map((r) => ({
        id: `rec_${r.id}`,
        label: r.description,
        month: r.targetMonth && r.targetMonth >= 1 ? r.targetMonth : 1,
        amountCents: r.amountCents,
        source: 'Recorrente anual',
      }));
    const fromCloud = annualProvisions.map((c) => ({
      id: c.id,
      label: c.title,
      month: c.dueMonth,
      amountCents: c.annualAmountCents,
      source: 'Salvo na nuvem',
    }));
    return [...fromRecurring, ...fromCloud].sort((a, b) => a.month - b.month);
  }, [recurringTransactions, annualProvisions]);

  const totalAnnualProvisionCents = useMemo(
    () => annualItems.reduce((sum, item) => sum + item.amountCents, 0),
    [annualItems]
  );
  const monthlyReserveNeededCents = Math.round(totalAnnualProvisionCents / 12);
  const thirteenthCents = useMemo(() => parseBRLInputToCents(thirteenthSalaryInput) || 0, [thirteenthSalaryInput]);

  // Emergency reserve metrics based on real average essential monthly expenses (last 6 months up to today)
  const emergencyReserve = useMemo(() => {
    const todayKey = getTodaySaoPauloISO().slice(0, 7);
    const recentMonthKeys = new Set<string>();
    const [curY, curM] = todayKey.split('-').map(Number);
    for (let i = 0; i < 6; i += 1) {
      recentMonthKeys.add(getMonthKeyOffset(curY, curM, -i).key);
    }

    const essentialByMonth = new Map<string, number>();
    const totalByMonth = new Map<string, number>();

    for (const tx of transactions) {
      if (tx.isInvoicePayment || tx.isTransfer || tx.type !== 'expense') continue;
      const mk = tx.date.slice(0, 7);
      if (!recentMonthKeys.has(mk)) continue;
      totalByMonth.set(mk, (totalByMonth.get(mk) ?? 0) + tx.amountCents);
      if (isTxEssential(tx, categoriesById)) {
        essentialByMonth.set(mk, (essentialByMonth.get(mk) ?? 0) + tx.amountCents);
      }
    }

    const activeEssentialMonths = essentialByMonth.size;
    const activeTotalMonths = totalByMonth.size;
    const usingFallbackTotal = activeEssentialMonths === 0;

    const avgMonthlyEssentialCents = usingFallbackTotal
      ? activeTotalMonths > 0
        ? Math.round(
            Array.from(totalByMonth.values()).reduce((s, v) => s + v, 0) / activeTotalMonths
          )
        : 0
      : Math.round(
          Array.from(essentialByMonth.values()).reduce((s, v) => s + v, 0) / activeEssentialMonths
        );

    const savedWalletsCents = wallets
      .filter((w) =>
        reserveOnlyLiquid ? w.kind === 'savings' || w.kind === 'investment' : w.balanceCents > 0
      )
      .reduce(
        (s, w) => s + Math.max(0, convertToBRLCents(w.balanceCents, w.currency, fxRates)),
        0
      );
    const savedReserveCents = savedWalletsCents + totalInvestmentsCents;

    const targetCents = avgMonthlyEssentialCents * reserveMonths;
    const missingCents = Math.max(0, targetCents - savedReserveCents);
    const coverageMonths =
      avgMonthlyEssentialCents > 0 ? savedReserveCents / avgMonthlyEssentialCents : 0;
    const progressPct =
      targetCents > 0 ? Math.min(100, Math.round((savedReserveCents / targetCents) * 100)) : 0;

    return {
      avgMonthlyEssentialCents,
      savedReserveCents,
      targetCents,
      missingCents,
      coverageMonths,
      progressPct,
      usingFallbackTotal,
      monthsSampled: usingFallbackTotal ? activeTotalMonths : activeEssentialMonths,
    };
  }, [transactions, categoriesById, wallets, reserveMonths, reserveOnlyLiquid]);

  // Historical Net Worth Evolution (last 6 months backwards from current netWorthCents)
  const netWorthEvolution = useMemo(() => {
    const todayKey = getTodaySaoPauloISO().slice(0, 7);
    const [curY, curM] = todayKey.split('-').map(Number);

    const months = Array.from({ length: 6 }, (_, idx) => getMonthKeyOffset(curY, curM, idx - 5));
    const netByMonth = new Map<string, number>();

    for (const tx of transactions) {
      if (tx.isInvoicePayment || tx.isTransfer) continue;
      const mk = tx.date.slice(0, 7);
      const delta = tx.type === 'income' ? tx.amountCents : -tx.amountCents;
      netByMonth.set(mk, (netByMonth.get(mk) ?? 0) + delta);
    }

    // Reconstruct end-of-month net worth walking backward from current month
    const points: Array<{ label: string; monthKey: string; netWorth: number; flow: number }> = [];
    let runningEnd = netWorthCents;
    for (let i = months.length - 1; i >= 0; i -= 1) {
      const m = months[i];
      const flow = netByMonth.get(m.key) ?? 0;
      points.unshift({
        label: m.label,
        monthKey: m.key,
        netWorth: Math.round(runningEnd / 100),
        flow: Math.round(flow / 100),
      });
      runningEnd -= flow;
    }
    return points;
  }, [transactions, netWorthCents]);

  // 12-month Net Worth Projection
  const netWorthProjection = useMemo(() => {
    const todayKey = getTodaySaoPauloISO().slice(0, 7);
    const [curY, curM] = todayKey.split('-').map(Number);
    const pastKeys = new Set(
      Array.from({ length: 6 }, (_, idx) => getMonthKeyOffset(curY, curM, -idx).key)
    );

    const incByMonth = new Map<string, number>();
    const nonInstallmentExpByMonth = new Map<string, number>();
    const futureInstallmentsByMonth = new Map<string, number>();

    for (const tx of transactions) {
      if (tx.isInvoicePayment || tx.isTransfer) continue;
      const mk = tx.date.slice(0, 7);
      if (tx.type === 'income' && pastKeys.has(mk)) {
        incByMonth.set(mk, (incByMonth.get(mk) ?? 0) + tx.amountCents);
      } else if (tx.type === 'expense') {
        if (tx.installmentGroupId && mk > todayKey) {
          futureInstallmentsByMonth.set(mk, (futureInstallmentsByMonth.get(mk) ?? 0) + tx.amountCents);
        } else if (pastKeys.has(mk) && !tx.installmentGroupId) {
          nonInstallmentExpByMonth.set(mk, (nonInstallmentExpByMonth.get(mk) ?? 0) + tx.amountCents);
        }
      }
    }

    const avgMonthlyIncomeCents =
      incByMonth.size > 0
        ? Math.round(Array.from(incByMonth.values()).reduce((s, v) => s + v, 0) / incByMonth.size)
        : recurringTransactions
            .filter((r) => r.active && r.type === 'income' && r.frequency === 'monthly')
            .reduce((s, r) => s + r.amountCents, 0);

    const avgVariableExpenseCents =
      nonInstallmentExpByMonth.size > 0
        ? Math.round(
            Array.from(nonInstallmentExpByMonth.values()).reduce((s, v) => s + v, 0) /
              nonInstallmentExpByMonth.size
          )
        : 0;

    const monthlyRecurringExpCents = recurringTransactions
      .filter((r) => r.active && r.type === 'expense' && r.frequency === 'monthly')
      .reduce((s, r) => s + r.amountCents, 0);

    // Avoid double-counting if variable expenses already exist: take max of avg variable vs recurring
    const baseMonthlyExpenseCents = Math.max(avgVariableExpenseCents, monthlyRecurringExpCents);
    const totalDebtMinPayCents = debts
      .filter((d) => d.balanceCents > 0)
      .reduce((s, d) => s + (d.minPaymentCents || 0), 0);

    let projected = netWorthCents;
    const points: Array<{ label: string; projected: number; monthlyDelta: number }> = [];
    for (let i = 1; i <= 12; i += 1) {
      const m = getMonthKeyOffset(curY, curM, i);
      const installments = futureInstallmentsByMonth.get(m.key) ?? 0;
      const monthlyDeltaCents =
        avgMonthlyIncomeCents -
        baseMonthlyExpenseCents -
        installments -
        monthlyReserveNeededCents -
        totalDebtMinPayCents;
      projected += monthlyDeltaCents;
      points.push({
        label: m.label,
        projected: Math.round(projected / 100),
        monthlyDelta: Math.round(monthlyDeltaCents / 100),
      });
    }

    return {
      points,
      avgMonthlyIncomeCents,
      baseMonthlyExpenseCents,
      endProjectedCents: projected,
      totalDebtMinPayCents,
    };
  }, [transactions, recurringTransactions, debts, netWorthCents, monthlyReserveNeededCents]);

  // Heatmap & weekday spending for selected month
  const heatmapData = useMemo(() => {
    const monthKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
    const daysInMonth = new Date(selectedYear, selectedMonth, 0).getDate();
    const firstWeekday = new Date(selectedYear, selectedMonth - 1, 1).getDay();

    const byDay = new Map<number, number>();
    const byWeekday = [0, 0, 0, 0, 0, 0, 0];

    for (const tx of transactions) {
      if (tx.isInvoicePayment || tx.isTransfer || tx.type !== 'expense') continue;
      if (!tx.date.startsWith(monthKey)) continue;
      const day = Number(tx.date.slice(8, 10));
      byDay.set(day, (byDay.get(day) ?? 0) + tx.amountCents);
      const wd = new Date(selectedYear, selectedMonth - 1, day).getDay();
      byWeekday[wd] += tx.amountCents;
    }

    const maxDaySpend = Math.max(1, ...Array.from(byDay.values()));
    const maxWeekdaySpend = Math.max(1, ...byWeekday);

    return {
      daysInMonth,
      firstWeekday,
      byDay,
      byWeekday,
      maxDaySpend,
      maxWeekdaySpend,
      zeroDays: daysInMonth - byDay.size,
    };
  }, [transactions, selectedMonth, selectedYear]);

  const handleSaveWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!wName.trim()) {
      setErrorMsg('Informe o nome do banco ou conta.');
      return;
    }
    const cleanBal = wBalance.trim().startsWith('-')
      ? -(parseBRLInputToCents(wBalance.replace('-', '')) || 0)
      : parseBRLInputToCents(wBalance) || 0;

    setSavingWallet(true);
    try {
      if (editingWalletId) {
        await updateWallet(uid, editingWalletId, {
          name: wName,
          kind: wKind,
          balanceCents: cleanBal,
          currency: wCurrency,
          color: wColor,
        });
        toast.success('Banco atualizado.');
      } else {
        await createWallet(uid, {
          name: wName,
          kind: wKind,
          balanceCents: cleanBal,
          currency: wCurrency,
          color: wColor,
        });
        toast.success('Banco cadastrado.');
      }
      setEditingWalletId(null);
      setWName('');
      setWBalance('');
      setWKind('checking');
      setWCurrency('BRL');
    } catch (err) {
      toast.error(formatUserErrorMessage(err, 'Erro ao salvar banco.'));
    } finally {
      setSavingWallet(false);
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    const fromW = wallets.find((w) => w.id === tfFromId);
    const toW = wallets.find((w) => w.id === tfToId);
    const amountCents = parseBRLInputToCents(tfAmount);
    if (!fromW || !toW || !amountCents) {
      setErrorMsg('Selecione origem, destino e um valor válido.');
      return;
    }
    const fallbackCat = categories.find((c) => c.type === 'expense') || categories[0];
    if (!fallbackCat) {
      setErrorMsg('Cadastre ao menos uma categoria antes de transferir.');
      return;
    }
    setSavingTransfer(true);
    try {
      await transferBetweenWallets(
        uid,
        fromW,
        toW,
        amountCents,
        { id: fallbackCat.id, name: fallbackCat.name },
        getTodaySaoPauloISO()
      );
      setTfAmount('');
      setSuccessMsg(`Transferência de ${formatCurrencyBRL(amountCents)} concluída sem afetar seus gastos.`);
    } catch (err) {
      setErrorMsg(formatUserErrorMessage(err, 'Erro ao realizar transferência.'));
    } finally {
      setSavingTransfer(false);
    }
  };

  const handleSaveDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    const bal = parseBRLInputToCents(dBalance);
    const minPay = parseBRLInputToCents(dMinPay);
    const rate = Number.parseFloat(dRate.replace(',', '.'));
    if (!dName.trim() || !bal || !minPay || !Number.isFinite(rate) || rate < 0) {
      setErrorMsg('Preencha nome, saldo devedor, juros mensais e parcela mínima.');
      return;
    }
    setSavingDebt(true);
    try {
      const payload = {
        name: dName,
        balanceCents: bal,
        monthlyInterestPct: rate,
        minPaymentCents: minPay,
        dueDay: Math.max(0, Math.min(31, Number(dDueDay) || 0)),
      };
      if (editingDebtId) {
        await updateDebt(uid, editingDebtId, payload);
        setSuccessMsg('Dívida atualizada.');
      } else {
        await createDebt(uid, payload);
        setSuccessMsg('Dívida adicionada ao simulador.');
      }
      setEditingDebtId(null);
      setDName('');
      setDBalance('');
      setDRate('2,5');
      setDMinPay('');
      setDDueDay('10');
    } catch (err) {
      setErrorMsg(formatUserErrorMessage(err, 'Erro ao salvar dívida.'));
    } finally {
      setSavingDebt(false);
    }
  };

  const handleOpenDebtPay = (debt: DebtItem) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setPayingDebtId(debt.id);
    setPayAmountInput(formatCentsForInput(Math.min(debt.balanceCents, debt.minPaymentCents || debt.balanceCents)));
    setPayDate(getTodaySaoPauloISO());
    setPayWalletId(wallets[0]?.id || '');
    const defaultCat =
      expenseCategories.find((c) => /dívida|divida|empréstimo|emprestimo|financiamento|outros/i.test(c.name)) ||
      expenseCategories[0];
    setPayCategoryId(defaultCat?.id || '');
  };

  const handleConfirmDebtPay = async (e: React.FormEvent, debt: DebtItem) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    const amountCents = parseBRLInputToCents(payAmountInput);
    if (!amountCents || amountCents <= 0) {
      setErrorMsg('Informe um valor válido para dar baixa na dívida.');
      return;
    }
    const cat = expenseCategories.find((c) => c.id === payCategoryId) || expenseCategories[0];
    if (!cat) {
      setErrorMsg('Cadastre ao menos uma categoria de despesa antes de registrar o pagamento.');
      return;
    }
    const wallet = payWalletId ? wallets.find((w) => w.id === payWalletId) || null : null;
    setSubmittingDebtPay(true);
    try {
      await payDebtInstallment(
        uid,
        debt,
        amountCents,
        { id: cat.id, name: cat.name },
        payDate || getTodaySaoPauloISO(),
        wallet
      );
      setPayingDebtId(null);
      setSuccessMsg(
        `Baixa de ${formatCurrencyBRL(amountCents)} registrada em "${debt.name}"${
          wallet ? ` e debitada de ${wallet.name}` : ''
        }.`
      );
    } catch (err) {
      setErrorMsg(formatUserErrorMessage(err, 'Erro ao registrar pagamento da dívida.'));
    } finally {
      setSubmittingDebtPay(false);
    }
  };

  const handleAddProvision = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    const amountCents = parseBRLInputToCents(provAmount);
    if (!provLabel.trim() || !amountCents) {
      setErrorMsg('Informe o nome e o valor anual da provisão.');
      return;
    }
    setSavingProvision(true);
    try {
      await createAnnualProvision(uid, {
        title: provLabel.trim(),
        dueMonth: Math.max(1, Math.min(12, Number(provMonth) || 1)),
        annualAmountCents: amountCents,
      });
      setProvLabel('');
      setProvAmount('');
      setSuccessMsg('Provisão anual salva na nuvem.');
    } catch (err) {
      setErrorMsg(formatUserErrorMessage(err, 'Erro ao salvar provisão anual.'));
    } finally {
      setSavingProvision(false);
    }
  };

  const handleRemoveProvision = async (id: string) => {
    const ok = await confirm({
      title: 'Remover provisão anual',
      message: 'Deseja remover esta provisão anual do seu planejamento?',
      confirmLabel: 'Remover',
      tone: 'danger',
    });
    if (!ok) return;
    setErrorMsg(null);
    try {
      await deleteAnnualProvision(uid, id);
      toast.success('Provisão removida.');
    } catch (err) {
      toast.error(formatUserErrorMessage(err, 'Erro ao remover provisão anual.'));
    }
  };

  const handleMigrateLegacyProvisions = async () => {
    if (legacyProvisions.length === 0) return;
    setErrorMsg(null);
    setMigratingProvisions(true);
    try {
      for (const item of legacyProvisions) {
        await createAnnualProvision(uid, {
          title: item.label,
          dueMonth: Math.max(1, Math.min(12, item.month || 1)),
          annualAmountCents: item.amountCents,
        });
      }
      window.localStorage.removeItem(`nexo_custom_provisions_${uid}`);
      setLegacyProvisions([]);
      setSuccessMsg('Provisões antigas migradas para a nuvem com sucesso.');
    } catch (err) {
      setErrorMsg(formatUserErrorMessage(err, 'Erro ao migrar provisões antigas.'));
    } finally {
      setMigratingProvisions(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">Planejamento</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Controle bancos, patrimônio líquido, quitação de dívidas, provisões anuais e dias de
            maior gasto
          </p>
        </div>
        <button
          type="button"
          onClick={() => focusWalletForm(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors cursor-pointer shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Cadastrar banco
        </button>
      </div>

      {/* Sub-navigation */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg">
        {[
          { id: 'wallets' as const, label: 'Bancos & Patrimônio', icon: Landmark },
          { id: 'investments' as const, label: `Investimentos (${investments.length})`, icon: TrendingUp },
          { id: 'annual' as const, label: 'Orçamento Anual', icon: CalendarRange },
          { id: 'calendar' as const, label: 'Calendário', icon: CalendarRange },
          { id: 'debts' as const, label: 'Dívidas & Juros', icon: TrendingDown },
          { id: 'provision' as const, label: 'Provisão Anual', icon: WalletIcon },
          { id: 'heatmap' as const, label: 'Mapa de Gastos', icon: CalendarDays },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSubTab(item.id);
                setErrorMsg(null);
                setSuccessMsg(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                subTab === item.id
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="p-3.5 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300">
          {successMsg}
        </div>
      )}

      {/* TAB 1: WALLETS & NET WORTH */}
      {subTab === 'wallets' && (
        <div className="space-y-6">
          {/* Register & Transfer Banks (First) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              ref={walletFormRef}
              onSubmit={handleSaveWallet}
              className="lg:col-span-6 bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center gap-2">
                <Landmark className="w-4 h-4 text-blue-400 shrink-0" />
                <h2 className="font-display text-sm font-semibold text-slate-100">
                  {editingWalletId ? 'Editar banco' : 'Cadastrar banco'}
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  ref={walletNameInputRef}
                  type="text"
                  value={wName}
                  onChange={(e) => setWName(e.target.value)}
                  placeholder="Ex.: Nubank, Itaú, Inter, Dinheiro"
                  className="px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
                />
                <select
                  value={wKind}
                  onChange={(e) => setWKind(e.target.value as WalletKind)}
                  className="px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 text-sm text-slate-100"
                >
                  {(Object.keys(WALLET_KIND_LABELS) as WalletKind[]).map((k) => (
                    <option key={k} value={k}>
                      {WALLET_KIND_LABELS[k]}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  inputMode="decimal"
                  value={wBalance}
                  onChange={(e) => setWBalance(e.target.value)}
                  placeholder="Saldo atual (ex.: 1.500,00)"
                  className="px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 text-sm text-slate-100 font-mono-tabular"
                />
                <select
                  value={wCurrency}
                  onChange={(e) => setWCurrency(e.target.value as SupportedCurrency)}
                  className="px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 text-sm text-slate-100"
                >
                  <option value="BRL">Moeda: BRL (R$)</option>
                  <option value="USD">Moeda: USD (US$)</option>
                  <option value="EUR">Moeda: EUR (€)</option>
                </select>
                <div className="flex items-center gap-2 sm:col-span-2">
                  {WALLET_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setWColor(c)}
                      className={`w-6 h-6 rounded-md border-2 cursor-pointer ${
                        wColor === c ? 'border-white' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: c }}
                      aria-label={`Cor ${c}`}
                    />
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={savingWallet}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {savingWallet ? 'Salvando...' : editingWalletId ? 'Salvar' : 'Cadastrar banco'}
                </button>
                {editingWalletId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingWalletId(null);
                      setWName('');
                      setWBalance('');
                    }}
                    className="px-3 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
                  >
                    Cancelar
                  </button>
                )}
              </div>
            </form>

            <form
              onSubmit={handleTransfer}
              className="lg:col-span-6 bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4"
            >
              <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
                <ArrowRightLeft className="w-4 h-4 text-sky-400" />
                Transferir entre bancos
              </h2>
              <p className="text-xs text-slate-400">
                Ajusta o saldo dos dois bancos sem contar como receita nem despesa.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  value={tfFromId}
                  onChange={(e) => setTfFromId(e.target.value)}
                  className="px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 text-xs text-slate-100"
                >
                  <option value="">Origem...</option>
                  {wallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
                <select
                  value={tfToId}
                  onChange={(e) => setTfToId(e.target.value)}
                  className="px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 text-xs text-slate-100"
                >
                  <option value="">Destino...</option>
                  {wallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  inputMode="decimal"
                  value={tfAmount}
                  onChange={(e) => setTfAmount(e.target.value)}
                  placeholder="Valor (R$)"
                  className="px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 text-xs text-slate-100 font-mono-tabular"
                />
              </div>
              <button
                type="submit"
                disabled={savingTransfer || wallets.length < 2}
                className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-xs font-medium text-white cursor-pointer"
              >
                {savingTransfer ? 'Transferindo...' : 'Registrar transferência'}
              </button>
            </form>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
              <p className="text-xs text-slate-400">Bancos (BRL)</p>
              <p className="font-mono-tabular text-2xl font-semibold text-emerald-400 mt-1">
                {formatCurrencyBRL(totalAssetsCents)}
              </p>
            </div>
            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
              <p className="text-xs text-slate-400">Investimentos</p>
              <p className="font-mono-tabular text-2xl font-semibold text-sky-400 mt-1">
                {formatCurrencyBRL(totalInvestmentsCents)}
              </p>
            </div>
            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
              <p className="text-xs text-slate-400">Dívidas cadastradas</p>
              <p className="font-mono-tabular text-2xl font-semibold text-red-400 mt-1">
                {formatCurrencyBRL(totalDebtsCents)}
              </p>
            </div>
            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
              <p className="text-xs text-slate-400">Patrimônio líquido</p>
              <p
                className={`font-mono-tabular text-2xl font-semibold mt-1 ${
                  netWorthCents >= 0 ? 'text-blue-400' : 'text-red-400'
                }`}
              >
                {formatCurrencyBRL(netWorthCents)}
              </p>
            </div>
          </div>

          {/* Prominent Banks List */}
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Landmark className="w-4 h-4 text-emerald-400 shrink-0" />
                <h2 className="font-display text-sm font-semibold text-slate-100">
                  Meus Bancos ({wallets.length})
                </h2>
              </div>
              <span className="text-xs text-slate-400 font-mono-tabular">
                {formatCurrencyBRL(totalAssetsCents)}
              </span>
            </div>
            <div className="divide-y divide-slate-800/70">
              {wallets.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-400">
                  Nenhum banco cadastrado ainda. Adicione seu banco, conta corrente ou poupança
                  no formulário acima.
                </div>
              ) : (
                wallets.map((w) => (
                  <div key={w.id} className="px-5 py-4 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-3.5 h-3.5 rounded-sm shrink-0"
                        style={{ backgroundColor: w.color }}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-100 truncate">{w.name}</p>
                        <p className="text-xs text-slate-500">{WALLET_KIND_LABELS[w.kind]}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <span
                          className={`font-mono-tabular text-sm font-semibold ${
                            w.balanceCents >= 0 ? 'text-slate-100' : 'text-red-400'
                          }`}
                        >
                          {formatCurrencyByCode(w.balanceCents, w.currency || 'BRL')}
                        </span>
                        {w.currency && w.currency !== 'BRL' && (
                          <p className="text-[11px] font-mono-tabular text-slate-400">
                            ≈ {formatCurrencyBRL(convertToBRLCents(w.balanceCents, w.currency, fxRates))}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingWalletId(w.id);
                          setWName(w.name);
                          setWKind(w.kind);
                          setWCurrency(w.currency || 'BRL');
                          setWBalance(formatCentsForInput(w.balanceCents));
                          setWColor(w.color);
                          focusWalletForm(false);
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-slate-800 cursor-pointer"
                        aria-label={`Editar ${w.name}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await confirm({
                            title: 'Excluir banco',
                            message: `Excluir "${w.name}"? As movimentações vinculadas serão mantidas.`,
                            confirmLabel: 'Excluir',
                            tone: 'danger',
                          });
                          if (!ok) return;
                          deleteWallet(uid, w.id)
                            .then(() => toast.success(`Banco "${w.name}" excluído.`))
                            .catch((err) =>
                              toast.error(formatUserErrorMessage(err, 'Erro ao excluir banco.'))
                            );
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800 cursor-pointer"
                        aria-label={`Excluir ${w.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <NetWorthEvolutionCard
            snapshots={netWorthSnapshots}
            currentWalletsBRLCents={totalAssetsCents}
            currentInvestmentsCents={totalInvestmentsCents}
            currentDebtsCents={totalDebtsCents}
            currentMonthKey={getTodaySaoPauloISO().slice(0, 7)}
          />

          {/* Emergency Reserve Automatic Calculator */}
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  Reserva de emergência automática
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Calculada com base no seu gasto essencial médio mensal (
                  {emergencyReserve.usingFallbackTotal
                    ? 'usando todas as despesas até classificar essenciais'
                    : `média de ${emergencyReserve.monthsSampled} mês(es)`}
                  ).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-800 bg-[#0B1120] p-0.5">
                  {([3, 6, 12] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setReserveMonths(m)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                        reserveMonths === m
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {m} meses
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setReserveOnlyLiquid((v) => !v)}
                  className="px-2.5 py-1 rounded-lg border border-slate-700 text-[11px] text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  {reserveOnlyLiquid ? 'Poupança + Invest.' : 'Todos bancos +'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <p className="text-slate-400">Meta ({reserveMonths}× essencial)</p>
                <p className="font-mono-tabular text-base font-semibold text-slate-100 mt-0.5">
                  {formatCurrencyBRL(emergencyReserve.targetCents)}
                </p>
                <p className="text-[11px] text-slate-500 font-mono-tabular">
                  {formatCurrencyBRL(emergencyReserve.avgMonthlyEssentialCents)}/mês
                </p>
              </div>
              <div>
                <p className="text-slate-400">Guardado atualmente</p>
                <p className="font-mono-tabular text-base font-semibold text-emerald-400 mt-0.5">
                  {formatCurrencyBRL(emergencyReserve.savedReserveCents)}
                </p>
                <p className="text-[11px] text-slate-500 font-mono-tabular">
                  Cobertura: {emergencyReserve.coverageMonths.toFixed(1).replace('.', ',')} meses
                </p>
              </div>
              <div>
                <p className="text-slate-400">
                  {emergencyReserve.missingCents > 0 ? 'Falta para a meta' : 'Situação'}
                </p>
                <p
                  className={`font-mono-tabular text-base font-semibold mt-0.5 ${
                    emergencyReserve.missingCents > 0 ? 'text-amber-300' : 'text-emerald-400'
                  }`}
                >
                  {emergencyReserve.missingCents > 0
                    ? formatCurrencyBRL(emergencyReserve.missingCents)
                    : 'Reserva completa'}
                </p>
                <p className="text-[11px] text-slate-500 font-mono-tabular">
                  {emergencyReserve.progressPct}% atingido
                </p>
              </div>
            </div>

            <div className="h-2 rounded-full bg-[#0B1120] overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  emergencyReserve.progressPct >= 100
                    ? 'bg-emerald-500'
                    : emergencyReserve.progressPct >= 50
                    ? 'bg-blue-500'
                    : 'bg-amber-500'
                }`}
                style={{ width: `${emergencyReserve.progressPct}%` }}
              />
            </div>
          </div>

          {/* Net Worth Evolution & 12-Month Projection Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-100">
                  Evolução do patrimônio líquido (6 meses)
                </h2>
                <p className="text-xs text-slate-400">
                  Estimada a partir do seu patrimônio atual e do saldo mensal dos lançamentos.
                </p>
              </div>
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={netWorthEvolution} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="nwGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#3B82F6" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: '#94A3B8', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis
                      tick={{ fill: '#94A3B8', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      width={58}
                      tickFormatter={(v) => `R$${Math.round(Number(v) / 1000)}k`}
                    />
                    <Tooltip
                      formatter={(val) => [formatCurrencyBRL(Number(val) * 100), 'Patrimônio']}
                      contentStyle={{
                        backgroundColor: '#0B1120',
                        borderColor: '#334155',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#F1F5F9',
                      }}
                    />
                    <ReferenceLine y={0} stroke="#475569" strokeDasharray="2 2" />
                    <Area
                      type="monotone"
                      dataKey="netWorth"
                      stroke="#3B82F6"
                      strokeWidth={2}
                      fill="url(#nwGrad)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-1.5">
                    <TrendingUp className="w-4 h-4 text-emerald-400" />
                    Projeção para 12 meses
                  </h2>
                  <p className="text-xs text-slate-400">
                    Combina receitas médias, despesas, parcelas futuras, provisões anuais e parcelas mínimas de dívidas.
                  </p>
                </div>
                <span
                  className={`font-mono-tabular text-xs font-semibold ${
                    netWorthProjection.endProjectedCents >= netWorthCents
                      ? 'text-emerald-400'
                      : 'text-red-400'
                  }`}
                >
                  Em 12m: {formatCurrencyBRL(netWorthProjection.endProjectedCents)}
                </span>
              </div>
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={netWorthProjection.points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: '#94A3B8', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis
                      tick={{ fill: '#94A3B8', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      width={58}
                      tickFormatter={(v) => `R$${Math.round(Number(v) / 1000)}k`}
                    />
                    <Tooltip
                      formatter={(val, name) => [
                        formatCurrencyBRL(Number(val) * 100),
                        name === 'projected' ? 'Patrimônio projetado' : 'Variação no mês',
                      ]}
                      contentStyle={{
                        backgroundColor: '#0B1120',
                        borderColor: '#334155',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#F1F5F9',
                      }}
                    />
                    <ReferenceLine y={0} stroke="#475569" strokeDasharray="2 2" />
                    <Line
                      type="monotone"
                      dataKey="projected"
                      stroke="#10B981"
                      strokeWidth={2}
                      dot={{ r: 2.5, fill: '#10B981' }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: DEBTS & PAYOFF SIMULATOR */}
      {subTab === 'debts' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveDebt}
            className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4"
          >
            <h2 className="font-display text-sm font-semibold text-slate-100">
              {editingDebtId ? 'Editar dívida' : 'Cadastrar dívida ou financiamento'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <input
                type="text"
                value={dName}
                onChange={(e) => setDName(e.target.value)}
                placeholder="Ex.: Empréstimo banco"
                className="px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 text-sm text-slate-100"
              />
              <input
                type="text"
                inputMode="decimal"
                value={dBalance}
                onChange={(e) => setDBalance(e.target.value)}
                placeholder="Saldo devedor (R$)"
                className="px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 text-sm text-slate-100 font-mono-tabular"
              />
              <input
                type="text"
                inputMode="decimal"
                value={dRate}
                onChange={(e) => setDRate(e.target.value)}
                placeholder="Juros % ao mês"
                className="px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 text-sm text-slate-100 font-mono-tabular"
              />
              <input
                type="text"
                inputMode="decimal"
                value={dMinPay}
                onChange={(e) => setDMinPay(e.target.value)}
                placeholder="Parcela mínima (R$)"
                className="px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 text-sm text-slate-100 font-mono-tabular"
              />
              <input
                type="number"
                min={0}
                max={31}
                value={dDueDay}
                onChange={(e) => setDDueDay(e.target.value)}
                placeholder="Dia venc."
                className="px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 text-sm text-slate-100 font-mono-tabular"
              />
            </div>
            <button
              type="submit"
              disabled={savingDebt}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {savingDebt ? 'Salvando...' : editingDebtId ? 'Atualizar dívida' : 'Adicionar dívida'}
            </button>
          </form>

          {debts.length > 0 && (
            <div className="space-y-4">
              <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-300">
                  Quanto você consegue pagar <strong>a mais</strong> por mês além das parcelas mínimas?
                </div>
                <input
                  type="text"
                  inputMode="decimal"
                  value={extraMonthlyInput}
                  onChange={(e) => setExtraMonthlyInput(e.target.value)}
                  className="w-36 px-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-700 text-sm text-slate-100 font-mono-tabular text-right"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-[#111827] border border-emerald-500/30 rounded-xl p-5 space-y-2">
                  <div className="flex items-center gap-2 text-emerald-400 text-sm font-semibold">
                    <Zap className="w-4 h-4" />
                    Método Avalanche (menor juro total)
                  </div>
                  <p className="text-xs text-slate-400">
                    Prioriza quitar primeiro a dívida com maior taxa de juros mensal.
                  </p>
                  <p className="font-mono-tabular text-xl font-semibold text-slate-100">
                    {avalanche.capped ? 'Mais de 20 anos' : `${avalanche.months} meses`}
                  </p>
                  <p className="text-xs text-slate-400">
                    Juros estimados:{' '}
                    <span className="font-mono-tabular text-amber-300">
                      {formatCurrencyBRL(avalanche.totalInterestCents)}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Ordem: {avalanche.orderNames.join(' → ')}
                  </p>
                </div>

                <div className="bg-[#111827] border border-sky-500/30 rounded-xl p-5 space-y-2">
                  <div className="flex items-center gap-2 text-sky-400 text-sm font-semibold">
                    <Snowflake className="w-4 h-4" />
                    Método Bola de Neve (vitórias rápidas)
                  </div>
                  <p className="text-xs text-slate-400">
                    Prioriza quitar primeiro a dívida com menor saldo devedor.
                  </p>
                  <p className="font-mono-tabular text-xl font-semibold text-slate-100">
                    {snowball.capped ? 'Mais de 20 anos' : `${snowball.months} meses`}
                  </p>
                  <p className="text-xs text-slate-400">
                    Juros estimados:{' '}
                    <span className="font-mono-tabular text-amber-300">
                      {formatCurrencyBRL(snowball.totalInterestCents)}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Ordem: {snowball.orderNames.join(' → ')}
                  </p>
                </div>
              </div>

              {snowball.totalInterestCents > avalanche.totalInterestCents && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-4 py-3 text-xs text-emerald-200">
                  Seguindo o método <strong>Avalanche</strong>, você economiza cerca de{' '}
                  <strong className="font-mono-tabular">
                    {formatCurrencyBRL(snowball.totalInterestCents - avalanche.totalInterestCents)}
                  </strong>{' '}
                  em juros comparado ao Bola de Neve.
                </div>
              )}
            </div>
          )}

          <div className="bg-[#111827] border border-slate-800/90 rounded-xl divide-y divide-slate-800/70">
            {debts.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-400">
                Nenhuma dívida cadastrada. Ótimo sinal — ou cadastre acima para simular o melhor
                plano de quitação.
              </div>
            ) : (
              debts.map((d) => (
                <div key={d.id} className="px-5 py-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium text-slate-100">{d.name}</p>
                      <p className="text-xs text-slate-500 font-mono-tabular">
                        Juros: {d.monthlyInterestPct.toFixed(2).replace('.', ',')}% a.m. · Mínimo:{' '}
                        {formatCurrencyBRL(d.minPaymentCents)}
                        {d.dueDay > 0 ? ` · Vence dia ${d.dueDay}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`font-mono-tabular text-sm font-semibold ${
                          d.balanceCents === 0 ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {d.balanceCents === 0 ? 'Quitada' : formatCurrencyBRL(d.balanceCents)}
                      </span>
                      {d.balanceCents > 0 && (
                        <button
                          type="button"
                          onClick={() => handleOpenDebtPay(d)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/35 text-xs font-medium text-emerald-300 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Dar baixa
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingDebtId(d.id);
                          setDName(d.name);
                          setDBalance(formatCentsForInput(d.balanceCents));
                          setDRate(String(d.monthlyInterestPct).replace('.', ','));
                          setDMinPay(formatCentsForInput(d.minPaymentCents));
                          setDDueDay(String(d.dueDay));
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-slate-800 cursor-pointer"
                        aria-label={`Editar ${d.name}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await confirm({
                            title: 'Excluir dívida',
                            message: `Remover "${d.name}" da sua lista de dívidas?`,
                            confirmLabel: 'Excluir',
                            tone: 'danger',
                          });
                          if (!ok) return;
                          deleteDebt(uid, d.id)
                            .then(() => toast.success(`Dívida "${d.name}" removida.`))
                            .catch((err) =>
                              toast.error(formatUserErrorMessage(err, 'Erro ao excluir dívida.'))
                            );
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800 cursor-pointer"
                        aria-label={`Excluir ${d.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {payingDebtId === d.id && (
                    <form
                      onSubmit={(e) => handleConfirmDebtPay(e, d)}
                      className="rounded-lg bg-[#0B1120] border border-slate-800 p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end"
                    >
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Valor pago (R$)</label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={payAmountInput}
                          onChange={(e) => setPayAmountInput(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-md bg-[#111827] border border-slate-700 text-xs text-slate-100 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Data</label>
                        <input
                          type="date"
                          value={payDate}
                          onChange={(e) => setPayDate(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-md bg-[#111827] border border-slate-700 text-xs text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Categoria</label>
                        <select
                          value={payCategoryId}
                          onChange={(e) => setPayCategoryId(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-md bg-[#111827] border border-slate-700 text-xs text-slate-100"
                        >
                          {expenseCategories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Debitar do banco</label>
                        <select
                          value={payWalletId}
                          onChange={(e) => setPayWalletId(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-md bg-[#111827] border border-slate-700 text-xs text-slate-100"
                        >
                          <option value="">Não debitar banco</option>
                          {wallets.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          disabled={submittingDebtPay}
                          className="flex-1 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
                        >
                          {submittingDebtPay ? 'Salvando...' : 'Confirmar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPayingDebtId(null)}
                          className="px-2.5 py-1.5 rounded-md border border-slate-700 text-xs text-slate-300 cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: ANNUAL PROVISION */}
      {subTab === 'provision' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
              <p className="text-xs text-slate-400">Total previsto no ano</p>
              <p className="font-mono-tabular text-2xl font-semibold text-slate-100 mt-1">
                {formatCurrencyBRL(totalAnnualProvisionCents)}
              </p>
            </div>
            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5">
              <p className="text-xs text-slate-400">Guardar por mês (÷ 12)</p>
              <p className="font-mono-tabular text-2xl font-semibold text-blue-400 mt-1">
                {formatCurrencyBRL(monthlyReserveNeededCents)}
              </p>
            </div>
            <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-1.5">
              <p className="text-xs text-slate-400">13º / Bônus / Férias previstos</p>
              <input
                type="text"
                inputMode="decimal"
                value={thirteenthSalaryInput}
                onChange={(e) => setThirteenthSalaryInput(e.target.value)}
                placeholder="Ex.: 4.000,00"
                className="w-full px-2.5 py-1 rounded-md bg-[#0B1120] border border-slate-700 text-sm text-slate-100 font-mono-tabular"
              />
              {thirteenthCents > 0 && (
                <p className="text-[11px] text-slate-400">
                  Sugestão: {formatCurrencyBRL(Math.round(thirteenthCents * 0.5))} para metas/reserva e{' '}
                  {formatCurrencyBRL(Math.round(thirteenthCents * 0.5))} para quitar contas anuais.
                </p>
              )}
            </div>
          </div>

          <form
            onSubmit={handleAddProvision}
            className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-3"
          >
            <h2 className="font-display text-sm font-semibold text-slate-100">
              Adicionar despesa anual (IPVA, IPTU, seguro, matrícula...)
            </h2>
            <p className="text-xs text-slate-400">
              Despesas recorrentes marcadas como <strong>Anual</strong> na aba Lançamentos entram
              automaticamente aqui.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <input
                type="text"
                value={provLabel}
                onChange={(e) => setProvLabel(e.target.value)}
                placeholder="Ex.: IPVA do carro"
                className="sm:col-span-5 px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 text-sm text-slate-100"
              />
              <select
                value={provMonth}
                onChange={(e) => setProvMonth(e.target.value)}
                className="sm:col-span-3 px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 text-sm text-slate-100"
              >
                {MONTH_LABELS.map((m, idx) => (
                  <option key={m} value={idx + 1}>
                    {m}
                  </option>
                ))}
              </select>
              <input
                type="text"
                inputMode="decimal"
                value={provAmount}
                onChange={(e) => setProvAmount(e.target.value)}
                placeholder="Valor (R$)"
                className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#0B1120] border border-slate-800 text-sm text-slate-100 font-mono-tabular"
              />
              <button
                type="submit"
                disabled={savingProvision}
                className="sm:col-span-2 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
              >
                {savingProvision ? 'Salvando...' : 'Adicionar'}
              </button>
            </div>
          </form>

          {legacyProvisions.length > 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
              <span>
                Encontramos {legacyProvisions.length} provisão(ões) salvas apenas neste aparelho.
                Deseja enviá-las para a nuvem?
              </span>
              <button
                type="button"
                disabled={migratingProvisions}
                onClick={handleMigrateLegacyProvisions}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-medium cursor-pointer"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                {migratingProvisions ? 'Migrando...' : 'Migrar para nuvem'}
              </button>
            </div>
          )}

          <div className="bg-[#111827] border border-slate-800/90 rounded-xl divide-y divide-slate-800/70">
            {annualItems.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-400">
                Nenhuma conta anual registrada ainda.
              </div>
            ) : (
              annualItems.map((item) => (
                <div key={item.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-medium text-slate-100">{item.label}</p>
                    <p className="text-xs text-slate-500">
                      {MONTH_LABELS[(item.month - 1) % 12]} · {item.source} · Guardar{' '}
                      <span className="font-mono-tabular text-slate-300">
                        {formatCurrencyBRL(Math.round(item.amountCents / 12))}/mês
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono-tabular text-sm font-semibold text-slate-200">
                      {formatCurrencyBRL(item.amountCents)}
                    </span>
                    {!item.id.startsWith('rec_') && (
                      <button
                        type="button"
                        onClick={() => handleRemoveProvision(item.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800 cursor-pointer"
                        aria-label={`Remover ${item.label}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 4: HEATMAP & WEEKDAY SPENDING */}
      {subTab === 'heatmap' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-100">
                  Mapa de gastos — {getFullMonthLabel(selectedYear, selectedMonth)}
                </h2>
                <p className="text-xs text-slate-400">
                  Você teve <strong className="text-emerald-400">{heatmapData.zeroDays} dias</strong>{' '}
                  sem nenhuma despesa registrada neste mês.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] text-slate-500">
              {WEEKDAY_LABELS.map((w) => (
                <div key={w} className="py-1 font-medium">
                  {w}
                </div>
              ))}
              {Array.from({ length: heatmapData.firstWeekday }).map((_, idx) => (
                <div key={`empty_${idx}`} />
              ))}
              {Array.from({ length: heatmapData.daysInMonth }, (_, i) => i + 1).map((day) => {
                const cents = heatmapData.byDay.get(day) ?? 0;
                const intensity = cents / heatmapData.maxDaySpend;
                const tone =
                  cents === 0
                    ? 'bg-emerald-950/30 border-emerald-900/40 text-emerald-300/80'
                    : intensity < 0.25
                    ? 'bg-blue-950/60 border-blue-900/60 text-blue-200'
                    : intensity < 0.6
                    ? 'bg-amber-950/60 border-amber-800/70 text-amber-200'
                    : 'bg-red-950/70 border-red-700/80 text-red-200';
                return (
                  <div
                    key={day}
                    title={`Dia ${day}: ${formatCurrencyBRL(cents)}`}
                    className={`rounded-lg border p-2 min-h-[54px] flex flex-col justify-between text-left ${tone}`}
                  >
                    <span className="font-mono-tabular text-[11px] font-semibold">{day}</span>
                    <span className="font-mono-tabular text-[10px] truncate">
                      {cents === 0 ? 'Zero' : `${Math.round(cents / 100)}`}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-5 bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-4">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-100">
                Gasto por dia da semana
              </h2>
              <p className="text-xs text-slate-400">
                Descubra em quais dias da semana o orçamento aperta mais.
              </p>
            </div>
            <div className="space-y-3">
              {WEEKDAY_LABELS.map((label, idx) => {
                const value = heatmapData.byWeekday[idx];
                const pct = Math.round((value / heatmapData.maxWeekdaySpend) * 100);
                return (
                  <div key={label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-medium">{label}</span>
                      <span className="font-mono-tabular text-slate-200">
                        {formatCurrencyBRL(value)}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#0B1120] overflow-hidden">
                      <div
                        className="h-full bg-blue-500 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: INVESTMENTS */}
      {subTab === 'investments' && (
        <InvestmentsPanel
          uid={uid}
          investments={investments}
          wallets={wallets}
          categories={categories}
        />
      )}

      {/* TAB: ANNUAL BUDGET MATRIX */}
      {subTab === 'annual' && (
        <AnnualBudgetMatrixPanel
          year={selectedYear}
          transactions={transactions}
          categories={categories}
          recurringTransactions={recurringTransactions}
          annualProvisions={annualProvisions}
        />
      )}

      {/* TAB 6: UNIFIED DUE CALENDAR */}
      {subTab === 'calendar' && (
        <DueCalendarPanel
          uid={uid}
          selectedMonth={selectedMonth}
          selectedYear={selectedYear}
          transactions={transactions}
          cards={cards}
          debts={debts}
          recurringTransactions={recurringTransactions}
          onQuickLaunch={onQuickLaunch}
        />
      )}
    </div>
  );
}
