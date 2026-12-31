export interface ParsedBankLine {
  fitId?: string;
  date: string; // YYYY-MM-DD
  description: string;
  amountCents: number; // Always positive integer
  type: 'income' | 'expense';
  fingerprint: string;
}

export interface BankStatementParseResult {
  format: 'ofx' | 'csv';
  lines: ParsedBankLine[];
  skippedCount: number;
  bankId?: string;
  accountId?: string;
}

function normalizeDescForFingerprint(desc: string): string {
  return desc
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 64);
}

export function buildBankFingerprint(
  date: string,
  amountCents: number,
  type: 'income' | 'expense',
  description: string
): string {
  const signed = type === 'expense' ? -Math.abs(amountCents) : Math.abs(amountCents);
  return `${date}|${signed}|${normalizeDescForFingerprint(description)}`;
}

export function normalizeStatementDate(raw: string): string | null {
  const trimmed = raw.trim().replace(/^["']|["']$/g, '');
  if (!trimmed) return null;

  // OFX format: YYYYMMDD or YYYYMMDDHHMMSS[.XXX][OFFSET]
  const ofxMatch = trimmed.match(/^(\d{4})(\d{2})(\d{2})(?:\d{4,6})?/);
  if (ofxMatch) {
    const [, y, m, d] = ofxMatch;
    if (isValidYmd(Number(y), Number(m), Number(d))) {
      return `${y}-${m}-${d}`;
    }
  }

  // ISO YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const mm = m.padStart(2, '0');
    const dd = d.padStart(2, '0');
    if (isValidYmd(Number(y), Number(mm), Number(dd))) {
      return `${y}-${mm}-${dd}`;
    }
  }

  // BR DD/MM/YYYY or DD-MM-YYYY
  const brMatch = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (brMatch) {
    const [, d, m, yRaw] = brMatch;
    const y = yRaw.length === 2 ? `20${yRaw}` : yRaw;
    const mm = m.padStart(2, '0');
    const dd = d.padStart(2, '0');
    if (isValidYmd(Number(y), Number(mm), Number(dd))) {
      return `${y}-${mm}-${dd}`;
    }
  }

  return null;
}

function isValidYmd(y: number, m: number, d: number): boolean {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Parses BR (`-1.234,56`, `150,00`, `R$ 1.000,20`) or US (`-1,234.56`, `150.00`)
 * monetary strings into signed integer cents.
 */
export function parseStatementAmountToCents(raw: string): number | null {
  let s = raw.trim().replace(/^["']|["']$/g, '');
  if (!s) return null;

  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/R\$/gi, '').replace(/\s+/g, '').replace(/\u00a0/g, '');
  if (s.endsWith('D') || s.endsWith('-')) {
    negative = true;
    s = s.slice(0, -1);
  } else if (s.endsWith('C') || s.endsWith('+')) {
    s = s.slice(0, -1);
  }
  if (s.startsWith('-')) {
    negative = true;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }

  // Strip stray currency symbols/letters
  s = s.replace(/[^0-9.,]/g, '');
  if (!s) return null;

  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');

  let normalized = s;
  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) {
      // BR format: 1.234,56
      normalized = s.replace(/\./g, '').replace(',', '.');
    } else {
      // US format: 1,234.56
      normalized = s.replace(/,/g, '');
    }
  } else if (lastComma > -1) {
    // Only comma present: treat as decimal separator if 1-2 trailing digits
    const decimals = s.length - lastComma - 1;
    if (decimals <= 2) {
      normalized = s.replace(',', '.');
    } else {
      normalized = s.replace(/,/g, '');
    }
  } else if (lastDot > -1) {
    // Only dot present: if multiple dots, all are thousands separators
    const dots = (s.match(/\./g) || []).length;
    if (dots > 1) {
      normalized = s.replace(/\./g, '');
    }
  }

  const num = Number(normalized);
  if (!Number.isFinite(num)) return null;
  const cents = Math.round(num * 100);
  if (cents === 0) return 0;
  return negative ? -Math.abs(cents) : cents;
}

function extractOfxTag(block: string, tag: string): string | undefined {
  // Matches both <TAG>value</TAG> and SGML unclosed <TAG>value\n
  const closedRe = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i');
  const closed = block.match(closedRe);
  if (closed && closed[1] !== undefined) {
    return closed[1].replace(/\s+/g, ' ').trim();
  }
  const openRe = new RegExp(`<${tag}>([^<\\r\\n]+)`, 'i');
  const open = block.match(openRe);
  return open && open[1] ? open[1].replace(/\s+/g, ' ').trim() : undefined;
}

export function parseOfxStatement(rawText: string): BankStatementParseResult {
  const bankId = extractOfxTag(rawText, 'BANKID');
  const accountId = extractOfxTag(rawText, 'ACCTID');

  const blocks = rawText.split(/<STMTTRN>/i).slice(1);
  const lines: ParsedBankLine[] = [];
  let skippedCount = 0;

  for (const rawBlock of blocks) {
    const endIdx = rawBlock.search(/<\/STMTTRN>/i);
    const block = endIdx >= 0 ? rawBlock.slice(0, endIdx) : rawBlock;

    const dtPosted = extractOfxTag(block, 'DTPOSTED');
    const trnAmt = extractOfxTag(block, 'TRNAMT');
    const fitId = extractOfxTag(block, 'FITID');
    const memo = extractOfxTag(block, 'MEMO');
    const name = extractOfxTag(block, 'NAME');

    const date = dtPosted ? normalizeStatementDate(dtPosted) : null;
    const signedCents = trnAmt ? parseStatementAmountToCents(trnAmt) : null;

    const description = (memo || name || 'Lançamento bancário')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);

    if (!date || signedCents === null || signedCents === 0) {
      skippedCount += 1;
      continue;
    }

    const type: 'income' | 'expense' = signedCents < 0 ? 'expense' : 'income';
    const amountCents = Math.abs(signedCents);
    lines.push({
      fitId: fitId || undefined,
      date,
      description,
      amountCents,
      type,
      fingerprint: buildBankFingerprint(date, amountCents, type, description),
    });
  }

  return { format: 'ofx', lines, skippedCount, bankId, accountId };
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function detectDelimiter(sampleLines: string[]): string {
  const candidates = [';', ',', '\t'];
  let best = ';';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sampleLines.map((l) => splitDelimitedLine(l, delim).length);
    const maxCols = Math.max(...counts, 0);
    if (maxCols < 2) continue;
    const consistent = counts.filter((c) => c === maxCols).length;
    const score = maxCols * 10 + consistent;
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }
  return best;
}

function normalizeHeader(h: string): string {
  return h
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .trim();
}

export function parseCsvStatement(rawText: string): BankStatementParseResult {
  const cleaned = rawText.replace(/^\uFEFF/, '');
  const rawLines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length === 0) {
    return { format: 'csv', lines: [], skippedCount: 0 };
  }

  const delimiter = detectDelimiter(rawLines.slice(0, 8));
  const rows = rawLines.map((l) => splitDelimitedLine(l, delimiter));

  // Locate header row among first 5 rows
  let headerIdx = -1;
  let dateCol = -1;
  let descCol = -1;
  let amountCol = -1;
  let debitCol = -1;
  let creditCol = -1;
  let typeCol = -1;

  for (let i = 0; i < Math.min(rows.length, 6); i += 1) {
    const headers = rows[i].map(normalizeHeader);
    const foundDate = headers.findIndex((h) => /\b(data|date|dt)\b/.test(h));
    const foundDesc = headers.findIndex((h) =>
      /(descricao|historico|lancamento|estabelecimento|description|memo|title|titulo|nome|detalhe)/.test(
        h
      )
    );
    const foundAmt = headers.findIndex((h) =>
      /(valor|amount|value|quantia|total)/.test(h)
    );
    const foundDebit = headers.findIndex((h) => /(debito|debit|saida)/.test(h));
    const foundCredit = headers.findIndex((h) => /(credito|credit|entrada)/.test(h));
    const foundType = headers.findIndex((h) => /^(tipo|type|d\/c|natureza)$/.test(h));

    if (foundDate >= 0 && (foundAmt >= 0 || foundDebit >= 0 || foundCredit >= 0)) {
      headerIdx = i;
      dateCol = foundDate;
      descCol = foundDesc;
      amountCol = foundAmt;
      debitCol = foundDebit;
      creditCol = foundCredit;
      typeCol = foundType;
      break;
    }
  }

  const startRow = headerIdx >= 0 ? headerIdx + 1 : 0;
  if (headerIdx === -1) {
    dateCol = 0;
    descCol = 1;
    amountCol = 2;
  }

  const lines: ParsedBankLine[] = [];
  let skippedCount = 0;

  for (let i = startRow; i < rows.length; i += 1) {
    const cols = rows[i];
    if (cols.length < 2) {
      skippedCount += 1;
      continue;
    }

    const rawDate = cols[dateCol] ?? '';
    const date = normalizeStatementDate(rawDate);
    if (!date) {
      skippedCount += 1;
      continue;
    }

    let signedCents: number | null = null;
    if (amountCol >= 0 && cols[amountCol] !== undefined && cols[amountCol] !== '') {
      signedCents = parseStatementAmountToCents(cols[amountCol]);
      if (signedCents !== null && typeCol >= 0 && cols[typeCol]) {
        const t = normalizeHeader(cols[typeCol]);
        if (/^(d|debito|despesa|saida|debit|expense)$/.test(t)) {
          signedCents = -Math.abs(signedCents);
        } else if (/^(c|credito|receita|entrada|credit|income)$/.test(t)) {
          signedCents = Math.abs(signedCents);
        }
      }
    } else if (debitCol >= 0 || creditCol >= 0) {
      const deb = debitCol >= 0 ? parseStatementAmountToCents(cols[debitCol] ?? '') : null;
      const cred = creditCol >= 0 ? parseStatementAmountToCents(cols[creditCol] ?? '') : null;
      if (deb !== null && deb !== 0) {
        signedCents = -Math.abs(deb);
      } else if (cred !== null && cred !== 0) {
        signedCents = Math.abs(cred);
      }
    }

    if (signedCents === null || signedCents === 0) {
      skippedCount += 1;
      continue;
    }

    const fallbackDesc =
      cols.find((c, idx) => idx !== dateCol && idx !== amountCol && idx !== debitCol && idx !== creditCol && c.length > 1) ||
      'Lançamento CSV';
    const description = ((descCol >= 0 ? cols[descCol] : '') || fallbackDesc)
      .replace(/^["']|["']$/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);

    const type: 'income' | 'expense' = signedCents < 0 ? 'expense' : 'income';
    const amountCents = Math.abs(signedCents);
    lines.push({
      date,
      description,
      amountCents,
      type,
      fingerprint: buildBankFingerprint(date, amountCents, type, description),
    });
  }

  return { format: 'csv', lines, skippedCount };
}

export function parseBankStatement(
  rawText: string,
  fileName?: string
): BankStatementParseResult {
  const lowerName = (fileName || '').toLowerCase();
  const looksLikeOfx =
    lowerName.endsWith('.ofx') ||
    lowerName.endsWith('.qfx') ||
    /<OFX>|<STMTTRN>/i.test(rawText);

  if (looksLikeOfx) {
    return parseOfxStatement(rawText);
  }
  return parseCsvStatement(rawText);
}
