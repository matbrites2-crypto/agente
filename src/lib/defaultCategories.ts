import { TransactionType } from '../types/finance';

export interface DefaultCategorySeed {
  id: string;
  name: string;
  type: TransactionType;
  color: string;
}

export const DEFAULT_CATEGORIES: DefaultCategorySeed[] = [
  // Receitas
  { id: 'cat-inc-salario', name: 'Salário', type: 'income', color: '#16A34A' },
  { id: 'cat-inc-freelance', name: 'Freelance', type: 'income', color: '#22C55E' },
  { id: 'cat-inc-investimentos', name: 'Investimentos', type: 'income', color: '#10B981' },
  { id: 'cat-inc-vendas', name: 'Vendas', type: 'income', color: '#06B6D4' },
  { id: 'cat-inc-outros', name: 'Outros recebimentos', type: 'income', color: '#3B82F6' },

  // Despesas
  { id: 'cat-exp-alimentacao', name: 'Alimentação', type: 'expense', color: '#F59E0B' },
  { id: 'cat-exp-moradia', name: 'Moradia', type: 'expense', color: '#6366F1' },
  { id: 'cat-exp-transporte', name: 'Transporte', type: 'expense', color: '#3B82F6' },
  { id: 'cat-exp-saude', name: 'Saúde', type: 'expense', color: '#EC4899' },
  { id: 'cat-exp-educacao', name: 'Educação', type: 'expense', color: '#8B5CF6' },
  { id: 'cat-exp-lazer', name: 'Lazer', type: 'expense', color: '#14B8A6' },
  { id: 'cat-exp-compras', name: 'Compras', type: 'expense', color: '#F97316' },
  { id: 'cat-exp-assinaturas', name: 'Assinaturas', type: 'expense', color: '#A855F7' },
  { id: 'cat-exp-contas', name: 'Contas', type: 'expense', color: '#EF4444' },
  { id: 'cat-exp-seguro', name: 'Seguro', type: 'expense', color: '#0EA5E9' },
  { id: 'cat-exp-outros', name: 'Outros gastos', type: 'expense', color: '#64748B' },
];

export const CATEGORY_COLOR_PRESETS = [
  '#3B82F6',
  '#0EA5E9',
  '#6366F1',
  '#8B5CF6',
  '#16A34A',
  '#10B981',
  '#06B6D4',
  '#F59E0B',
  '#F97316',
  '#EF4444',
  '#EC4899',
  '#14B8A6',
  '#64748B',
];
