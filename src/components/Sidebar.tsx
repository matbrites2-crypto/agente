import React from 'react';
import {
  ArrowLeftRight,
  Bot,
  CalendarRange,
  FileBarChart2,
  LayoutDashboard,
  LogOut,
  Receipt,
  Tags,
  UserCircle2,
  Users,
} from 'lucide-react';
import { AppTab } from '../types/finance';
import { PWAInstallButton } from './PWAInstallButton';

interface SidebarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  userName: string;
  userEmail: string;
  onSignOut: () => void;
}

const NAV_ITEMS: Array<{ id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'transactions', label: 'Movimentações', icon: ArrowLeftRight },
  { id: 'cards', label: 'Faturas', icon: Receipt },
  { id: 'categories', label: 'Categorias', icon: Tags },
  { id: 'planning', label: 'Planejamento', icon: CalendarRange },
  { id: 'reports', label: 'Relatórios', icon: FileBarChart2 },
  { id: 'assistant', label: 'Assistente IA', icon: Bot },
  { id: 'family', label: 'Família', icon: Users },
  { id: 'profile', label: 'Perfil', icon: UserCircle2 },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  userName,
  userEmail,
  onSignOut,
}: SidebarProps) {
  const initials = userName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[256px] lg:shrink-0 bg-[#111827] border-r border-slate-800/80 min-h-screen sticky top-0 h-screen">
        <div className="px-6 h-16 flex items-center gap-3 border-b border-slate-800/80">
          <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center text-white font-display font-bold text-sm shrink-0">
            N
          </div>
          <span className="font-display text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
            NEXO FINANCE AI
          </span>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto" aria-label="Navegação principal">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-blue-600/15 text-blue-400 border border-blue-500/30'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800/80 space-y-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-indigo-600/25 border border-indigo-500/30 flex items-center justify-center text-xs font-semibold text-indigo-300 shrink-0">
              {initials || 'NF'}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-slate-200 truncate">{userName}</p>
              <p className="text-xs text-slate-500 truncate">{userEmail}</p>
            </div>
          </div>
          <PWAInstallButton variant="sidebar" />
          <button
            type="button"
            onClick={onSignOut}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-800 hover:bg-slate-800/70 text-xs font-medium text-slate-300 transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sair da conta
          </button>
        </div>
      </aside>

      {/* Mobile Bottom Navigation */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#111827]/95 backdrop-blur-md border-t border-slate-800 flex items-center overflow-x-auto h-14 px-1"
        aria-label="Navegação móvel"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          const shortLabel =
            item.label === 'Movimentações'
              ? 'Extrato'
              : item.label === 'Assistente IA'
              ? 'IA'
              : item.label === 'Dashboard'
              ? 'Início'
              : item.label === 'Planejamento'
              ? 'Plano'
              : item.label === 'Categorias'
              ? 'Categ.'
              : item.label === 'Relatórios'
              ? 'Relat.'
              : item.label;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors px-1.5 flex-1 min-w-[54px] shrink-0 ${
                isActive ? 'text-blue-400' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate max-w-[52px]">{shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
