import React, { useState } from 'react';
import { ShieldCheck, Download, X } from 'lucide-react';

interface BackupReminderBannerProps {
  uid: string;
  onDownloadBackup: () => void;
}

const DAYS_THRESHOLD = 30;
const DAY_MS = 86_400_000;

export function getLastBackupStorageKey(uid: string): string {
  return `nexo_last_backup_${uid}`;
}

export function getBackupDismissStorageKey(uid: string): string {
  return `nexo_backup_banner_dismiss_${uid}`;
}

export function recordBackupDownloaded(uid: string): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(getLastBackupStorageKey(uid), String(Date.now()));
    window.localStorage.removeItem(getBackupDismissStorageKey(uid));
  } catch {
    // ignore storage errors
  }
}

export const BackupReminderBanner: React.FC<BackupReminderBannerProps> = ({
  uid,
  onDownloadBackup,
}) => {
  const [hidden, setHidden] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !uid) return true;
    try {
      const dismissedUntil = Number(
        window.localStorage.getItem(getBackupDismissStorageKey(uid)) || 0
      );
      if (dismissedUntil > Date.now()) return true;

      const lastBackup = Number(window.localStorage.getItem(getLastBackupStorageKey(uid)) || 0);
      if (lastBackup === 0) return false;
      return Date.now() - lastBackup < DAYS_THRESHOLD * DAY_MS;
    } catch {
      return true;
    }
  });

  if (hidden) return null;

  const daysSince = (() => {
    try {
      const lastBackup = Number(window.localStorage.getItem(getLastBackupStorageKey(uid)) || 0);
      if (lastBackup === 0) return null;
      return Math.floor((Date.now() - lastBackup) / DAY_MS);
    } catch {
      return null;
    }
  })();

  const handleDismiss = () => {
    try {
      window.localStorage.setItem(
        getBackupDismissStorageKey(uid),
        String(Date.now() + 7 * DAY_MS)
      );
    } catch {
      // ignore storage errors
    }
    setHidden(true);
  };

  const handleDownload = () => {
    onDownloadBackup();
    recordBackupDownloaded(uid);
    setHidden(true);
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-500/25 bg-blue-500/10 px-4 py-3 text-xs no-print">
      <div className="flex items-center gap-2.5 text-slate-200 min-w-0">
        <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0" />
        <span>
          {daysSince === null
            ? 'Recomendação mensal: baixe uma cópia de segurança (JSON) dos seus dados financeiros.'
            : `Último backup há ${daysSince} dias. Salve uma cópia atualizada (JSON) por segurança.`}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleDownload}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          Fazer backup
        </button>
        <button
          type="button"
          onClick={handleDismiss}
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          aria-label="Lembrar depois"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
