export type TransactionType = 'income' | 'expense';

export type AppTab =
  | 'dashboard'
  | 'transactions'
  | 'cards'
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
  dayOfMonth: number; // 1..31
  active: boolean;
  lastGeneratedMonth: string; // '' or 'YYYY-MM'
  notes?: string;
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
}
