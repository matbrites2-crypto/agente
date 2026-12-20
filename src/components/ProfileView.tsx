import React, { useEffect, useState } from 'react';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  signOut,
  updatePassword,
  updateProfile,
  User,
} from 'firebase/auth';
import { CheckCircle2, KeyRound, LogOut, Save, Shield, Smartphone } from 'lucide-react';
import { auth } from '../lib/firebase';
import { formatUserErrorMessage } from '../lib/formatters';
import { updateUserDisplayName } from '../services/firestoreService';
import { UserProfile } from '../types/finance';
import { PWAInstallButton } from './PWAInstallButton';

interface ProfileViewProps {
  user: User;
  profile: UserProfile | null;
}

export function ProfileView({ user, profile }: ProfileViewProps) {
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

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-100">Perfil e Segurança</h1>
        <p className="text-sm text-slate-400 mt-1">
          Gerencie seus dados pessoais, credenciais de acesso e isolamento da conta.
        </p>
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
    </div>
  );
}
