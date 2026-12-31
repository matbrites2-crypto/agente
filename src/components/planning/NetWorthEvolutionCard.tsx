import React, { useMemo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { TrendingUp, TrendingDown } from 'lucide-react';
import { NetWorthSnapshot } from '../../types/finance';
import { formatCurrencyBRL, getMonthLabel } from '../../lib/formatters';

interface NetWorthEvolutionCardProps {
  snapshots: NetWorthSnapshot[];
  currentWalletsBRLCents: number;
  currentInvestmentsCents: number;
  currentDebtsCents: number;
  currentMonthKey: string;
}

export const NetWorthEvolutionCard: React.FC<NetWorthEvolutionCardProps> = ({
  snapshots,
  currentWalletsBRLCents,
  currentInvestmentsCents,
  currentDebtsCents,
  currentMonthKey,
}) => {
  const currentNetWorthCents =
    currentWalletsBRLCents + currentInvestmentsCents - currentDebtsCents;

  const chartData = useMemo(() => {
    const byMonth = new Map<string, NetWorthSnapshot>();
    for (const s of snapshots) {
      byMonth.set(s.monthKey, s);
    }
    byMonth.set(currentMonthKey, {
      uid: '',
      monthKey: currentMonthKey,
      walletsCents: currentWalletsBRLCents,
      investmentsCents: currentInvestmentsCents,
      debtsCents: currentDebtsCents,
      netWorthCents: currentNetWorthCents,
    });

    return Array.from(byMonth.values())
      .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
      .slice(-12)
      .map((s) => {
        const [y, m] = s.monthKey.split('-').map(Number);
        return {
          monthKey: s.monthKey,
          label: getMonthLabel(y, m),
          patrimonio: s.netWorthCents / 100,
          carteiras: s.walletsCents / 100,
          investimentos: s.investmentsCents / 100,
          dividas: s.debtsCents / 100,
        };
      });
  }, [
    snapshots,
    currentMonthKey,
    currentWalletsBRLCents,
    currentInvestmentsCents,
    currentDebtsCents,
    currentNetWorthCents,
  ]);

  const variationCents =
    chartData.length >= 2
      ? Math.round(
          (chartData[chartData.length - 1].patrimonio -
            chartData[chartData.length - 2].patrimonio) *
            100
        )
      : 0;

  return (
    <div className="bg-[#111827] border border-slate-800/90 rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white">
            Evolução do Patrimônio Líquido
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Bancos (convertidos para BRL) + Investimentos − Dívidas, salvo mensalmente.
          </p>
        </div>
        <div className="text-right">
          <p className="text-lg font-semibold font-mono-tabular text-white">
            {formatCurrencyBRL(currentNetWorthCents)}
          </p>
          {chartData.length >= 2 && (
            <p
              className={`inline-flex items-center gap-1 text-xs font-mono-tabular ${
                variationCents >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {variationCents >= 0 ? (
                <TrendingUp className="w-3.5 h-3.5" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5" />
              )}
              {variationCents >= 0 ? '+' : ''}
              {formatCurrencyBRL(variationCents)} vs. mês anterior
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 px-3.5 py-2.5">
          <span className="text-slate-400">Bancos (BRL)</span>
          <p className="mt-1 font-mono-tabular font-semibold text-slate-100">
            {formatCurrencyBRL(currentWalletsBRLCents)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 px-3.5 py-2.5">
          <span className="text-slate-400">Investimentos</span>
          <p className="mt-1 font-mono-tabular font-semibold text-blue-400">
            {formatCurrencyBRL(currentInvestmentsCents)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 px-3.5 py-2.5">
          <span className="text-slate-400">Dívidas</span>
          <p className="mt-1 font-mono-tabular font-semibold text-rose-400">
            {formatCurrencyBRL(currentDebtsCents)}
          </p>
        </div>
      </div>

      {chartData.length >= 2 ? (
        <div className="h-52 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="netWorthGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#3B82F6" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: '#94A3B8', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: '#94A3B8', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                width={66}
                tickFormatter={(v) =>
                  `R$ ${Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`
                }
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0F172A',
                  border: '1px solid #334155',
                  borderRadius: '10px',
                  fontSize: '12px',
                  color: '#F8FAFC',
                }}
                formatter={(value: unknown, name: unknown) => {
                  const labelMap: Record<string, string> = {
                    patrimonio: 'Patrimônio Líquido',
                    carteiras: 'Bancos',
                    investimentos: 'Investimentos',
                    dividas: 'Dívidas',
                  };
                  const key = String(name ?? '');
                  return [
                    formatCurrencyBRL(Math.round(Number(value || 0) * 100)),
                    labelMap[key] || key,
                  ];
                }}
              />
              <Area
                type="monotone"
                dataKey="patrimonio"
                stroke="#3B82F6"
                strokeWidth={2.2}
                fill="url(#netWorthGrad)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-700/80 px-4 py-6 text-center text-xs text-slate-400">
          O histórico gráfico será exibido automaticamente a partir do segundo mês registrado. Seu snapshot atual já está salvo.
        </div>
      )}
    </div>
  );
};
