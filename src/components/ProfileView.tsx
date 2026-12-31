import React, { useEffect, useRef, useState } from 'react';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  signOut,
  updatePassword,
  updateProfile,
  User,
} from 'firebase/auth';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Download,
  KeyRound,
  Lock,
  LogOut,
  Moon,
  Save,
  Shield,
  Smartphone,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { formatUserErrorMessage, getTodaySaoPauloISO } from '../lib/formatters';
import {
  clearStoredPinHash,
  getStoredPinHash,
  hashUserPin,
  setStoredPinHash,
} from '../lib/pinLock';
import {
  BackupRestorePayload,
  deleteAllUserDataAndAccount,
  restoreBackupBatch,
  updateUserDisplayName,
} from '../services/firestoreService';
import {
  AnnualProvision,
  Category,
  CategoryRule,
  ClosingChecklistDoc,
  CreditCard,
  DebtItem,
  FinancialGoal,
  InvestmentItem,
  NetWorthSnapshot,
  RecurringTransaction,
  Transaction,
  UserProfile,
  Wallet,
} from '../types/finance';
import { recordBackupDownloaded } from './BackupReminderBanner';
import { PWAInstallButton } from './PWAInstallButton';

interface ProfileBackupData {
  categories: Category[];
  cards: CreditCard[];
  transactions: Transaction[];
  recurringTransactions: RecurringTransaction[];
  goals: FinancialGoal[];
  categoryRules: CategoryRule[];
  wallets?: Wallet[];
  debts?: DebtItem[];
  annualProvisions?: AnnualProvision[];
  closingChecklists?: ClosingChecklistDoc[];
  investments?: InvestmentItem[];
  netWorthSnapshots?: NetWorthSnapshot[];
}

interface ProfileViewProps {
  user: User;
  profile: UserProfile | null;
  backupData?: ProfileBackupData;
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
  notificationsEnabled?: boolean;
  onToggleNotifications?: () => Promise<void> | void;
}

export function ProfileView({
  user,
  profile,
  backupData,
  theme = 'dark',
  onToggleTheme,
  notificationsEnabled = false,
  onToggleNotifications,
}: ProfileViewProps) {
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [restorePreview, setRestorePreview] = useState<{
    fileName: string;
    payload: BackupRestorePayload;
    counts: Record<string, number>;
  } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreFeedback, setRestoreFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [displayName, setDisplayName] = useState(
    profile?.displayName || user.displayName || ''
  );

  useEffect(() => {
    if (profile?.displayName) {
      setDisplayName(profile.displayName);
    }
  }, [profile?.displayName]);
  const [savingName, setSavingName] = useState(false);
  const [nameFeedback, setNameFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Local PIN lock state
  const [hasPin, setHasPin] = useState<boolean>(() => Boolean(getStoredPinHash(user.uid)));
  const [pinInput, setPinInput] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [pinFeedback, setPinFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // LGPD full account deletion state
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const hasPasswordProvider = user.providerData.some((p) => p.providerId === 'password');

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    setNameFeedback(null);
    const trimmed = displayName.trim();
    if (!trimmed) {
      setNameFeedback({ type: 'error', text: 'Informe um nome válido.' });
      return;
    }

    setSavingName(true);
    try {
      await updateProfile(user, { displayName: trimmed });
      await updateUserDisplayName(user.uid, trimmed);
      setNameFeedback({ type: 'success', text: 'Nome atualizado com sucesso.' });
    } catch (err) {
      setNameFeedback({
        type: 'error',
        text: formatUserErrorMessage(err, 'Não foi possível atualizar seu nome.'),
      });
    } finally {
      setSavingName(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);

    if (!currentPassword || newPassword.length < 6) {
      setPasswordFeedback({
        type: 'error',
        text: 'Informe a senha atual e uma nova senha com no mínimo 6 caracteres.',
      });
      return;
    }

    if (newPassword !== confirmNewPassword) {
      setPasswordFeedback({ type: 'error', text: 'A confirmação da nova senha não confere.' });
      return;
    }

    if (!user.email) return;

    setSavingPassword(true);
    try {
      const credential = EmailAuthProvider.credential(user.email, currentPassword);
      await reauthenticateWithCredential(user, credential);
      await updatePassword(user, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPasswordFeedback({ type: 'success', text: 'Senha alterada com segurança.' });
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setPasswordFeedback({ type: 'error', text: 'A senha atual informada está incorreta.' });
      } else {
        setPasswordFeedback({
          type: 'error',
          text: 'Não foi possível alterar a senha. Tente sair e entrar novamente.',
        });
      }
    } finally {
      setSavingPassword(false);
    }
  };

  const handleDownloadBackup = () => {
    if (!backupData) return;
    setBackupMessage(null);
    const todayISO = getTodaySaoPauloISO();
    const payload = {
      app: 'NEXO FINANCE AI',
      exportedAt: new Date().toISOString(),
      account: {
        uid: user.uid,
        displayName: profile?.displayName || user.displayName || '',
        email: user.email || '',
      },
      summary: {
        transactions: backupData.transactions.length,
        categories: backupData.categories.length,
        cards: backupData.cards.length,
        recurringTransactions: backupData.recurringTransactions.length,
        goals: backupData.goals.length,
        categoryRules: backupData.categoryRules.length,
        wallets: backupData.wallets?.length ?? 0,
        debts: backupData.debts?.length ?? 0,
        annualProvisions: backupData.annualProvisions?.length ?? 0,
        closingChecklists: backupData.closingChecklists?.length ?? 0,
        investments: backupData.investments?.length ?? 0,
        netWorthSnapshots: backupData.netWorthSnapshots?.length ?? 0,
      },
      data: backupData,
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
    setBackupMessage(
      `Backup baixado com ${backupData.transactions.length} movimentações, ${backupData.cards.length} cartões, ${backupData.goals.length} metas e ${backupData.investments?.length ?? 0} investimentos.`
    );
  };

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setRestoreFeedback(null);
    setRestorePreview(null);
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { data?: BackupRestorePayload } & BackupRestorePayload;
      const rawData: BackupRestorePayload =
        parsed && typeof parsed === 'object' && parsed.data && typeof parsed.data === 'object'
          ? parsed.data
          : parsed;

      const payload: BackupRestorePayload = {
        categories: Array.isArray(rawData.categories) ? rawData.categories : [],
        cards: Array.isArray(rawData.cards) ? rawData.cards : [],
        transactions: Array.isArray(rawData.transactions) ? rawData.transactions : [],
        recurringTransactions: Array.isArray(rawData.recurringTransactions)
          ? rawData.recurringTransactions
          : [],
        goals: Array.isArray(rawData.goals) ? rawData.goals : [],
        categoryRules: Array.isArray(rawData.categoryRules) ? rawData.categoryRules : [],
        wallets: Array.isArray(rawData.wallets) ? rawData.wallets : [],
        debts: Array.isArray(rawData.debts) ? rawData.debts : [],
        annualProvisions: Array.isArray(rawData.annualProvisions) ? rawData.annualProvisions : [],
        closingChecklists: Array.isArray(rawData.closingChecklists) ? rawData.closingChecklists : [],
        investments: Array.isArray(rawData.investments) ? rawData.investments : [],
        netWorthSnapshots: Array.isArray(rawData.netWorthSnapshots) ? rawData.netWorthSnapshots : [],
      };

      const counts = {
        transactions: payload.transactions?.length ?? 0,
        categories: payload.categories?.length ?? 0,
        cards: payload.cards?.length ?? 0,
        recurring: payload.recurringTransactions?.length ?? 0,
        goals: payload.goals?.length ?? 0,
        rules: payload.categoryRules?.length ?? 0,
        wallets: payload.wallets?.length ?? 0,
        debts: payload.debts?.length ?? 0,
        provisions: payload.annualProvisions?.length ?? 0,
        checklists: payload.closingChecklists?.length ?? 0,
        investments: payload.investments?.length ?? 0,
        snapshots: payload.netWorthSnapshots?.length ?? 0,
      };
      const totalItems = Object.values(counts).reduce((a, b) => a + b, 0);
      if (totalItems === 0) {
        setRestoreFeedback({
          type: 'error',
          text: 'O arquivo JSON não contém registros compatíveis para restaurar.',
        });
        return;
      }

      setRestorePreview({ fileName: file.name, payload, counts });
    } catch {
      setRestoreFeedback({
        type: 'error',
        text: 'Não foi possível ler este arquivo JSON. Verifique se é um backup válido.',
      });
    }
  };

  const handleConfirmRestore = async () => {
    if (!restorePreview || restoring) return;
    setRestoring(true);
    setRestoreFeedback(null);
    try {
      const result = await restoreBackupBatch(user.uid, restorePreview.payload);
      const totalAdded =
        result.categoriesAdded +
        result.cardsAdded +
        result.transactionsAdded +
        result.recurringAdded +
        result.goalsAdded +
        result.rulesAdded +
        result.walletsAdded +
        result.debtsAdded +
        result.provisionsAdded +
        result.checklistsAdded +
        result.investmentsAdded +
        (result.snapshotsAdded ?? 0);

      setRestorePreview(null);
      setRestoreFeedback({
        type: 'success',
        text:
          totalAdded > 0
            ? `Restauração concluída: ${totalAdded} registros adicionados (${result.transactionsAdded} movimentações, ${result.categoriesAdded} categorias, ${result.cardsAdded} cartões, ${result.goalsAdded} metas, ${result.provisionsAdded} provisões, ${result.checklistsAdded} fechamentos, ${result.investmentsAdded} investimentos, ${result.snapshotsAdded ?? 0} snapshots). Itens que já existiam foram mantidos.`
            : 'Nenhum item novo para restaurar — todos os registros do backup já estão na sua conta.',
      });
    } catch (err) {
      setRestoreFeedback({
        type: 'error',
        text: formatUserErrorMessage(err, 'Erro ao restaurar o backup.'),
      });
    } finally {
      setRestoring(false);
    }
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinFeedback(null);
    const clean = pinInput.replace(/\D/g, '');
    if (clean.length < 4 || clean.length > 6) {
      setPinFeedback({ type: 'error', text: 'Digite um PIN numérico de 4 a 6 dígitos.' });
      return;
    }
    if (clean !== pinConfirm.replace(/\D/g, '')) {
      setPinFeedback({ type: 'error', text: 'Os dois campos de PIN não conferem.' });
      return;
    }
    try {
      const hash = await hashUserPin(user.uid, clean);
      setStoredPinHash(user.uid, hash);
      setHasPin(true);
      setPinInput('');
      setPinConfirm('');
      setPinFeedback({
        type: 'success',
        text: 'Bloqueio rápido por PIN ativado neste aparelho.',
      });
    } catch {
      setPinFeedback({ type: 'error', text: 'Não foi possível salvar o PIN neste navegador.' });
    }
  };

  const handleRemovePin = () => {
    clearStoredPinHash(user.uid);
    setHasPin(false);
    setPinInput('');
    setPinConfirm('');
    setPinFeedback({ type: 'success', text: 'Bloqueio por PIN removido deste aparelho.' });
  };

  const handleDeleteAccountLGPD = async () => {
    if (deleteConfirmText.trim().toUpperCase() !== 'EXCLUIR') {
      setDeleteError('Digite exatamente EXCLUIR para confirmar.');
      return;
    }
    setDeletingAccount(true);
    setDeleteError(null);
    try {
      await deleteAllUserDataAndAccount(user);
      clearStoredPinHash(user.uid);
      setDeleteModalOpen(false);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/requires-recent-login') {
        setDeleteError(
          'Por segurança, saia da conta, faça login novamente e tente excluir logo em seguida.'
        );
      } else {
        setDeleteError(
          formatUserErrorMessage(
            err,
            'Não foi possível concluir a exclusão agora. Tente novamente.'
          )
        );
      }
    } finally {
      setDeletingAccount(false);
    }
  };

  const notificationsSupported = typeof window !== 'undefined' && 'Notification' in window;

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-100">Perfil e Segurança</h1>
        <p className="text-sm text-slate-400 mt-1">
          Gerencie seus dados pessoais, preferências visuais, backup e isolamento da conta.
        </p>
      </div>

      {/* Appearance & Reminders Preferences */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {onToggleTheme && (
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              {theme === 'light' ? (
                <Sun className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              ) : (
                <Moon className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
              )}
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-100">
                  Aparência do aplicativo
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  {theme === 'light' ? 'Tema claro ativo' : 'Tema escuro ativo'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleTheme}
              className="px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0"
            >
              {theme === 'light' ? 'Usar escuro' : 'Usar claro'}
            </button>
          </div>
        )}

        {onToggleNotifications && (
          <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-5 flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <Bell
                className={`w-5 h-5 shrink-0 mt-0.5 ${
                  notificationsEnabled ? 'text-emerald-400' : 'text-slate-400'
                }`}
              />
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-100">
                  Lembretes de vencimento
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  {!notificationsSupported
                    ? 'Não suportado neste navegador'
                    : notificationsEnabled
                    ? 'Aviso diário de boletos vencendo'
                    : 'Ative avisos locais no navegador'}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={!notificationsSupported}
              onClick={() => void onToggleNotifications()}
              className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                notificationsEnabled
                  ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-600/30'
                  : 'border border-slate-700 hover:bg-slate-800 text-slate-200'
              }`}
            >
              {notificationsEnabled ? 'Ativo' : 'Ativar'}
            </button>
          </div>
        )}
      </div>

      {/* Account Overview */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <Shield className="w-5 h-5 text-blue-400 shrink-0" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Identidade Firebase
              </h2>
              <p className="text-xs text-slate-400">
                Todos os seus dados financeiros ficam vinculados exclusivamente a esta conta.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => signOut(auth)}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Encerrar sessão
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-slate-800/80 text-sm">
          <div>
            <p className="text-xs text-slate-500">E-mail cadastrado</p>
            <p className="text-slate-200 font-medium mt-1 truncate">{user.email}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Status de verificação</p>
            <p className="text-emerald-400 font-medium mt-1 inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              E-mail verificado
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">UID exclusivo</p>
            <p className="font-mono-tabular text-xs text-slate-300 mt-1.5 truncate">{user.uid}</p>
          </div>
        </div>
      </div>

      {/* Install on Android / Mobile */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <Smartphone className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              Aplicativo no celular (Android / iPhone)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Instale o NEXO FINANCE AI na tela inicial do seu aparelho para abrir em tela cheia
              como um aplicativo nativo.
            </p>
          </div>
        </div>
        <PWAInstallButton variant="card" />
      </div>

      {/* Complete Data Backup & Restore */}
      {backupData && (
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <Download className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="font-display text-base font-semibold text-slate-100">
                  Backup e restauração de dados
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Baixe uma cópia completa ou restaure um arquivo JSON sem apagar os itens que já
                  existem na sua conta.
                </p>
                <p className="text-[11px] text-slate-500 font-mono-tabular mt-1">
                  {backupData.transactions.length} movimentações · {backupData.categories.length}{' '}
                  categorias · {backupData.cards.length} cartões · {backupData.goals.length} metas
                  {(backupData.wallets?.length ?? 0) > 0
                    ? ` · ${backupData.wallets?.length} bancos`
                    : ''}
                  {(backupData.debts?.length ?? 0) > 0
                    ? ` · ${backupData.debts?.length} dívidas`
                    : ''}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleDownloadBackup}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Baixar backup
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                Restaurar JSON
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleSelectRestoreFile}
                className="hidden"
              />
            </div>
          </div>

          {backupMessage && (
            <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{backupMessage}</span>
            </div>
          )}

          {restorePreview && (
            <div className="p-4 rounded-lg bg-[#0B1120] border border-blue-500/30 space-y-3">
              <div>
                <p className="text-xs font-medium text-slate-100">
                  Prévia da restauração: {restorePreview.fileName}
                </p>
                <p className="text-[11px] text-slate-400 mt-1 font-mono-tabular">
                  {restorePreview.counts.transactions} movimentações ·{' '}
                  {restorePreview.counts.categories} categorias · {restorePreview.counts.cards}{' '}
                  cartões · {restorePreview.counts.recurring} contas fixas ·{' '}
                  {restorePreview.counts.goals} metas · {restorePreview.counts.wallets} bancos ·{' '}
                  {restorePreview.counts.debts} dívidas
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Apenas registros novos serão adicionados; dados existentes não serão substituídos.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={restoring}
                  onClick={handleConfirmRestore}
                  className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white"
                >
                  {restoring ? 'Restaurando...' : 'Confirmar restauração'}
                </button>
                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => setRestorePreview(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}

          {restoreFeedback && (
            <div
              className={`p-3 rounded-lg border text-xs ${
                restoreFeedback.type === 'success'
                  ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300'
                  : 'bg-red-950/40 border-red-800/60 text-red-300'
              }`}
            >
              {restoreFeedback.text}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Personal Data Form */}
        <form
          onSubmit={handleSaveName}
          className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-slate-100">Dados pessoais</h2>

          {nameFeedback && (
            <div
              className={`p-3 rounded-lg border text-xs ${
                nameFeedback.type === 'success'
                  ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300'
                  : 'bg-red-950/40 border-red-800/60 text-red-300'
              }`}
            >
              {nameFeedback.text}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Nome de exibição
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={100}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
            />
          </div>

          <button
            type="submit"
            disabled={savingName}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm font-medium text-white transition-colors"
          >
            <Save className="w-4 h-4" />
            {savingName ? 'Salvando...' : 'Salvar nome'}
          </button>
        </form>

        {/* Password Update */}
        <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-indigo-400" />
            <h2 className="font-display text-base font-semibold text-slate-100">Alteração de senha</h2>
          </div>

          {hasPasswordProvider ? (
            <form onSubmit={handleChangePassword} className="space-y-3.5">
              {passwordFeedback && (
                <div
                  className={`p-3 rounded-lg border text-xs ${
                    passwordFeedback.type === 'success'
                      ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300'
                      : 'bg-red-950/40 border-red-800/60 text-red-300'
                  }`}
                >
                  {passwordFeedback.text}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Senha atual</label>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Nova senha</label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Mínimo 6 caracteres"
                  className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Confirmar nova senha
                </label>
                <input
                  type="password"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100"
                />
              </div>

              <button
                type="submit"
                disabled={savingPassword}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-sm font-medium text-white transition-colors"
              >
                {savingPassword ? 'Atualizando...' : 'Atualizar senha'}
              </button>
            </form>
          ) : (
            <p className="text-sm text-slate-400 leading-relaxed">
              Você entrou utilizando sua conta Google. A senha e a verificação em duas etapas são
              gerenciadas diretamente pela sua conta Google.
            </p>
          )}
        </div>
      </div>

      {/* Local PIN Lock */}
      <div className="bg-[#111827] border border-slate-800/90 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Lock className={`w-5 h-5 shrink-0 mt-0.5 ${hasPin ? 'text-emerald-400' : 'text-slate-400'}`} />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Bloqueio rápido por PIN (neste aparelho)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {hasPin
                  ? 'PIN ativo. Ao reabrir o aplicativo neste navegador, será solicitado o código.'
                  : 'Opcional: defina um PIN de 4 a 6 dígitos para proteger o acesso rápido neste aparelho.'}
              </p>
            </div>
          </div>
          {hasPin && (
            <button
              type="button"
              onClick={handleRemovePin}
              className="px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
            >
              Remover PIN
            </button>
          )}
        </div>

        {pinFeedback && (
          <div
            className={`p-3 rounded-lg border text-xs ${
              pinFeedback.type === 'success'
                ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300'
                : 'bg-red-950/40 border-red-800/60 text-red-300'
            }`}
          >
            {pinFeedback.text}
          </div>
        )}

        <form onSubmit={handleSavePin} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              {hasPin ? 'Novo PIN (4 a 6 dígitos)' : 'PIN (4 a 6 dígitos)'}
            </label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
              placeholder="••••"
              className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">Confirmar PIN</label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={pinConfirm}
              onChange={(e) => setPinConfirm(e.target.value.replace(/\D/g, ''))}
              placeholder="••••"
              className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 font-mono-tabular"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors"
          >
            {hasPin ? 'Alterar PIN' : 'Ativar PIN'}
          </button>
        </form>
      </div>

      {/* LGPD Account & Data Deletion */}
      <div className="bg-[#111827] border border-red-900/50 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              Excluir conta e todos os dados (LGPD)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
              Remove permanentemente todas as suas movimentações, comprovantes, cartões, metas,
              bancos, dívidas, conversas e sua conta de acesso. Esta ação não pode ser desfeita.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setDeleteError(null);
            setDeleteConfirmText('');
            setDeleteModalOpen(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-red-700/70 bg-red-950/30 hover:bg-red-950/60 text-xs font-medium text-red-300 transition-colors whitespace-nowrap shrink-0"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Excluir minha conta
        </button>
      </div>

      {deleteModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#111827] border border-red-800/70 rounded-xl p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="font-display text-base font-semibold text-slate-100">
                  Confirmar exclusão permanente
                </h3>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  Todos os seus dados financeiros serão apagados definitivamente. Recomenda-se
                  baixar um backup JSON antes de continuar.
                </p>
              </div>
            </div>

            {deleteError && (
              <div className="p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-300">
                {deleteError}
              </div>
            )}

            <div>
              <label className="block text-xs text-slate-300 mb-1.5">
                Digite <strong className="text-red-300">EXCLUIR</strong> para confirmar:
              </label>
              <input
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="EXCLUIR"
                className="w-full px-3.5 py-2 rounded-lg bg-[#0B1120] border border-slate-700 focus:border-red-500 focus:outline-none text-sm text-slate-100 font-mono-tabular uppercase"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => setDeleteModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingAccount || deleteConfirmText.trim().toUpperCase() !== 'EXCLUIR'}
                onClick={handleDeleteAccountLGPD}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 text-xs font-medium text-white"
              >
                {deletingAccount ? 'Excluindo tudo...' : 'Apagar conta e dados'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
