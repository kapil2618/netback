/**
 * NetBack Part 2 — ERP File & Accounting Parsers
 * Zero external runtime dependencies for CSV/TSV/Pipe/Semicolon.
 * Supports local SheetJS (window.XLSX) for multi-sheet .xlsx/.xls files.
 */

const HEADER_KEYWORDS = [
  'vendor', 'supplier', 'manufacturer', 'mfg', 'brand',
  'invoice', 'inv', 'doc', 'voucher', 'bill',
  'date', 'posted', 'trans',
  'amount', 'amt', 'total', 'extended', 'ext', 'net', 'cost', 'price', 'debit', 'credit',
  'qty', 'quantity', 'sku', 'item', 'part', 'desc', 'description', 'category', 'class', 'type', 'po'
];

const MONTH_MAP = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
  apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
};

// OWASP formula-triggering prefixes including full-width variants
const FORMULA_PREFIX_RE = /^[=+\-@\t\r\n＝＋－＠]/;

export function stripBomAndSep(rawText) {
  let text = String(rawText ?? '');
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  let forcedDelimiter = null;
  const firstBreak = text.search(/\r\n|\n|\r/);
  const firstLine = (firstBreak === -1 ? text : text.slice(0, firstBreak)).trim();
  const sepMatch = /^sep=(.)$/i.exec(firstLine);
  if (sepMatch) {
    forcedDelimiter = sepMatch[1];
    text = firstBreak === -1 ? '' : text.slice(firstBreak).replace(/^\r\n|^\n|^\r/, '');
  }
  return { text, forcedDelimiter };
}

export function detectDelimiter(text) {
  const candidates = [',', ';', '\t', '|'];
  const lines = text.split(/\r\n|\n|\r/).filter(l => l.trim().length > 0).slice(0, 20);
  if (lines.length === 0) return ',';

  let bestDelim = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = [];
    for (const line of lines) {
      let inQuotes = false;
      let count = 0;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') { i++; continue; }
          inQuotes = !inQuotes;
        } else if (!inQuotes && ch === delim) {
          count++;
        }
      }
      if (count > 0) counts.push(count);
    }
    if (counts.length === 0) continue;
    // Prefer delimiter that appears consistently on the most lines with high column count
    const freq = new Map();
    for (const c of counts) freq.set(c, (freq.get(c) || 0) + 1);
    let modeCount = 0;
    let modeCols = 0;
    for (const [cols, f] of freq.entries()) {
      if (f > modeCount || (f === modeCount && cols > modeCols)) {
        modeCount = f;
        modeCols = cols;
      }
    }
    const score = modeCount * 100 + modeCols * 2;
    if (score > bestScore) {
      bestScore = score;
      bestDelim = delim;
    }
  }
  return bestDelim;
}

/**
 * RFC-4180 compliant state-machine parser (handles quoted newlines and escaped quotes).
 */
export function parseDelimited(rawText, explicitDelimiter = null) {
  const { text, forcedDelimiter } = stripBomAndSep(rawText);
  const delimiter = explicitDelimiter || forcedDelimiter || detectDelimiter(text);

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const len = text.length;

  for (let i = 0; i < len; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"' && field.length === 0) {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(field);
        field = '';
      } else if (ch === '\r') {
        if (text[i + 1] === '\n') i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // Trim trailing completely empty rows
  while (rows.length > 0 && rows[rows.length - 1].every(c => String(c).trim() === '')) {
    rows.pop();
  }

  return { rows, delimiter };
}

/**
 * Skips ERP report banner rows and locates the true header row.
 */
export function detectHeaderRow(matrix, maxScan = 25) {
  if (!matrix || matrix.length === 0) {
    return { headerIndex: 0, headers: [], skippedTopRows: 0 };
  }

  const limit = Math.min(matrix.length, maxScan);
  let bestIdx = 0;
  let bestScore = -1;

  for (let i = 0; i < limit; i++) {
    const cells = matrix[i].map(c => String(c ?? '').trim());
    const nonEmpty = cells.filter(Boolean);
    if (nonEmpty.length < 2) continue;

    // Penalize rows that look like numeric data rows
    const numericCells = nonEmpty.filter(c => /^[\s$€£(\-+]*\d[\d,.\-)]*$/.test(c)).length;
    let kwHits = 0;
    for (const c of nonEmpty) {
      const lower = c.toLowerCase();
      if (HEADER_KEYWORDS.some(kw => lower.includes(kw))) kwHits++;
    }

    const score = kwHits * 15 + nonEmpty.length * 3 - numericCells * 10;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  const rawHeaders = (matrix[bestIdx] || []).map((c, idx) => {
    const clean = String(c ?? '').trim();
    return clean || `Column_${idx + 1}`;
  });

  // Ensure unique header labels
  const seen = new Map();
  const headers = rawHeaders.map(h => {
    const count = seen.get(h) || 0;
    seen.set(h, count + 1);
    return count === 0 ? h : `${h} (${count + 1})`;
  });

  return { headerIndex: bestIdx, headers, skippedTopRows: bestIdx };
}

/**
 * Exact decimal-string to integer-cent money parser.
 * Supports: -$1,250.50 | ($1,250.50) | 1,250.50- | 1250.00 CR | 1250 DR | numeric Excel cells.
 */
export function parseMoneyToCents(raw) {
  if (raw === null || raw === undefined) {
    return { cents: 0, valid: true, isEmpty: true, raw: '' };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { cents: null, valid: false, isEmpty: false, raw: String(raw) };
    // Avoid binary float noise like 19.99 * 100 = 1998.9999999999998
    const str = raw.toFixed(6);
    return parseMoneyToCents(str);
  }

  const original = String(raw);
  let s = original.trim();
  if (s === '' || s === '-' || s === '--' || s === '—') {
    return { cents: 0, valid: true, isEmpty: true, raw: original };
  }

  let negative = false;

  // Parenthetical accounting negative: ($1,250.50)
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }

  // Trailing CR / DR markers
  if (/\s*CR$/i.test(s)) {
    negative = true;
    s = s.replace(/\s*CR$/i, '').trim();
  } else if (/\s*DR$/i.test(s)) {
    s = s.replace(/\s*DR$/i, '').trim();
  }

  // Trailing minus: 1,250.50-
  if (s.endsWith('-')) {
    negative = true;
    s = s.slice(0, -1).trim();
  }

  // Strip currency codes & symbols (USD, CAD, $, €, £)
  s = s.replace(/^(USD|CAD|AUD|EUR|GBP)\s*/i, '').replace(/[$€£¥]/g, '').trim();

  // Leading sign
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1).trim();
  } else if (s.startsWith('+')) {
    s = s.slice(1).trim();
  }

  // Remove thousand commas and internal spaces
  s = s.replace(/,/g, '').replace(/\s+/g, '');

  if (!/^\d*(\.\d+)?$/.test(s) || s === '' || s === '.') {
    return { cents: null, valid: false, isEmpty: false, raw: original };
  }

  const [wholePartRaw, fracPartRaw = ''] = s.split('.');
  const whole = wholePartRaw === '' ? 0 : parseInt(wholePartRaw, 10);

  // Round fractional digits half-away-from-zero to 2 decimal places (cents)
  const padded = fracPartRaw.padEnd(3, '0');
  let centsFrac = parseInt(padded.slice(0, 2), 10);
  const thirdDigit = parseInt(padded[2], 10);
  let totalCents = whole * 100 + centsFrac;
  if (thirdDigit >= 5) totalCents += 1;

  if (!Number.isSafeInteger(totalCents)) {
    return { cents: null, valid: false, isEmpty: false, raw: original };
  }

  return {
    cents: negative ? -totalCents : totalCents,
    valid: true,
    isEmpty: false,
    raw: original
  };
}

export function parseQuantity(raw) {
  if (raw === null || raw === undefined) return { value: 0, valid: true, isEmpty: true };
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? { value: raw, valid: true, isEmpty: false } : { value: null, valid: false, isEmpty: false };
  }
  let s = String(raw).trim();
  if (!s) return { value: 0, valid: true, isEmpty: true };
  let neg = false;
  if (s.startsWith('(') && s.endsWith(')')) { neg = true; s = s.slice(1, -1).trim(); }
  if (s.endsWith('-')) { neg = true; s = s.slice(0, -1).trim(); }
  s = s.replace(/,/g, '');
  const n = Number(s);
  if (!Number.isFinite(n)) return { value: null, valid: false, isEmpty: false };
  return { value: neg ? -Math.abs(n) : n, valid: true, isEmpty: false };
}

function formatYMD(year, month, day) {
  if (year < 1900 || year > 2199 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  // Verify valid calendar date via UTC
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function expandTwoDigitYear(yy) {
  return yy >= 70 ? 1900 + yy : 2000 + yy;
}

/**
 * Pure calendar YYYY-MM-DD parser. Zero local timezone shifting.
 * Handles ISO, Epicor MM/DD/YYYY HH:MM:SS, DD/MM/YYYY, DD-Mon-YYYY, and Excel 1900/1904 serials.
 */
export function parseDateToISO(raw, dateSystem = '1900', dayFirst = false) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;

  // Excel serial number (number or pure numeric string in 20000..80000 range)
  if (typeof raw === 'number' || /^\d{5}(\.\d+)?$/.test(String(raw).trim())) {
    const serial = typeof raw === 'number' ? raw : Number(String(raw).trim());
    if (serial >= 1 && serial <= 2958465) {
      const wholeDays = Math.floor(serial);
      const baseMs = dateSystem === '1904'
        ? Date.UTC(1904, 0, 1)
        : Date.UTC(1899, 11, 30); // Accounts for Excel's 1900 leap-year bug (serial 60)
      const ms = baseMs + wholeDays * 86400000;
      const d = new Date(ms);
      return formatYMD(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    }
  }

  let s = String(raw).trim();

  // Strip trailing time component (e.g., "12/31/2026 23:59:59", "2026-01-01T00:00:00Z")
  s = s.replace(/[T\s]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?(\s*[AP]M)?(Z|[+-]\d{2}:?\d{2})?$/i, '').trim();

  // 1. ISO YYYY-MM-DD or YYYY/MM/DD
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (m) return formatYMD(Number(m[1]), Number(m[2]), Number(m[3]));

  // 2. Slash or dash numeric: MM/DD/YYYY or DD/MM/YYYY
  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2}|\d{4})$/.exec(s);
  if (m) {
    let a = Number(m[1]);
    let b = Number(m[2]);
    let y = m[3].length === 2 ? expandTwoDigitYear(Number(m[3])) : Number(m[3]);
    let month, day;
    if (a > 12 && b <= 12) {
      day = a; month = b;
    } else if (b > 12 && a <= 12) {
      month = a; day = b;
    } else if (dayFirst) {
      day = a; month = b;
    } else {
      month = a; day = b;
    }
    return formatYMD(y, month, day);
  }

  // 3. DD-Mon-YYYY or DD Mon YYYY (e.g., 15-Jan-2026)
  m = /^(\d{1,2})[-\s]([A-Za-z]{3,9})[-\s,](\d{2}|\d{4})$/.exec(s);
  if (m) {
    const mon = MONTH_MAP[m[2].toLowerCase()];
    if (mon) {
      const y = m[3].length === 2 ? expandTwoDigitYear(Number(m[3])) : Number(m[3]);
      return formatYMD(y, mon, Number(m[1]));
    }
  }

  // 4. Mon DD, YYYY (e.g., Jan 15, 2026)
  m = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{2}|\d{4})$/.exec(s);
  if (m) {
    const mon = MONTH_MAP[m[1].toLowerCase()];
    if (mon) {
      const y = m[3].length === 2 ? expandTwoDigitYear(Number(m[3])) : Number(m[3]);
      return formatYMD(y, mon, Number(m[2]));
    }
  }

  return null;
}

/**
 * Detects ERP subtotal / grand total rows without falsely flagging vendor names like "Total Plumbing Supply".
 */
export function isSubtotalRow(row, mapping) {
  const get = idx => (idx !== null && idx !== undefined && idx >= 0 ? String(row[idx] ?? '').trim() : '');
  const invoice = get(mapping.invoice);
  const dateVal = get(mapping.date);
  const vendor = get(mapping.vendor);
  const desc = get(mapping.description);
  const firstNonEmpty = row.map(c => String(c ?? '').trim()).find(Boolean) || '';

  // If a row has BOTH a real invoice number and a valid date, it's a transaction row, not a subtotal
  if (invoice && dateVal) return false;

  const subtotalExactRe = /^(grand\s+|report\s+|vendor\s+|page\s+|group\s+|sub\s*)?total(s)?(\s*:|\s+for\b.*|\s+amount)?$/i;
  const subtotalWordRe = /^subtotal\b/i;

  const candidates = [vendor, desc, firstNonEmpty].filter(Boolean);
  for (const text of candidates) {
    if (subtotalExactRe.test(text) || subtotalWordRe.test(text)) {
      return true;
    }
  }
  // QuickBooks/Crystal style: "Total WATTS REGULATOR" when invoice & date are blank
  if (!invoice && !dateVal && /^total\s+.+/i.test(firstNonEmpty)) {
    return true;
  }
  return false;
}

export function hasScientificNotationId(val) {
  if (val === null || val === undefined) return false;
  return /^\s*\d+(\.\d+)?[eE][+\-]?\d+\s*$/.test(String(val));
}

/**
 * Fills down blank group cells (e.g., Vendor/Invoice/Date in grouped QuickBooks/SSRS reports),
 * stopping cleanly at subtotal rows.
 */
export function applyFillDown(dataRows, mapping) {
  const fillCols = [mapping.vendor, mapping.invoice, mapping.date].filter(
    i => i !== null && i !== undefined && i >= 0
  );
  const lastSeen = new Map();

  return dataRows.map(row => {
    const copy = [...row];
    if (isSubtotalRow(copy, mapping)) {
      lastSeen.clear();
      return copy;
    }
    if (copy.every(c => String(c ?? '').trim() === '')) {
      return copy;
    }
    for (const colIdx of fillCols) {
      const val = String(copy[colIdx] ?? '').trim();
      if (val !== '') {
        lastSeen.set(colIdx, copy[colIdx]);
      } else if (lastSeen.has(colIdx)) {
        copy[colIdx] = lastSeen.get(colIdx);
      }
    }
    return copy;
  });
}

export function autoGuessMapping(headers) {
  const lower = headers.map(h => h.toLowerCase());
  const findCol = (patterns, excludePatterns = []) => {
    for (const pat of patterns) {
      const idx = lower.findIndex(
        h => pat.test(h) && !excludePatterns.some(ex => ex.test(h))
      );
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const vendor = findCol([/vendor/, /supplier/, /manufacturer/, /mfg/, /brand/, /payee/]);
  const invoice = findCol([/invoice.?no|inv.?#|inv.?num|invoice.?id/, /invoice/, /voucher/, /doc.?num/, /bill.?no/], [/date/, /amt|amount|total/]);
  const date = findCol([/invoice.?date|inv.?date/, /trans.?date|post.?date/, /\bdate\b/]);
  const amount = findCol(
    [/line.?ext|extended.?amt|ext.?amt|line.?amt|line.?total|net.?amt|net.?ext/, /extended/, /amount|amt/, /net.?cost/, /total/],
    [/header|inv.?total|order.?total|unit|qty|tax|freight/]
  );
  const fallbackAmount = amount !== -1 ? amount : findCol([/amount|amt|total|net/], [/unit|qty/]);
  const debit = findCol([/\bdebit\b/]);
  const credit = findCol([/\bcredit\b/]);
  const qty = findCol([/\bqty\b|quantity|units/]);
  const unitCost = findCol([/unit.?cost|unit.?price|each/]);
  const description = findCol([/line.?desc|description|item.?desc|memo|notes|detail/, /\bdesc\b/]);
  const sku = findCol([/\bsku\b|item.?id|item.?no|part.?no|product.?code|material/]);
  const category = findCol([/category|prod.?group|product.?line|class|dept|line.?type/]);

  let amountMode = 'single';
  if (fallbackAmount === -1 && debit !== -1 && credit !== -1) {
    amountMode = 'debit_credit';
  } else if (fallbackAmount === -1 && qty !== -1 && unitCost !== -1) {
    amountMode = 'qty_cost';
  }

  return {
    vendor,
    invoice,
    date,
    amount: fallbackAmount,
    debit,
    credit,
    qty,
    unitCost,
    description,
    sku,
    category,
    amountMode
  };
}

/**
 * Parses an Excel .xlsx/.xls ArrayBuffer via locally hosted SheetJS (window.XLSX).
 */
export function parseWorkbookArrayBuffer(arrayBuffer, XLSXLib) {
  if (!XLSXLib) {
    throw new Error('Local SheetJS library (lib/xlsx.full.min.js) is not loaded. Download it into lib/ or upload a CSV/TSV export.');
  }
  const wb = XLSXLib.read(arrayBuffer, { type: 'array', raw: true, cellDates: false });
  const dateSystem = wb.Workbook?.WBProps?.date1904 ? '1904' : '1900';

  const sheets = wb.SheetNames.map(name => {
    const ws = wb.Sheets[name];
    const matrix = XLSXLib.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
    return { name, rowCount: matrix.length, matrix };
  });

  // Auto-pick sheet with the most data rows
  let bestSheetIndex = 0;
  for (let i = 1; i < sheets.length; i++) {
    if (sheets[i].rowCount > sheets[bestSheetIndex].rowCount) bestSheetIndex = i;
  }

  return { sheets, bestSheetIndex, dateSystem };
}

/**
 * OWASP CSV Formula Injection neutralizer + RFC-4180 cell serializer.
 * Numeric money/quantity cells stay unprefixed numeric values; text cells starting with
 * =, +, -, @, tab, CR, LF, or full-width equivalents are prefixed with a single quote.
 */
export function sanitizeCsvCell(value, isNumeric = false) {
  if (value === null || value === undefined) return '';
  let str = String(value);

  if (!isNumeric && FORMULA_PREFIX_RE.test(str)) {
    str = `'${str}`;
  }

  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsv(headers, rows, numericColIndexes = new Set()) {
  const lines = [];
  if (headers && headers.length > 0) {
    lines.push(headers.map(h => sanitizeCsvCell(h, false)).join(','));
  }
  for (const row of rows) {
    lines.push(
      row.map((cell, idx) => sanitizeCsvCell(cell, numericColIndexes.has(idx))).join(',')
    );
  }
  return lines.join('\r\n') + '\r\n';
}

export async function sha256Hex(arrayBufferOrString) {
  let buffer;
  if (typeof arrayBufferOrString === 'string') {
    buffer = new TextEncoder().encode(arrayBufferOrString);
  } else {
    buffer = arrayBufferOrString;
  }
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.subtle) return 'UNAVAILABLE-IN-INSECURE-CONTEXT';
  const hashBuf = await cryptoObj.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hashBuf))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}