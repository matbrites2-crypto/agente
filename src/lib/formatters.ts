const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

export const MONTH_NAMES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

export const SHORT_MONTH_NAMES_PT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
];

export function formatCurrencyBRL(cents: number): string {
  if (!Number.isFinite(cents)) return 'R$ 0,00';
  return brlFormatter.format(cents / 100);
}

export function parseBRLInputToCents(raw: string): number | null {
  const cleaned = raw.trim().replace(/[R$\s]/g, '');
  if (!cleaned) return null;

  let normalized = cleaned;
  // Support Brazilian "1.250,50" or simple "1250.50"
  if (cleaned.includes(',')) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else {
    const dots = (cleaned.match(/\./g) || []).length;
    if (dots > 1) {
      normalized = cleaned.replace(/\./g, '');
    }
  }

  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    return null;
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }

  const cents = Math.round(parsed * 100);
  if (cents <= 0 || cents > 100_000_000_000) {
    return null;
  }
  return cents;
}

export function formatCentsForInput(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

export function formatDateBR(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return isoDate || '-';
  }
  const [year, month, day] = isoDate.split('-');
  return `${day}/${month}/${year}`;
}

export function getTodaySaoPauloISO(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function getCurrentMonthYearSaoPaulo(): { month: number; year: number } {
  const today = getTodaySaoPauloISO();
  const [yearStr, monthStr] = today.split('-');
  return {
    year: Number(yearStr),
    month: Number(monthStr),
  };
}

export function getMonthLabel(year: number, month: number): string {
  const short = SHORT_MONTH_NAMES_PT[month - 1] ?? String(month);
  return `${short}/${String(year).slice(-2)}`;
}

export function getFullMonthLabel(year: number, month: number): string {
  const name = MONTH_NAMES_PT[month - 1] ?? String(month);
  return `${name} de ${year}`;
}
