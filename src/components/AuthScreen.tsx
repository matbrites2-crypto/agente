import React, { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  User as UserIcon,
} from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import { PWAInstallButton } from './PWAInstallButton';

type AuthMode = 'login' | 'register' | 'reset';

function translateFirebaseAuthError(code: string): string {
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'E-mail ou senha incorretos. Confira seus dados e tente novamente.';
    case 'auth/email-already-in-use':
      return 'Este e-mail já está cadastrado. Tente entrar ou recuperar sua senha.';
    case 'auth/weak-password':
      return 'A senha precisa ter pelo menos 6 caracteres.';
    case 'auth/invalid-email':
      return 'Informe um endereço de e-mail válido.';
    case 'auth/too-many-requests':
      return 'Muitas tentativas seguidas. Aguarde alguns minutos antes de tentar novamente.';
    case 'auth/popup-closed-by-user':
      return 'A janela de login com o Google foi fechada antes da conclusão.';
    case 'auth/operation-not-allowed':
      return 'O login por E-mail/Senha ainda não foi ativado no Console do Firebase (Authentication > Sign-in method > E-mail/senha). Você já pode entrar com sua conta Google abaixo.';
    default:
      return 'Não foi possível concluir a autenticação. Tente novamente.';
  }
}

export function EmailVerificationGate({
  user,
  onVerified,
}: {
  user: User;
  onVerified: () => void;
}) {
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const handleResend = async () => {
    setSending(true);
    setFeedback(null);
    try {
      await sendEmailVerification(user);
      setFeedback({
        type: 'success',
        text: 'E-mail de verificação reenviado. Confira sua caixa de entrada e spam.',
      });
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      setFeedback({ type: 'error', text: translateFirebaseAuthError(code) });
    } finally {
      setSending(false);
    }
  };

  const handleCheckVerified = async () => {
    setChecking(true);
    setFeedback(null);
    try {
      await user.reload();
      if (auth.currentUser?.emailVerified) {
        onVerified();
      } else {
        setFeedback({
          type: 'error',
          text: 'Seu e-mail ainda consta como pendente. Clique no link enviado para sua caixa de entrada.',
        });
      }
    } catch {
      setFeedback({ type: 'error', text: 'Erro ao verificar o status do e-mail.' });
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100 flex items-center justify-center p-6">
      <div className="max-w-lg w-full bg-[#111827] border border-slate-800 rounded-xl p-8 space-y-6">
        <div className="space-y-2">
          <p className="text-xs font-medium text-blue-400">Verificação de Segurança</p>
          <h1 className="font-display text-2xl font-semibold text-slate-100">
            Confirme seu endereço de e-mail
          </h1>
          <p className="text-sm text-slate-400 leading-relaxed">
            Para proteger seus dados financeiros no NEXO FINANCE AI, enviamos um link de confirmação
            para <span className="text-slate-200 font-medium">{user.email}</span>.
          </p>
        </div>

        {feedback && (
          <div
            className={`p-3.5 rounded-lg border text-sm ${
              feedback.type === 'success'
                ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300'
                : 'bg-red-950/40 border-red-800/60 text-red-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            onClick={handleCheckVerified}
            disabled={checking}
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm font-medium text-white transition-colors whitespace-nowrap"
          >
            <CheckCircle2 className="w-4 h-4" />
            {checking ? 'Verificando...' : 'Já confirmei meu e-mail'}
          </button>
          <button
            type="button"
            onClick={handleResend}
            disabled={sending}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-700 hover:bg-slate-800 disabled:opacity-50 text-sm font-medium text-slate-200 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-4 h-4 ${sending ? 'animate-spin' : ''}`} />
            {sending ? 'Enviando...' : 'Reenviar link'}
          </button>
        </div>

        <div className="pt-4 border-t border-slate-800 flex justify-between items-center">
          <span className="text-xs text-slate-500">Conectado como {user.email}</span>
          <button
            type="button"
            onClick={() => signOut(auth)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sair da conta
          </button>
        </div>
      </div>
    </div>
  );
}

export function AuthScreen() {
  const [mode, setMode] = useState<AuthMode>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const resetMessages = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleGoogleSignIn = async () => {
    resetMessages();
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      setErrorMsg(translateFirebaseAuthError(code));
    } finally {
      setLoading(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setErrorMsg('Informe seu endereço de e-mail.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'login') {
        if (!password) {
          setErrorMsg('Informe sua senha.');
          setLoading(false);
          return;
        }
        await signInWithEmailAndPassword(auth, trimmedEmail, password);
      } else if (mode === 'register') {
        const trimmedName = displayName.trim();
        if (!trimmedName) {
          setErrorMsg('Informe seu nome completo.');
          setLoading(false);
          return;
        }
        if (password.length < 6) {
          setErrorMsg('A senha deve ter no mínimo 6 caracteres.');
          setLoading(false);
          return;
        }
        if (password !== confirmPassword) {
          setErrorMsg('As senhas digitadas não conferem.');
          setLoading(false);
          return;
        }
        const credential = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
        await updateProfile(credential.user, { displayName: trimmedName });
        await sendEmailVerification(credential.user);
      } else {
        await sendPasswordResetEmail(auth, trimmedEmail);
        setSuccessMsg(
          'Enviamos um e-mail com as instruções para redefinir sua senha. Confira sua caixa de entrada.'
        );
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      setErrorMsg(translateFirebaseAuthError(code));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100 flex items-center justify-center p-4 sm:p-8">
      <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left Brand & Value Column */}
        <div className="lg:col-span-6 flex flex-col justify-between bg-[#111827] border border-slate-800/90 rounded-2xl p-8 sm:p-10">
          <div className="space-y-8">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center text-white font-display font-bold text-base">
                  N
                </div>
                <span className="font-display text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap">
                  NEXO FINANCE AI
                </span>
              </div>
              <PWAInstallButton variant="header" />
            </div>

            <div className="space-y-4">
              <h1 className="font-display text-3xl sm:text-4xl font-semibold text-slate-50 leading-tight">
                Gestão financeira pessoal com clareza e inteligência.
              </h1>
              <p className="text-slate-400 text-base leading-relaxed">
                Acompanhe seu saldo em tempo real, organize receitas e despesas por categoria,
                exporte relatórios e receba análises personalizadas sobre suas finanças.
              </p>
            </div>

            <div className="space-y-5 pt-4 border-t border-slate-800/80">
              <div className="flex items-start gap-3.5">
                <ShieldCheck className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-200">
                    Contas isoladas e protegidas
                  </h2>
                  <p className="text-sm text-slate-400 mt-0.5">
                    Cada usuário acessa exclusivamente seus próprios registros com validação no
                    servidor e regras estritas no Firestore.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3.5">
                <TrendingUp className="w-5 h-5 text-indigo-400 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-200">
                    Precisão em Real Brasileiro
                  </h2>
                  <p className="text-sm text-slate-400 mt-0.5">
                    Cálculos em centavos inteiros, gráficos interativos por mês e exportação direta
                    para PDF e Excel.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <p className="text-xs text-slate-500 pt-8">
            Moeda BRL (R$) · Horário de Brasília (America/Sao_Paulo)
          </p>
        </div>

        {/* Right Auth Panel */}
        <div className="lg:col-span-6 bg-[#111827] border border-slate-800/90 rounded-2xl p-8 sm:p-10 flex flex-col justify-center">
          <div className="space-y-6">
            {/* Segmented Mode Tabs */}
            <div className="grid grid-cols-3 gap-1 p-1 bg-[#0B1120] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  resetMessages();
                }}
                className={`py-2 px-3 rounded-md text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                  mode === 'login'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Entrar
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  resetMessages();
                }}
                className={`py-2 px-3 rounded-md text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                  mode === 'register'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Criar conta
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('reset');
                  resetMessages();
                }}
                className={`py-2 px-3 rounded-md text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                  mode === 'reset'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Recuperar
              </button>
            </div>

            <div>
              <h2 className="font-display text-xl font-semibold text-slate-100">
                {mode === 'login' && 'Acesse sua conta'}
                {mode === 'register' && 'Crie sua conta gratuita'}
                {mode === 'reset' && 'Recuperar senha'}
              </h2>
              <p className="text-sm text-slate-400 mt-1">
                {mode === 'login' && 'Entre com Google ou com seu e-mail cadastrado.'}
                {mode === 'register' && 'Preencha seus dados para iniciar seu controle financeiro.'}
                {mode === 'reset' && 'Enviaremos um link de redefinição para seu e-mail.'}
              </p>
            </div>

            {mode !== 'reset' && (
              <>
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-3 px-4 py-2.5 rounded-lg bg-slate-100 hover:bg-white text-slate-900 font-medium text-sm transition-colors disabled:opacity-60"
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                  Continuar com Google
                </button>

                <div className="relative flex items-center">
                  <div className="flex-grow border-t border-slate-800" />
                  <span className="px-3 text-xs text-slate-500">ou use e-mail e senha</span>
                  <div className="flex-grow border-t border-slate-800" />
                </div>
              </>
            )}

            {errorMsg && (
              <div className="p-3.5 rounded-lg bg-red-950/40 border border-red-800/60 text-sm text-red-300">
                {errorMsg}
              </div>
            )}

            {successMsg && (
              <div className="p-3.5 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-sm text-emerald-300">
                {successMsg}
              </div>
            )}

            <form onSubmit={handleEmailSubmit} className="space-y-4">
              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Nome completo
                  </label>
                  <div className="relative">
                    <UserIcon className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Ex.: Mariana Silva"
                      maxLength={100}
                      className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 placeholder:text-slate-600"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">E-mail</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="seuemail@exemplo.com"
                    maxLength={254}
                    className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 placeholder:text-slate-600"
                  />
                </div>
              </div>

              {mode !== 'reset' && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Senha</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Mínimo de 6 caracteres"
                      className="w-full pl-9 pr-10 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 placeholder:text-slate-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                      aria-label="Mostrar ou ocultar senha"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Confirmar senha
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Repita sua senha"
                      className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-[#0B1120] border border-slate-800 focus:border-blue-500 focus:outline-none text-sm text-slate-100 placeholder:text-slate-600"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-sm font-medium text-white transition-colors"
              >
                {loading ? (
                  'Processando...'
                ) : (
                  <>
                    {mode === 'login' && 'Entrar na plataforma'}
                    {mode === 'register' && 'Criar conta'}
                    {mode === 'reset' && 'Enviar link de recuperação'}
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
