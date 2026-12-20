import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { Plus } from 'lucide-react';
import { AuthScreen, EmailVerificationGate } from './components/AuthScreen';
import { CardsView } from './components/CardsView';
import { CategoriesSubView, CategoriesView } from './components/CategoriesView';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FamilyView } from './components/FamilyView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ProfileView } from './components/ProfileView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ReportsView } from './components/ReportsView';
import { Sidebar } from './components/Sidebar';
import { TransactionModal } from './components/TransactionModal';
import { TransactionsView } from './components/TransactionsView';
import { AssistantView } from './components/AssistantView';
import { computeDashboardAnalytics } from './lib/analytics';
import { auth } from './lib/firebase';
import { getCurrentMonthYearSaoPaulo } from './lib/formatters';
import {
  ensureUserProfileAndDefaultCategories,
  subscribeCards,
  subscribeCategories,
  subscribeCategoryRules,
  subscribeGoals,
  subscribeRecurringTransactions,
  subscribeTransactions,
  subscribeUserProfile,
} from './services/firestoreService';
import {
  subscribeFamilyGroup,
  subscribeFamilyMembers,
  subscribeFamilyMemberSummaries,
  syncMemberSummary,
} from './services/familyService';
import {
  AppTab,
  Category,
  CategoryRule,
  CreditCard,
  FamilyGroup,
  FamilyMember,
  FamilyMemberSummary,
  FinancialGoal,
  RecurringTransaction,
  Transaction,
  TransactionType,
  UserProfile,
} from './types/finance';

const TAB_TITLES: Record<AppTab, string> = {
  dashboard: 'Dashboard',
  transactions: 'Movimentações',
  cards: 'Faturas',
  categories: 'Categorias',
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

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [cards, setCards] = useState<CreditCard[]>([]);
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

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [modalDefaultType, setModalDefaultType] = useState<TransactionType>('expense');
  const [modalDefaultCardId, setModalDefaultCardId] = useState<string>('');

  const lastSyncedSignatureRef = useRef<string>('');

  useEffect(() => {
    let active = true;
    setDataLoading(true);

    let unsubProfile: (() => void) | undefined;
    let unsubCategories: (() => void) | undefined;
    let unsubCards: (() => void) | undefined;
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
      unsubRecurring?.();
      unsubGoals?.();
      unsubRules?.();
      unsubTransactions?.();
    };
  }, [user]);

  const activeFamilyId = profile?.familyId || '';

  useEffect(() => {
    if (!activeFamilyId) {
      setFamily(null);
      setFamilyInvalidOrRemoved(false);
      setFamilyMembers([]);
      setFamilySummaries([]);
      return;
    }

    const unsubGroup = subscribeFamilyGroup(activeFamilyId, (fam, removed) => {
      setFamily(fam);
      setFamilyInvalidOrRemoved(Boolean(removed));
    });
    const unsubMembers = subscribeFamilyMembers(activeFamilyId, setFamilyMembers);
    const unsubSummaries = subscribeFamilyMemberSummaries(activeFamilyId, setFamilySummaries);

    return () => {
      unsubGroup();
      unsubMembers();
      unsubSummaries();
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
    defaultCardId: string = ''
  ) => {
    setEditingTx(null);
    setModalDefaultType(defaultType);
    setModalDefaultCardId(defaultCardId);
    setModalOpen(true);
  };

  const openEditTransaction = (tx: Transaction) => {
    setEditingTx(tx);
    setModalDefaultType(tx.type);
    setModalDefaultCardId(tx.cardId || (tx.isBoleto ? '__boleto__' : ''));
    setModalOpen(true);
  };

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100 flex flex-col lg:flex-row">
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
            <PWAInstallButton variant="header" />
            <button
              type="button"
              onClick={() => openNewTransaction('expense')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Lançar movimentação
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-[1400px] w-full mx-auto">
          {activeTab === 'dashboard' && (
            <DashboardView
              uid={user.uid}
              transactions={transactions}
              categories={categories}
              cards={cards}
              goals={goals}
              recurringTransactions={recurringTransactions}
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

          {activeTab === 'reports' && (
            <ReportsView
              transactions={transactions}
              categories={categories}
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
              goals={goals}
              categoryRules={categoryRules}
              recurringTransactions={recurringTransactions}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              family={family}
              familyMembers={familyMembers}
              familySummaries={familySummaries}
              assistantMode={assistantMode}
              onChangeMode={setAssistantMode}
              onNavigateTab={setActiveTab}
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
              onOpenFamilyAgent={() => {
                setAssistantMode('family');
                setActiveTab('assistant');
              }}
              onNavigateTab={setActiveTab}
            />
          )}

          {activeTab === 'profile' && <ProfileView user={user} profile={profile} />}
        </main>
      </div>

      <TransactionModal
        open={modalOpen}
        uid={user.uid}
        categories={categories}
        cards={cards}
        editingTransaction={editingTx}
        defaultType={modalDefaultType}
        defaultCardId={modalDefaultCardId}
        onClose={() => {
          setModalOpen(false);
          setEditingTx(null);
          setModalDefaultCardId('');
        }}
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
    </ErrorBoundary>
  );
}
