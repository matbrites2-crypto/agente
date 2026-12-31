import { RecurringTransaction } from '../types/finance';

const SUBSCRIPTION_KEYWORDS = [
  'netflix',
  'spotify',
  'prime',
  'amazon',
  'disney',
  'hbo',
  'max',
  'globoplay',
  'youtube',
  'apple',
  'icloud',
  'google one',
  'dropbox',
  'chatgpt',
  'openai',
  'adobe',
  'canva',
  'notion',
  'microsoft',
  'office',
  'xbox',
  'playstation',
  'ps plus',
  'game pass',
  'academia',
  'smart fit',
  'bluefit',
  'gympass',
  'wellhub',
  'totalpass',
  'assinatura',
  'clube',
  'streaming',
  'crunchyroll',
  'deezer',
  'tidal',
  'paramount',
  'mubi',
  'duolingo',
  'kindle',
  'uber one',
  'ifood club',
  'meli+',
];

export interface SubscriptionSummary {
  items: Array<RecurringTransaction & { monthlyEquivalentCents: number; annualCostCents: number }>;
  totalMonthlyCents: number;
  totalAnnualCents: number;
  activeCount: number;
}

export function isLikelySubscription(r: RecurringTransaction): boolean {
  if (r.type !== 'expense') return false;
  const hay = `${r.description} ${r.categoryName} ${r.notes || ''}`.toLowerCase();
  if (hay.includes('assinatura') || hay.includes('streaming')) return true;
  if (r.categoryName.toLowerCase().includes('assinat')) return true;
  return SUBSCRIPTION_KEYWORDS.some((kw) => hay.includes(kw));
}

export function getMonthlyEquivalentCents(r: RecurringTransaction): number {
  const freq = r.frequency || 'monthly';
  if (freq === 'weekly') return Math.round((r.amountCents * 52) / 12);
  if (freq === 'biweekly') return Math.round((r.amountCents * 26) / 12);
  if (freq === 'yearly') return Math.round(r.amountCents / 12);
  return r.amountCents;
}

export function isRecurringEnded(r: RecurringTransaction, todayISO: string): boolean {
  return Boolean(r.endDate && /^\d{4}-\d{2}-\d{2}$/.test(r.endDate) && r.endDate < todayISO);
}

export function computeSubscriptionSummary(
  recurrings: RecurringTransaction[],
  includeAllActive = false
): SubscriptionSummary {
  const filtered = recurrings.filter((r) =>
    includeAllActive ? r.type === 'expense' : isLikelySubscription(r)
  );
  const items = filtered
    .map((r) => {
      const monthlyEquivalentCents = getMonthlyEquivalentCents(r);
      return {
        ...r,
        monthlyEquivalentCents,
        annualCostCents: monthlyEquivalentCents * 12,
      };
    })
    .sort((a, b) => Number(b.active) - Number(a.active) || b.monthlyEquivalentCents - a.monthlyEquivalentCents);

  const activeItems = items.filter((i) => i.active);
  const totalMonthlyCents = activeItems.reduce((s, i) => s + i.monthlyEquivalentCents, 0);

  return {
    items,
    totalMonthlyCents,
    totalAnnualCents: totalMonthlyCents * 12,
    activeCount: activeItems.length,
  };
}
