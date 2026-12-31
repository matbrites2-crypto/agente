import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { Eye, EyeOff, Lock, Mic, Plus, Search } from 'lucide-react';
import { FeedbackProvider } from './components/AppFeedback';
import { AuthScreen, EmailVerificationGate } from './components/AuthScreen';
import type { CategoriesSubView } from './components/CategoriesView';
import { CommandPalette } from './components/CommandPalette';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { Sidebar } from './components/Sidebar';
import { TransactionModal, TransactionModalPrefill } from './components/TransactionModal';

const CardsView = lazy(() =>
  import('./components/CardsView').then((m) => ({ default: m.CardsView }))
);
const CategoriesView = lazy(() =>
  import('./components/CategoriesView').then((m) => ({ default: m.CategoriesView }))
);
const FamilyView = lazy(() =>
  import('./components/FamilyView').then((m) => ({ default: m.FamilyView }))
);
const PlanningView = lazy(() =>
  import('./components/PlanningView').then((m) => ({ default: m.PlanningView }))
);
const ProfileView = lazy(() =>
  import('./components/ProfileView').then((m) => ({ default: m.ProfileView }))
);
const ReportsView = lazy(() =>
  import('./components/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const TransactionsView = lazy(() =>
  import('./components/TransactionsView').then((m) => ({ default: m.TransactionsView }))
);
const AssistantView = lazy(() =>
  import('./components/AssistantView').then((m) => ({ default: m.AssistantView }))
);
import { computeDashboardAnalytics, diffDaysISO } from './lib/analytics';
import { auth } from './lib/firebase';
import { getCurrentMonthYearSaoPaulo, getTodaySaoPauloISO } from './lib/formatters';
import { convertToBRLCents, fetchFxRates, FxRatesMap, readCachedFxRates } from './lib/fxRates';
import { isBoletoTransaction } from './lib/importIntelligence';
import { getStoredPinHash, hashUserPin } from './lib/pinLock';
import { recordBackupDownloaded } from './components/BackupReminderBanner';
import {
  ensureUserProfileAndDefaultCategories,
  fetchAllClosingChecklists,
  saveNetWorthSnapshot,
  subscribeAnnualProvisions,
  subscribeCards,
  subscribeCategories,
  subscribeCategoryRules,
  subscribeClosingChecklist,
  subscribeDebts,
  subscribeGoals,
  subscribeInvestments,
  subscribeNetWorthSnapshots,
  subscribeRecurringTransactions,
  subscribeTransactions,
  subscribeUserProfile,
  subscribeWallets,
} from './services/firestoreService';
import {
  subscribeFamilyGroup,
  subscribeFamilyMembers,
  subscribeFamilyMemberSummaries,
  subscribeFamilySharedExpenses,
  subscribeFamilySharedGoals,
  syncMemberSummary,
} from './services/familyService';
import {
  AnnualProvision,
  AppTab,
  Category,
  CategoryRule,
  ClosingChecklistDoc,
  CreditCard,
  DebtItem,
  FamilyGroup,
  FamilyMember,
  FamilyMemberSummary,
  FamilySharedExpense,
  FamilySharedGoal,
  FinancialGoal,
  InvestmentItem,
  NetWorthSnapshot,
  RecurringTransaction,
  Transaction,
  TransactionType,
  UserProfile,
  Wallet,
} from './types/finance';

const TAB_TITLES: Record<AppTab, string> = {
  dashboard: 'Dashboard',
  transactions: 'Movimentações',
  cards: 'Faturas',
  categories: 'Categorias',
  planning: 'Planejamento',
  reports: 'Relatórios',
  assistant: 'Assistente IA',
  family: 'Família',
  profile: 'Perfil',
};

function AuthenticatedApp({ user }: { user: User }) {
  const initialPeriod = getCurrentMonthYearSaoPaulo();
  const [activeTab, setActiveTab] = useState<AppTab>('dashboard');
  const [selectedMonth, setSelectedMonth] = useState(initialPeriod.month);
  const [selectedYear, setSelectedYear] = useState(initialPeriod.year);
  const [assistantMode, setAssistantMode] = useState<'personal' | 'family'>('personal');
  const [pendingAssistantPrompt, setPendingAssistantPrompt] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [cards, setCards] = useState<CreditCard[]>([]);
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [debts, setDebts] = useState<DebtItem[]>([]);
  const [investments, setInvestments] = useState<InvestmentItem[]>([]);
  const [netWorthSnapshots, setNetWorthSnapshots] = useState<NetWorthSnapshot[]>([]);
  const [snapshotsLoaded, setSnapshotsLoaded] = useState(false);
  const [fxRates, setFxRates] = useState<FxRatesMap>(() => readCachedFxRates());
  const [annualProvisions, setAnnualProvisions] = useState<AnnualProvision[]>([]);
  const [closingChecklistDoc, setClosingChecklistDoc] = useState<ClosingChecklistDoc | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [recurringTransactions, setRecurringTransactions] = useState<RecurringTransaction[]>([]);
  const [goals, setGoals] = useState<FinancialGoal[]>([]);
  const [categoryRules, setCategoryRules] = useState<CategoryRule[]>([]);
  const [transactionsSubView, setTransactionsSubView] = useState<'ledger' | 'recurring'>('ledger');
  const [categoriesSubView, setCategoriesSubView] = useState<CategoriesSubView>('categories');
  const [dataLoading, setDataLoading] = useState(true);

  const [family, setFamily] = useState<FamilyGroup | null>(null);
  const [familyInvalidOrRemoved, setFamilyInvalidOrRemoved] = useState(false);
  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>([]);
  const [familySummaries, setFamilySummaries] = useState<FamilyMemberSummary[]>([]);
  const [familySharedGoals, setFamilySharedGoals] = useState<FamilySharedGoal[]>([]);
  const [familySharedExpenses, setFamilySharedExpenses] = useState<FamilySharedExpense[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [modalDefaultType, setModalDefaultType] = useState<TransactionType>('expense');
  const [modalDefaultCardId, setModalDefaultCardId] = useState<string>('');
  const [modalStartInVoice, setModalStartInVoice] = useState(false);
  const [modalPrefill, setModalPrefill] = useState<TransactionModalPrefill | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Local PIN lock gate
  const hasConfiguredPin = Boolean(getStoredPinHash(user.uid));
  const [pinLocked, setPinLocked] = useState<boolean>(() => Boolean(getStoredPinHash(user.uid)));
  const [pinAttempt, setPinAttempt] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);

  const [privacyMode, setPrivacyMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('nexo_privacy_mode') === '1';
    } catch {
      return false;
    }
  });
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('nexo_theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(() => {
    try {
      return (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted' &&
        localStorage.getItem('nexo_due_notifications') === '1'
      );
    } catch {
      return false;
    }
  });
  const appRootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('nexo_theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const togglePrivacyMode = () => {
    setPrivacyMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('nexo_privacy_mode', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const toggleNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (notificationsEnabled) {
      setNotificationsEnabled(false);
      try {
        localStorage.setItem('nexo_due_notifications', '0');
      } catch {
        // ignore
      }
      return;
    }
    try {
      const perm =
        Notification.permission === 'granted'
          ? 'granted'
          : await Notification.requestPermission();
      const enabled = perm === 'granted';
      setNotificationsEnabled(enabled);
      localStorage.setItem('nexo_due_notifications', enabled ? '1' : '0');
      if (enabled) {
        new Notification('NEXO FINANCE AI', {
          body: 'Lembretes de vencimento ativados neste navegador.',
        });
      }
    } catch {
      setNotificationsEnabled(false);
    }
  };

  // Global Ctrl+K / Cmd+K shortcut for Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // PWA shortcut query parameter handling (/?action=new|voice|cards|planning)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');
    if (!action) return;

    if (action === 'new') {
      setEditingTx(null);
      setModalDefaultType('expense');
      setModalDefaultCardId('');
      setModalStartInVoice(false);
      setModalPrefill(null);
      setModalOpen(true);
    } else if (action === 'voice') {
      setEditingTx(null);
      setModalDefaultType('expense');
      setModalDefaultCardId('');
      setModalStartInVoice(true);
      setModalPrefill(null);
      setModalOpen(true);
    } else if (action === 'cards') {
      setActiveTab('cards');
    } else if (action === 'planning') {
      setActiveTab('planning');
    }

    params.delete('action');
    const cleanQuery = params.toString();
    const nextUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', nextUrl);
  }, []);

  // 5-minute inactivity auto-lock when PIN is configured
  useEffect(() => {
    if (pinLocked) return;
    if (!getStoredPinHash(user.uid)) return;

    const IDLE_TIMEOUT_MS = 5 * 60 * 1000;
    let timer = window.setTimeout(() => {
      if (getStoredPinHash(user.uid)) {
        setPinLocked(true);
      }
    }, IDLE_TIMEOUT_MS);

    const resetTimer = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (getStoredPinHash(user.uid)) {
          setPinLocked(true);
        }
      }, IDLE_TIMEOUT_MS);
    };

    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;
    for (const ev of events) {
      window.addEventListener(ev, resetTimer, { passive: true });
    }
    return () => {
      window.clearTimeout(timer);
      for (const ev of events) {
        window.removeEventListener(ev, resetTimer);
      }
    };
  }, [pinLocked, user.uid, activeTab]);

  // Check once per day for due/overdue boletos when browser notifications are enabled
  useEffect(() => {
    if (dataLoading || !notificationsEnabled) return;
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    const todayISO = getTodaySaoPauloISO();
    const sentKey = `nexo_last_due_notif_${user.uid}`;
    try {
      if (localStorage.getItem(sentKey) === todayISO) return;
    } catch {
      return;
    }

    const dueSoon = transactions.filter((tx) => {
      if (tx.isInvoicePayment || tx.isTransfer || tx.type !== 'expense') return false;
      if (!isBoletoTransaction(tx) || tx.boletoPaid) return false;
      const days = diffDaysISO(tx.date, todayISO);
      return days <= 3;
    });

    if (dueSoon.length > 0) {
      const overdueCount = dueSoon.filter((t) => t.date < todayISO).length;
      const body =
        overdueCount > 0
          ? `Você tem ${overdueCount} boleto(s) vencido(s) e ${dueSoon.length - overdueCount} próximo(s) do vencimento.`
          : `Você tem ${dueSoon.length} boleto(s) vencendo nos próximos 3 dias.`;
      try {
        new Notification('Lembrete de vencimentos', { body });
        localStorage.setItem(sentKey, todayISO);
      } catch {
        // ignore notification errors
      }
    }
  }, [dataLoading, notificationsEnabled, transactions, user.uid]);

  // Tag innermost leaf elements displaying BRL values so privacy mode blurs only money amounts
  useEffect(() => {
    const root = appRootRef.current;
    if (!root || !privacyMode) return;

    const SKIP_TAGS = new Set([
      'INPUT',
      'TEXTAREA',
      'SELECT',
      'OPTION',
      'SCRIPT',
      'STYLE',
      'CODE',
      'PRE',
      'TITLE',
    ]);
    const CURRENCY_RE = /R\$\s*[\d.,-]+/;

    const tagNode = (el: Element) => {
      if (SKIP_TAGS.has(el.tagName)) return;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let current = walker.nextNode();
      while (current) {
        const text = current.nodeValue;
        const parent = current.parentElement;
        if (text && parent && !SKIP_TAGS.has(parent.tagName) && CURRENCY_RE.test(text)) {
          if (parent.getAttribute('data-nexo-currency') !== 'true') {
            parent.setAttribute('data-nexo-currency', 'true');
          }
        }
        current = walker.nextNode();
      }
    };

    tagNode(root);

    let rafId = 0;
    const observer = new MutationObserver(() => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        if (appRootRef.current) tagNode(appRootRef.current);
      });
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });

    return () => {
      observer.disconnect();
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [privacyMode]);

  const lastSyncedSignatureRef = useRef<string>('');
  const lastSnapshotSigRef = useRef<string>('');

  useEffect(() => {
    let active = true;
    fetchFxRates().then((next) => {
      if (active) setFxRates(next);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setDataLoading(true);
    setSnapshotsLoaded(false);

    let unsubProfile: (() => void) | undefined;
    let unsubCategories: (() => void) | undefined;
    let unsubCards: (() => void) | undefined;
    let unsubWallets: (() => void) | undefined;
    let unsubDebts: (() => void) | undefined;
    let unsubInvestments: (() => void) | undefined;
    let unsubSnapshots: (() => void) | undefined;
    let unsubProvisions: (() => void) | undefined;
    let unsubRecurring: (() => void) | undefined;
    let unsubGoals: (() => void) | undefined;
    let unsubRules: (() => void) | undefined;
    let unsubTransactions: (() => void) | undefined;

    ensureUserProfileAndDefaultCategories(user)
      .then(() => {
        if (!active) return;
        unsubProfile = subscribeUserProfile(user.uid, setProfile);
        unsubCategories = subscribeCategories(user.uid, setCategories);
        unsubCards = subscribeCards(user.uid, setCards);
        unsubWallets = subscribeWallets(user.uid, setWallets);
        unsubDebts = subscribeDebts(user.uid, setDebts);
        unsubInvestments = subscribeInvestments(user.uid, setInvestments);
        unsubSnapshots = subscribeNetWorthSnapshots(user.uid, (items) => {
          setNetWorthSnapshots(items);
          setSnapshotsLoaded(true);
        });
        unsubProvisions = subscribeAnnualProvisions(user.uid, setAnnualProvisions);
        unsubRecurring = subscribeRecurringTransactions(user.uid, setRecurringTransactions);
        unsubGoals = subscribeGoals(user.uid, setGoals);
        unsubRules = subscribeCategoryRules(user.uid, setCategoryRules);
        unsubTransactions = subscribeTransactions(user.uid, (items) => {
          setTransactions(items);
          setDataLoading(false);
        });
      })
      .catch((err) => {
        console.error('Erro ao inicializar dados do usuário:', err);
        if (active) setDataLoading(false);
      });

    return () => {
      active = false;
      unsubProfile?.();
      unsubCategories?.();
      unsubCards?.();
      unsubWallets?.();
      unsubDebts?.();
      unsubInvestments?.();
      unsubSnapshots?.();
      unsubProvisions?.();
      unsubRecurring?.();
      unsubGoals?.();
      unsubRules?.();
      unsubTransactions?.();
    };
  }, [user]);

  // Auto-save current month net worth snapshot only when values change
  useEffect(() => {
    if (dataLoading || !snapshotsLoaded) return;
    if (wallets.length === 0 && investments.length === 0 && debts.length === 0) return;

    const currentPeriod = getCurrentMonthYearSaoPaulo();
    const monthKey = `${currentPeriod.year}-${String(currentPeriod.month).padStart(2, '0')}`;
    const walletsCents = wallets.reduce(
      (sum, w) => sum + convertToBRLCents(w.balanceCents, w.currency, fxRates),
      0
    );
    const investmentsCents = investments.reduce((sum, i) => sum + i.currentCents, 0);
    const debtsCents = debts.reduce((sum, d) => sum + d.balanceCents, 0);
    const netWorthCents = walletsCents + investmentsCents - debtsCents;

    const sig = `${monthKey}|${walletsCents}|${investmentsCents}|${debtsCents}`;
    if (sig === lastSnapshotSigRef.current) return;

    const existing = netWorthSnapshots.find((s) => s.monthKey === monthKey);
    if (
      existing &&
      existing.walletsCents === walletsCents &&
      existing.investmentsCents === investmentsCents &&
      existing.debtsCents === debtsCents
    ) {
      lastSnapshotSigRef.current = sig;
      return;
    }

    lastSnapshotSigRef.current = sig;
    saveNetWorthSnapshot(user.uid, {
      monthKey,
      walletsCents,
      investmentsCents,
      debtsCents,
      netWorthCents,
    }).catch((err) => {
      console.error('Falha ao salvar snapshot patrimonial:', err);
    });
  }, [dataLoading, snapshotsLoaded, wallets, investments, debts, fxRates, netWorthSnapshots, user.uid]);

  const selectedMonthKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
  useEffect(() => {
    const unsub = subscribeClosingChecklist(user.uid, selectedMonthKey, setClosingChecklistDoc);
    return () => unsub();
  }, [user.uid, selectedMonthKey]);

  const activeFamilyId = profile?.familyId || '';

  useEffect(() => {
    if (!activeFamilyId) {
      setFamily(null);
      setFamilyInvalidOrRemoved(false);
      setFamilyMembers([]);
      setFamilySummaries([]);
      setFamilySharedGoals([]);
      setFamilySharedExpenses([]);
      return;
    }

    const unsubGroup = subscribeFamilyGroup(activeFamilyId, (fam, removed) => {
      setFamily(fam);
      setFamilyInvalidOrRemoved(Boolean(removed));
    });
    const unsubMembers = subscribeFamilyMembers(activeFamilyId, setFamilyMembers);
    const unsubSummaries = subscribeFamilyMemberSummaries(activeFamilyId, setFamilySummaries);
    const unsubSharedGoals = subscribeFamilySharedGoals(activeFamilyId, setFamilySharedGoals);
    const unsubSharedExpenses = subscribeFamilySharedExpenses(
      activeFamilyId,
      setFamilySharedExpenses
    );

    return () => {
      unsubGroup();
      unsubMembers();
      unsubSummaries();
      unsubSharedGoals();
      unsubSharedExpenses();
    };
  }, [activeFamilyId]);

  const userName =
    profile?.displayName ||
    user.displayName ||
    (user.email ? user.email.split('@')[0] : 'Usuário');

  const myMembership = useMemo(
    () => familyMembers.find((m) => m.uid === user.uid) ?? null,
    [familyMembers, user.uid]
  );

  // Sync monthly aggregated summary to family group only when data changes and member opted in
  useEffect(() => {
    if (dataLoading || !family || !myMembership || !myMembership.shareSummary) return;

    const currentPeriod = getCurrentMonthYearSaoPaulo();
    const monthKey = `${currentPeriod.year}-${String(currentPeriod.month).padStart(2, '0')}`;
    const analytics = computeDashboardAnalytics(
      transactions,
      categories,
      currentPeriod.month,
      currentPeriod.year
    );

    const topCategories = analytics.expensesByCategory.slice(0, 6).map((c) => ({
      name: c.categoryName,
      totalCents: c.totalCents,
    }));
    const topCategoriesJson = JSON.stringify(topCategories);

    const signature = `${family.familyId}|${userName}|${monthKey}|${analytics.monthIncomeCents}|${analytics.monthExpenseCents}|${analytics.currentBalanceCents}|${topCategoriesJson}`;
    if (signature === lastSyncedSignatureRef.current) return;

    lastSyncedSignatureRef.current = signature;
    syncMemberSummary(family.familyId, {
      uid: user.uid,
      familyId: family.familyId,
      displayName: userName,
      monthKey,
      monthIncomeCents: analytics.monthIncomeCents,
      monthExpenseCents: analytics.monthExpenseCents,
      currentBalanceCents: analytics.currentBalanceCents,
      topCategoriesJson,
    }).catch((err) => {
      console.error('Falha ao sincronizar resumo familiar:', err);
    });
  }, [dataLoading, family, myMembership, transactions, categories, user.uid, userName]);

  const openNewTransaction = (
    defaultType: TransactionType = 'expense',
    defaultCardId: string = '',
    startInVoice: boolean = false,
    prefill: TransactionModalPrefill | null = null
  ) => {
    setEditingTx(null);
    setModalDefaultType(defaultType);
    setModalDefaultCardId(defaultCardId);
    setModalStartInVoice(startInVoice);
    setModalPrefill(prefill);
    setModalOpen(true);
  };

  const openEditTransaction = (tx: Transaction) => {
    setEditingTx(tx);
    setModalDefaultType(tx.type);
    setModalDefaultCardId(tx.cardId || (tx.isBoleto ? '__boleto__' : ''));
    setModalStartInVoice(false);
    setModalPrefill(null);
    setModalOpen(true);
  };

  const handleUnlockPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    const stored = getStoredPinHash(user.uid);
    if (!stored) {
      setPinLocked(false);
      return;
    }
    const candidate = await hashUserPin(user.uid, pinAttempt);
    if (candidate === stored) {
      setPinLocked(false);
      setPinAttempt('');
    } else {
      setPinError('PIN incorreto. Tente novamente.');
      setPinAttempt('');
    }
  };

  const handleQuickBackupDownload = async () => {
    const todayISO = getTodaySaoPauloISO();
    let allChecklists: ClosingChecklistDoc[] = closingChecklistDoc ? [closingChecklistDoc] : [];
    try {
      const fetched = await fetchAllClosingChecklists(user.uid);
      if (fetched.length > 0) allChecklists = fetched;
    } catch {
      // keep currently loaded checklist if offline
    }
    const payload = {
      app: 'NEXO FINANCE AI',
      exportedAt: new Date().toISOString(),
      account: {
        uid: user.uid,
        displayName: userName,
        email: user.email || '',
      },
      data: {
        categories,
        cards,
        transactions,
        recurringTransactions,
        goals,
        categoryRules,
        wallets,
        debts,
        annualProvisions,
        closingChecklists: allChecklists,
        investments,
        netWorthSnapshots,
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `nexo-finance-backup-${todayISO}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    recordBackupDownloaded(user.uid);
  };

  if (pinLocked) {
    return (
      <div className="min-h-screen bg-[#0B1120] text-slate-100 flex items-center justify-center p-4">
        <form
          onSubmit={handleUnlockPin}
          className="w-full max-w-sm bg-[#111827] border border-slate-800/90 rounded-2xl p-6 space-y-4 text-center"
        >
          <div className="w-12 h-12 rounded-xl bg-blue-600/15 border border-blue-500/30 mx-auto flex items-center justify-center text-blue-400">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-display text-lg font-semibold text-slate-100">
              NEXO FINANCE AI
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              Digite seu PIN para desbloquear o aplicativo.
            </p>
          </div>
          {pinError && (
            <div className="p-2.5 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
              {pinError}
            </div>
          )}
          <input
            type="password"
            inputMode="numeric"
            maxLength={6}
            autoFocus
            value={pinAttempt}
            onChange={(e) => setPinAttempt(e.target.value.replace(/\D/g, ''))}
            placeholder="••••"
            className="w-full px-4 py-3 rounded-lg bg-[#0B1120] border border-slate-700 focus:border-blue-500 focus:outline-none text-center text-lg tracking-[0.4em] text-slate-100 font-mono-tabular"
          />
          <button
            type="submit"
            className="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white transition-colors"
          >
            Desbloquear
          </button>
          <button
            type="button"
            onClick={() => signOut(auth)}
            className="text-xs text-slate-400 hover:text-slate-200"
          >
            Sair da conta
          </button>
        </form>
      </div>
    );
  }

  return (
    <div
      ref={appRootRef}
      data-privacy={privacyMode ? 'hidden' : 'visible'}
      className="min-h-screen bg-[#0B1120] text-slate-100 flex flex-col lg:flex-row"
    >
      <Sidebar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (tab === 'transactions') setTransactionsSubView('ledger');
          if (tab === 'categories') setCategoriesSubView('categories');
          setActiveTab(tab);
        }}
        userName={userName}
        userEmail={user.email || ''}
        onSignOut={() => signOut(auth)}
      />

      <div className="flex-1 flex flex-col min-w-0 pb-16 lg:pb-0">
        {/* Top Context Header */}
        <header className="h-16 px-4 sm:px-8 border-b border-slate-800/80 bg-[#0B1120]/90 backdrop-blur-sm sticky top-0 z-30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="lg:hidden font-display font-bold text-slate-100 whitespace-nowrap shrink-0">
              NEXO
            </span>
            <span className="lg:hidden text-slate-600">/</span>
            <span className="text-slate-400 hidden sm:inline whitespace-nowrap">
              NEXO FINANCE AI
            </span>
            <span className="text-slate-600 hidden sm:inline">/</span>
            <span className="font-medium text-slate-100 truncate">{TAB_TITLES[activeTab]}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              title="Buscar ou executar atalho (Ctrl+K)"
              aria-label="Buscar ou executar atalho"
              className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-800 bg-[#111827] text-slate-300 hover:text-white hover:bg-slate-800 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden md:inline text-slate-400">Buscar</span>
              <span className="hidden xl:inline text-[10px] text-slate-500 font-mono-tabular">
                Ctrl+K
              </span>
            </button>
            <button
              type="button"
              onClick={togglePrivacyMode}
              title={privacyMode ? 'Mostrar valores em R$' : 'Ocultar valores em R$'}
              aria-label={privacyMode ? 'Mostrar valores em R$' : 'Ocultar valores em R$'}
              className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                privacyMode
                  ? 'border-amber-500/50 bg-amber-950/30 text-amber-300 hover:bg-amber-950/50'
                  : 'border-slate-800 bg-[#111827] text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
            >
              {privacyMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">
                {privacyMode ? 'Oculto' : 'Ocultar'}
              </span>
            </button>
            {hasConfiguredPin && (
              <button
                type="button"
                onClick={() => {
                  setPinAttempt('');
                  setPinError(null);
                  setPinLocked(true);
                }}
                title="Bloquear aplicativo agora"
                aria-label="Bloquear aplicativo agora"
                className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-800 bg-[#111827] text-slate-300 hover:text-amber-300 hover:border-amber-500/40 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Bloquear</span>
              </button>
            )}
            <PWAInstallButton variant="header" />
            <button
              type="button"
              onClick={() => openNewTransaction('expense')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Lançar movimentação</span>
              <span className="sm:hidden">Lançar</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-[1400px] w-full mx-auto">
          <Suspense
            fallback={
              <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-400">
                <div className="w-6 h-6 rounded-full border-2 border-slate-700 border-t-blue-500 animate-spin" />
                <p className="text-xs">Carregando tela...</p>
              </div>
            }
          >
          {activeTab === 'dashboard' && (
            <DashboardView
              uid={user.uid}
              transactions={transactions}
              categories={categories}
              cards={cards}
              wallets={wallets}
              investments={investments}
              debts={debts}
              fxRates={fxRates}
              goals={goals}
              recurringTransactions={recurringTransactions}
              closingChecklistDoc={closingChecklistDoc}
              loading={dataLoading}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              onChangeMonth={setSelectedMonth}
              onChangeYear={setSelectedYear}
              onOpenNewTransaction={openNewTransaction}
              onNavigateTab={setActiveTab}
              onOpenRecurring={() => {
                setTransactionsSubView('recurring');
                setActiveTab('transactions');
              }}
              onOpenGoals={() => {
                setCategoriesSubView('goals');
                setActiveTab('categories');
              }}
              onAskAssistant={(prompt) => {
                setAssistantMode('personal');
                setPendingAssistantPrompt(prompt);
                setActiveTab('assistant');
              }}
              onDownloadBackup={() => void handleQuickBackupDownload()}
            />
          )}

          {activeTab === 'transactions' && (
            <TransactionsView
              uid={user.uid}
              user={user}
              profile={profile}
              transactions={transactions}
              categories={categories}
              cards={cards}
              wallets={wallets}
              categoryRules={categoryRules}
              recurringTransactions={recurringTransactions}
              requestedSubView={transactionsSubView}
              onChangeSubView={setTransactionsSubView}
              onOpenNew={openNewTransaction}
              onEditTransaction={openEditTransaction}
              onNavigateTab={setActiveTab}
            />
          )}

          {activeTab === 'cards' && (
            <CardsView
              uid={user.uid}
              user={user}
              profile={profile}
              cards={cards}
              transactions={transactions}
              categories={categories}
              categoryRules={categoryRules}
              recurringTransactions={recurringTransactions}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              onChangeMonth={setSelectedMonth}
              onChangeYear={setSelectedYear}
              onOpenNewTransaction={openNewTransaction}
              onEditTransaction={openEditTransaction}
            />
          )}

          {activeTab === 'categories' && (
            <CategoriesView
              uid={user.uid}
              categories={categories}
              transactions={transactions}
              recurringTransactions={recurringTransactions}
              goals={goals}
              categoryRules={categoryRules}
              cards={cards}
              requestedSubView={categoriesSubView}
              onChangeSubView={setCategoriesSubView}
            />
          )}

          {activeTab === 'planning' && (
            <PlanningView
              uid={user.uid}
              wallets={wallets}
              debts={debts}
              transactions={transactions}
              categories={categories}
              cards={cards}
              investments={investments}
              netWorthSnapshots={netWorthSnapshots}
              fxRates={fxRates}
              recurringTransactions={recurringTransactions}
              annualProvisions={annualProvisions}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              onQuickLaunch={(preset) =>
                openNewTransaction(preset?.type ?? 'expense', '', false, preset ?? null)
              }
            />
          )}

          {activeTab === 'reports' && (
            <ReportsView
              transactions={transactions}
              categories={categories}
              cards={cards}
              wallets={wallets}
              debts={debts}
              investments={investments}
              fxRates={fxRates}
              userName={userName}
            />
          )}

          {activeTab === 'assistant' && (
            <AssistantView
              user={user}
              profile={profile}
              transactions={transactions}
              categories={categories}
              cards={cards}
              wallets={wallets}
              debts={debts}
              investments={investments}
              fxRates={fxRates}
              goals={goals}
              categoryRules={categoryRules}
              recurringTransactions={recurringTransactions}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              family={family}
              familyMembers={familyMembers}
              familySummaries={familySummaries}
              familySharedGoals={familySharedGoals}
              familySharedExpenses={familySharedExpenses}
              assistantMode={assistantMode}
              onChangeMode={setAssistantMode}
              onNavigateTab={setActiveTab}
              initialPrompt={pendingAssistantPrompt}
              onConsumeInitialPrompt={() => setPendingAssistantPrompt(null)}
            />
          )}

          {activeTab === 'family' && (
            <FamilyView
              user={user}
              profile={profile}
              family={family}
              familyInvalidOrRemoved={familyInvalidOrRemoved}
              members={familyMembers}
              summaries={familySummaries}
              sharedGoals={familySharedGoals}
              sharedExpenses={familySharedExpenses}
              onOpenFamilyAgent={() => {
                setAssistantMode('family');
                setActiveTab('assistant');
              }}
              onNavigateTab={setActiveTab}
            />
          )}

          {activeTab === 'profile' && (
            <ProfileView
              user={user}
              profile={profile}
              theme={theme}
              onToggleTheme={toggleTheme}
              notificationsEnabled={notificationsEnabled}
              onToggleNotifications={toggleNotifications}
              backupData={{
                categories,
                cards,
                transactions,
                recurringTransactions,
                goals,
                categoryRules,
                wallets,
                debts,
                annualProvisions,
                closingChecklists: closingChecklistDoc ? [closingChecklistDoc] : [],
                investments,
                netWorthSnapshots,
              }}
            />
          )}
          </Suspense>
        </main>
      </div>

      {/* Mobile Quick Voice Entry FAB */}
      <button
        type="button"
        onClick={() => openNewTransaction('expense', '', true)}
        aria-label="Lançar gasto por voz"
        title="Lançar gasto por voz"
        className="lg:hidden fixed bottom-20 right-4 z-30 w-12 h-12 rounded-full bg-blue-600 hover:bg-blue-500 text-white shadow-lg flex items-center justify-center transition-colors"
      >
        <Mic className="w-5 h-5" />
      </button>

      <TransactionModal
        open={modalOpen}
        uid={user.uid}
        categories={categories}
        cards={cards}
        wallets={wallets}
        transactions={transactions}
        categoryRules={categoryRules}
        prefill={modalPrefill}
        editingTransaction={editingTx}
        defaultType={modalDefaultType}
        defaultCardId={modalDefaultCardId}
        startInVoiceMode={modalStartInVoice}
        onClose={() => {
          setModalOpen(false);
          setEditingTx(null);
          setModalDefaultCardId('');
          setModalStartInVoice(false);
          setModalPrefill(null);
        }}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        transactions={transactions}
        privacyMode={privacyMode}
        theme={theme}
        onNavigate={setActiveTab}
        onNewTransaction={() => openNewTransaction('expense')}
        onSelectTransaction={openEditTransaction}
        onTogglePrivacy={togglePrivacyMode}
        onToggleTheme={toggleTheme}
        onDownloadBackup={handleQuickBackupDownload}
      />
    </div>
  );
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [, setVerificationTick] = useState(0);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0B1120] text-slate-300 flex items-center justify-center">
        <div className="text-center space-y-2">
          <div className="w-10 h-10 rounded-lg bg-blue-600/20 border border-blue-500/30 mx-auto flex items-center justify-center font-display font-bold text-blue-400">
            N
          </div>
          <p className="text-xs text-slate-400">Carregando NEXO FINANCE AI...</p>
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <FeedbackProvider>
        {!user ? (
          <AuthScreen />
        ) : !user.emailVerified ? (
          <EmailVerificationGate
            user={user}
            onVerified={() => setVerificationTick((t) => t + 1)}
          />
        ) : (
          <AuthenticatedApp user={user} />
        )}
        <OfflineIndicator />
      </FeedbackProvider>
    </ErrorBoundary>
  );
}
