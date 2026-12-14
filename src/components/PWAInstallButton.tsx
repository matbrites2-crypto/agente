import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'sidebar' | 'card';
}

export function PWAInstallButton({ variant = 'header' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, isAndroid, isInIframe, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) {
        setShowGuide(true);
      }
      return;
    }
    setShowGuide(true);
  };

  const buttonLabel = isInstallable
    ? 'Instalar app'
    : isAndroid
    ? 'Instalar no Android'
    : isIOS
    ? 'Instalar no iPhone'
    : 'Instalar app';

  const trigger =
    variant === 'sidebar' ? (
      <button
        type="button"
        onClick={handleClick}
        className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/30 text-xs font-medium text-blue-300 transition-colors whitespace-nowrap"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>{buttonLabel}</span>
      </button>
    ) : variant === 'card' ? (
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors whitespace-nowrap"
      >
        <Smartphone className="w-3.5 h-3.5 shrink-0" />
        <span>{buttonLabel}</span>
      </button>
    ) : (
      <button
        type="button"
        onClick={handleClick}
        title="Instalar aplicativo no celular ou computador"
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5 text-blue-400 shrink-0" />
        <span className="hidden sm:inline">{buttonLabel}</span>
        <span className="sm:hidden">Instalar</span>
      </button>
    );

  return (
    <>
      {trigger}

      {showGuide && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-w-md w-full bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0">
                  <Smartphone className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-100">
                    Instalar NEXO FINANCE AI
                  </h3>
                  <p className="text-xs text-slate-400">
                    Use como aplicativo na tela inicial do seu aparelho
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
                aria-label="Fechar instruções de instalação"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isInIframe && (
              <div className="p-3 rounded-lg bg-amber-950/30 border border-amber-700/40 text-xs text-amber-200 leading-relaxed">
                Você está vendo o aplicativo dentro de uma pré-visualização incorporada. Para que o
                Android libere o botão automático de instalação, abra a URL do aplicativo
                diretamente no <strong>Google Chrome</strong> do celular.
              </div>
            )}

            {isIOS ? (
              <ol className="space-y-2.5 text-xs text-slate-300 leading-relaxed list-decimal list-inside bg-[#0B1120] border border-slate-800 rounded-lg p-4">
                <li>
                  Abra este endereço no navegador <strong>Safari</strong>.
                </li>
                <li>
                  Toque no botão <strong>Compartilhar</strong> na barra inferior ou superior.
                </li>
                <li>
                  Role a lista e toque em <strong>Adicionar à Tela de Início</strong>.
                </li>
              </ol>
            ) : (
              <ol className="space-y-2.5 text-xs text-slate-300 leading-relaxed list-decimal list-inside bg-[#0B1120] border border-slate-800 rounded-lg p-4">
                <li>
                  Acesse o aplicativo pelo navegador <strong>Google Chrome</strong> no Android.
                </li>
                <li>
                  Toque no menu <strong>⋮</strong> (três pontinhos) no canto superior direito do
                  Chrome.
                </li>
                <li>
                  Selecione <strong>Instalar aplicativo</strong> ou{' '}
                  <strong>Adicionar à tela inicial</strong> e confirme em <strong>Instalar</strong>.
                </li>
              </ol>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              {isInstallable && (
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await install();
                    if (ok) setShowGuide(false);
                  }}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors"
                >
                  Instalar agora
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="px-4 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 transition-colors"
              >
                Entendi
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
