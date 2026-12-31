export type TransactionType = 'income' | 'expense';
export type SpendingGroupPreference = 'auto' | 'essencial' | 'nao_essencial';

export type SupportedCurrency = 'BRL' | 'USD' | 'EUR';
export type RecurringFrequency = 'monthly' | 'weekly' | 'biweekly' | 'yearly';
export type WalletKind = 'checking' | 'savings' | 'cash' | 'voucher' | 'investment';

export type AppTab =
  | 'dashboard'
  | 'transactions'
  | 'cards'
  | 'planning'
  | 'categories'
  | 'reports'
  | 'assistant'
  | 'family'
  | 'profile';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  familyId?: string;
  aiRequestsToday: number;
  aiLastRequestDate: string;
  assistantName?: string;
  assistantAvatar?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Category {
  id: string;
  uid: string;
  name: string;
  type: TransactionType;
  color: string;
  isDefault: boolean;
  monthlyLimitCents?: number;
  rolloverEnabled?: boolean;
  spendingGroup?: SpendingGroupPreference;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CreditCard {
  id: string;
  uid: string;
  name: string;
  lastDigits: string;
  brand: string;
  color: string;
  limitCents: number;
  closingDay: number;
  dueDay: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Transaction {
  id: string;
  uid: string;
  description: string;
  amountCents: number;
  type: TransactionType;
  categoryId: string;
  categoryName: string;
  date: string; // YYYY-MM-DD
  notes?: string;
  cardId?: string;
  cardName?: string;
  installmentGroupId?: string;
  installmentNumber?: number;
  installmentTotal?: number;
  isInvoicePayment?: boolean;
  invoiceMonthKey?: string; // YYYY-MM
  isBoleto?: boolean;
  boletoPaid?: boolean;
  spendingGroup?: SpendingGroupPreference;
  walletId?: string;
  walletName?: string;
  isTransfer?: boolean;
  originalCurrency?: SupportedCurrency;
  originalAmountCents?: number;
  hasReceipt?: boolean;
  tags?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RecurringTransaction {
  id: string;
  uid: string;
  description: string;
  amountCents: number;
  type: TransactionType;
  categoryId: string;
  categoryName: string;
  cardId?: string;
  cardName?: string;
  isBoleto?: boolean;
  walletId?: string;
  walletName?: string;
  dayOfMonth: number; // 1..31
  frequency?: RecurringFrequency;
  targetMonth?: number; // 1..12 for yearly items (0 when unused)
  endDate?: string; // '' or YYYY-MM-DD
  annualAdjustmentPct?: number; // 0..100
  active: boolean;
  lastGeneratedMonth: string; // '' or 'YYYY-MM'
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Wallet {
  id: string;
  uid: string;
  name: string;
  kind: WalletKind;
  balanceCents: number;
  currency?: SupportedCurrency;
  color: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface NetWorthSnapshot {
  uid: string;
  monthKey: string; // YYYY-MM
  walletsCents: number;
  investmentsCents: number;
  debtsCents: number;
  netWorthCents: number;
  updatedAt?: unknown;
}

export interface DebtItem {
  id: string;
  uid: string;
  name: string;
  balanceCents: number;
  monthlyInterestPct: number;
  minPaymentCents: number;
  dueDay: number; // 0..31
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AnnualProvision {
  id: string;
  uid: string;
  title: string;
  annualAmountCents: number;
  dueMonth: number; // 1..12
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ClosingChecklistDoc {
  uid: string;
  monthKey: string; // YYYY-MM
  reviewedIssues: boolean;
  reviewedBudgets: boolean;
  savedSurplus: boolean;
  plannedNextMonth: boolean;
  updatedAt?: unknown;
}

export interface SavedFilterPreset {
  id: string;
  name: string;
  type: 'all' | TransactionType;
  categoryId: string;
  cardId: string;
  walletId: string;
  tag: string;
  search: string;
}

export interface TransactionReceipt {
  id: string; // matches transactionId
  uid: string;
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  dataUrl: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FinancialGoal {
  id: string;
  uid: string;
  title: string;
  targetCents: number;
  currentCents: number;
  deadline: string; // '' or YYYY-MM-DD
  color: string;
  status: 'active' | 'completed';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CategoryRule {
  id: string;
  uid: string;
  pattern: string;
  type: TransactionType;
  categoryId: string;
  categoryName: string;
  cardId?: string;
  cardName?: string;
  tags?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type InvestmentType =
  | 'tesouro'
  | 'cdb'
  | 'acoes'
  | 'fiis'
  | 'fundos'
  | 'crypto'
  | 'outros';

export interface InvestmentItem {
  id: string;
  uid: string;
  name: string;
  assetType: InvestmentType;
  institution?: string;
  investedCents: number;
  currentCents: number;
  expectedAnnualYieldPct: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AssistantConversation {
  id: string;
  uid: string;
  title: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AssistantMessage {
  id: string;
  uid: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt?: unknown;
}

export interface AssistantAttachment {
  id: string;
  name: string;
  mimeType: string;
  kind: 'binary' | 'text';
  data: string;
  sizeBytes: number;
}

export interface SuggestedTransaction {
  localId: string;
  selected: boolean;
  saved: boolean;
  description: string;
  amountCents: number;
  type: TransactionType;
  categoryId: string;
  categoryName: string;
  date: string;
  notes: string;
  cardId?: string;
  cardName?: string;
  isBoleto?: boolean;
  tags?: string[];
}

export interface SuggestedCard {
  name: string;
  lastDigits: string;
  brand: string;
  limitCents: number;
  closingDay: number;
  dueDay: number;
}

export interface FamilyGroup {
  familyId: string;
  name: string;
  ownerUid: string;
  inviteCode: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FamilyMember {
  uid: string;
  familyId: string;
  displayName: string;
  email: string;
  role: 'owner' | 'member';
  shareSummary: boolean;
  inviteCodeUsed: string;
  joinedAt?: unknown;
  updatedAt?: unknown;
}

export interface FamilyMemberSummary {
  uid: string;
  familyId: string;
  displayName: string;
  monthKey: string;
  monthIncomeCents: number;
  monthExpenseCents: number;
  currentBalanceCents: number;
  topCategoriesJson?: string;
  updatedAt?: unknown;
}

export interface FamilyConversation {
  id: string;
  familyId: string;
  createdByUid: string;
  createdByName: string;
  title: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FamilyMessage {
  id: string;
  familyId: string;
  senderUid: string;
  authorName: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt?: unknown;
}

export interface FamilySharedGoal {
  id: string;
  familyId: string;
  title: string;
  targetCents: number;
  currentCents: number;
  deadline: string; // '' or YYYY-MM-DD
  color: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FamilyGoalContribution {
  id: string;
  familyId: string;
  goalId: string;
  memberUid: string;
  memberName: string;
  amountCents: number;
  note?: string;
  createdAt?: unknown;
}

export interface FamilySharedExpense {
  id: string;
  familyId: string;
  description: string;
  amountCents: number;
  paidByUid: string;
  paidByName: string;
  date: string; // YYYY-MM-DD
  settled: boolean;
  settlementNote?: string;
  settledAtDate?: string; // '' or YYYY-MM-DD
  splitMode?: 'equal' | 'proportional';
  participantUids?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FamilyCategoryBudget {
  id: string;
  familyId: string;
  categoryName: string;
  monthlyLimitCents: number;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CategorySummaryItem {
  categoryId: string;
  categoryName: string;
  color: string;
  totalCents: number;
  percentage: number;
  count: number;
}

export interface MonthlyPoint {
  monthKey: string; // YYYY-MM
  label: string; // Jan/26
  incomeCents: number;
  expenseCents: number;
  resultCents: number;
  accumulatedBalanceCents: number;
}

export interface CategoryBudgetProgress {
  categoryId: string;
  categoryName: string;
  color: string;
  limitCents: number;
  rolloverCents?: number;
  spentCents: number;
  remainingCents: number;
  percentage: number;
  status: 'within' | 'warning' | 'exceeded';
}

export interface MonthForecast {
  realizedIncomeCents: number;
  realizedExpenseCents: number;
  pendingRecurringIncomeCents: number;
  pendingRecurringExpenseCents: number;
  projectedIncomeCents: number;
  projectedExpenseCents: number;
  projectedResultCents: number;
  projectedEndBalanceCents: number;
  futureCardInstallments3MonthsCents: number;
}

export interface FinancialAlert {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
  actionLabel?: string;
  actionTab?: AppTab;
  actionSection?: 'recurring' | 'goals' | 'rules';
}

export interface DashboardAnalytics {
  currentBalanceCents: number;
  monthIncomeCents: number;
  monthExpenseCents: number;
  monthResultCents: number;
  prevMonthIncomeCents: number;
  prevMonthExpenseCents: number;
  prevMonthResultCents: number;
  incomeDeltaPct: number | null;
  expenseDeltaPct: number | null;
  resultDeltaPct: number | null;
  expensesByCategory: CategorySummaryItem[];
  monthlySeries: MonthlyPoint[];
  recentTransactions: Transaction[];
  health: {
    status: 'Saudável' | 'Atenção' | 'Crítico' | 'Sem dados';
    savingsRatePct: number;
    commitmentPct: number;
    summaryText: string;
  };
}

export interface FinancialContextForAI {
  referencia: {
    mesSelecionado: string;
    hojeBrasil: string;
    totalMovimentacoesRegistradas: number;
  };
  indicadoresGerais: {
    saldoAtualAcumulado: string;
    receitasMesSelecionado: string;
    despesasMesSelecionado: string;
    resultadoMesSelecionado: string;
    receitasMesAnterior: string;
    despesasMesAnterior: string;
    taxaPoupancaMesPct: string;
  };
  despesasPorCategoriaMesSelecionado: Array<{
    categoria: string;
    valor: string;
    participacaoPct: string;
    variacaoVsMesAnterior: string;
  }>;
  maioresDespesasMesSelecionado: Array<{
    descricao: string;
    categoria: string;
    valor: string;
    data: string;
  }>;
  evolucaoUltimos6Meses: Array<{
    mes: string;
    receitas: string;
    despesas: string;
    resultado: string;
    saldoAcumulado: string;
  }>;
  ultimasMovimentacoes: Array<{
    tipo: string;
    descricao: string;
    categoria: string;
    valor: string;
    data: string;
  }>;
  orcamentosMesSelecionado?: Array<{
    categoria: string;
    limiteMensal: string;
    gastoNoMes: string;
    utilizadoPct: string;
    situacao: string;
  }>;
  recorrenciasAtivas?: {
    receitasFixasMensais: string;
    despesasFixasMensais: string;
    pendentesNoMesAtual: number;
    itens: Array<{
      descricao: string;
      tipo: string;
      valor: string;
      diaVencimento: number;
      categoria: string;
    }>;
  };
  previsaoFechamentoMes?: {
    receitaProjetada: string;
    despesaProjetada: string;
    resultadoProjetado: string;
    saldoProjetadoFimMes: string;
    parcelasCartaoProximos3Meses: string;
  };
  metasFinanceiras?: Array<{
    titulo: string;
    acumulado: string;
    objetivo: string;
    progressoPct: string;
    prazo: string;
    situacao: string;
  }>;
  alertasAtivos?: Array<{
    severidade: string;
    titulo: string;
    detalhe: string;
  }>;
  faturasEBoletosMes?: {
    cartoesNoMes: string;
    cartoesEmAberto: string;
    boletosNoMes: string;
    boletosEmAberto: string;
    boletosVencidosQtd: number;
    boletosVencidosTotal: string;
    boletosVencendoEmBreveQtd: number;
    totalPagosNoMes: string;
    totalEmAbertoAteOMes: string;
  };
  diagnosticoCortes?: {
    gastosEssenciais: string;
    gastosNaoEssenciais: string;
    gastosNaoClassificados: string;
    distribuicao503020: {
      essenciaisPctDaRenda: string;
      estiloVidaPctDaRenda: string;
      poupancaPctDaRenda: string;
      metaEssenciais50: string;
      metaEstiloVida30: string;
      metaPoupanca20: string;
    };
    economiaPotencialMensalEstimada: string;
    resultadoProjetadoAposCortes: string;
    poupancaProjetadaAposCortesPct: string;
    oportunidadesDeCorte: Array<{
      prioridade: string;
      acao: string;
      motivo: string;
      economiaMensalEstimada: string;
    }>;
    gastosRepetidosEVazamentos: Array<{
      estabelecimento: string;
      grupo: string;
      frequencia: number;
      totalMes: string;
      ticketMedio: string;
    }>;
    categoriasEmAlta: Array<{
      categoria: string;
      mesAnterior: string;
      mesAtual: string;
      aumento: string;
    }>;
    assinaturasEGastosFixosOpcionais: Array<{
      descricao: string;
      categoria: string;
      valorMensal: string;
    }>;
  };
  carteirasEPatrimonio?: {
    totalCarteiras: string;
    totalInvestimentos?: string;
    totalDividas: string;
    patrimonioLiquido: string;
    carteiras: Array<{
      nome: string;
      tipo: string;
      saldo: string;
    }>;
  };
  investimentosResumo?: {
    totalAplicado: string;
    valorAtualTotal: string;
    lucroPrejuizoTotal: string;
    rentabilidadePct: string;
    quantidadeAtivos: number;
    ativos: Array<{
      nome: string;
      tipo: string;
      valorAtual: string;
      rentabilidadePct: string;
    }>;
  };
  dividasEFinanciamentos?: {
    totalEmAberto: string;
    parcelaMinimaTotalMensal: string;
    itens: Array<{
      nome: string;
      saldoDevedor: string;
      jurosMensalPct: string;
      parcelaMinima: string;
      diaVencimento: number;
    }>;
  };
  metasFamiliaresResumo?: Array<{
    titulo: string;
    acumulado: string;
    objetivo: string;
    progressoPct: string;
    prazo: string;
  }>;
  despesasCompartilhadasAbertas?: {
    quantidade: number;
    totalAberto: string;
    itens: Array<{
      descricao: string;
      valor: string;
      pagoPor: string;
      data: string;
    }>;
  };
}

export interface FamilyContextForAI {
  modo: 'familia_compartilhada';
  nomeFamilia: string;
  mesReferencia: string;
  hojeBrasil: string;
  membrosNoGrupo: number;
  membrosCompartilhandoResumo: number;
  totaisConsolidadosFamilia: {
    saldoAcumuladoConsolidado: string;
    receitasMesFamilia: string;
    despesasMesFamilia: string;
    resultadoMesFamilia: string;
  };
  resumoPorMembro: Array<{
    nome: string;
    mesReferencia: string;
    receitasMes: string;
    despesasMes: string;
    saldoAcumulado: string;
    principaisCategoriasDespesa: Array<{ categoria: string; valor: string }>;
  }>;
  categoriasConsolidadasDespesa: Array<{
    categoria: string;
    valorTotalFamilia: string;
  }>;
  metasCompartilhadasFamilia?: Array<{
    titulo: string;
    acumulado: string;
    objetivo: string;
    progressoPct: string;
    prazo: string;
  }>;
  despesasCompartilhadasAbertas?: {
    quantidade: number;
    totalAberto: string;
    itens: Array<{
      descricao: string;
      valor: string;
      pagoPor: string;
      data: string;
      divisao: string;
    }>;
  };
}
