/**
 * NetBack Part 2 — Pure Deterministic Rebate Audit Engine
 * Integer-cent & integer-basis-point math (zero floating-point drift).
 */

import {
  parseMoneyToCents,
  parseQuantity,
  parseDateToISO,
  isSubtotalRow,
  hasScientificNotationId,
  applyFillDown
} from './parsers.js';

export const SCHEMA_VERSION = 1;

export const DEFAULT_EXCLUSION_KEYWORDS = {
  priorRebate: [
    'rebate', 'volume bonus', 'annual bonus', 'coop', 'co-op',
    'mktg allowance', 'marketing allowance', 'spiff', 'retroactive credit', 'tier payout'
  ],
  freight: [
    'freight', 'shipping', 'delivery charge', 'fuel surcharge',
    'ups ', 'fedex', 'ltl ', 'cartage', 'handling fee', 'frt charge', 'outbound frt'
  ],
  tax: [
    'sales tax', 'state tax', 'local tax', 'use tax', 'vat ', 'gst ', 'hst ', 'tax charge'
  ],
  spa: [
    'spa ', 'spa-', 'special pricing', 'ship & debit', 'ship and debit',
    'job quote', 'bid quote', 'project quote', 'contract bid'
  ]
};

export function roundDiv(numerator, denominator) {
  if (denominator === 0) return 0;
  const sign = (numerator < 0) !== (denominator < 0) ? -1 : 1;
  const absNum = Math.abs(numerator);
  const absDen = Math.abs(denominator);
  return sign * Math.floor((absNum + Math.floor(absDen / 2)) / absDen);
}

export function formatCents(cents, accountingParens = false) {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '—';
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const dollars = Math.floor(abs / 100).toLocaleString('en-US');
  const rem = String(abs % 100).padStart(2, '0');
  const formatted = `$${dollars}.${rem}`;
  if (!neg) return formatted;
  return accountingParens ? `(${formatted})` : `-${formatted}`;
}

export function centsToDecimalString(cents) {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '0.00';
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const dollars = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, '0');
  return `${neg ? '-' : ''}${dollars}.${rem}`;
}

export function normalizeVendorKey(name) {
  return String(name ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
}

export function createDefaultRule(canonicalName) {
  const clean = String(canonicalName || 'Unnamed Vendor').trim();
  return {
    schemaVersion: SCHEMA_VERSION,
    id: normalizeVendorKey(clean).replace(/[^A-Z0-9]+/g, '_') || 'VENDOR',
    canonicalName: clean,
    aliases: [clean],
    programType: 'volume',        // 'volume' | 'growth'
    calcMode: 'retroactive',      // 'retroactive' | 'incremental'
    priorYearBaselineCents: 0,    // used when programType === 'growth'
    growthBaseRateBps: 100,       // 1.00% base rate for growth contracts
    tiers: [
      { thresholdCents: 0, thresholdBps: 0, rateBps: 150 },
      { thresholdCents: 100000000, thresholdBps: 1500, rateBps: 300 }
    ],
    earlyPayDiscountBps: 0,       // e.g., 200 = 2.00% net-net adjustment
    buyingGroupAdjustmentCents: 0,// Manual Layer 3 cooperative pool note/amount
    vendorPaidCents: 0,           // Actual vendor statement payout/credit
    categoryOverrides: [],        // [{ keyword: 'copper', rateBps: 0, countsTowardTier: false }]
    excludeFreight: true,
    excludeTax: true,
    excludeSpa: true,
    excludePriorRebate: true,
    customExcludeKeywords: []
  };
}

function matchesAnyKeyword(haystackLower, keywords) {
  if (!haystackLower || !keywords || keywords.length === 0) return null;
  for (const kw of keywords) {
    const clean = String(kw || '').trim().toLowerCase();
    if (clean && haystackLower.includes(clean)) return kw;
  }
  return null;
}

/**
 * Computes earned rebate and next-tier cliff metrics for one vendor's basis.
 */
export function evaluateContractRebate(basisCents, rule) {
  const safeBasis = Math.max(0, basisCents);

  if (rule.programType === 'growth') {
    const baseline = Math.max(0, rule.priorYearBaselineCents || 0);
    const baseRateBps = rule.growthBaseRateBps || 0;
    const baseRebateCents = roundDiv(safeBasis * baseRateBps, 10000);

    const sorted = [...(rule.tiers || [])]
      .sort((a, b) => (a.thresholdBps || 0) - (b.thresholdBps || 0));

    if (baseline === 0) {
      return {
        activeTierLabel: `Base ${(baseRateBps / 100).toFixed(2)}% (Set prior-year baseline)`,
        effectiveRateBps: baseRateBps,
        earnedCents: baseRebateCents,
        growthPctBps: null,
        cliff: null
      };
    }

    const growthDeltaCents = safeBasis - baseline;
    const growthPctBps = roundDiv(growthDeltaCents * 10000, baseline);

    let activeTier = null;
    let nextTier = null;
    for (const t of sorted) {
      if (growthPctBps >= (t.thresholdBps || 0)) {
        activeTier = t;
      } else if (!nextTier) {
        nextTier = t;
      }
    }

    const kickerBps = activeTier ? (activeTier.rateBps || 0) : 0;
    const kickerBasis = rule.calcMode === 'incremental'
      ? Math.max(0, growthDeltaCents)
      : safeBasis;
    const kickerCents = roundDiv(kickerBasis * kickerBps, 10000);
    const earnedCents = baseRebateCents + kickerCents;
    const effectiveRateBps = safeBasis > 0 ? roundDiv(earnedCents * 10000, safeBasis) : baseRateBps;

    let cliff = null;
    if (nextTier) {
      const targetBasisCents = Math.ceil((baseline * (10000 + nextTier.thresholdBps)) / 10000);
      const spendNeededCents = Math.max(0, targetBasisCents - safeBasis);
      const projBase = roundDiv(targetBasisCents * baseRateBps, 10000);
      const projKickerBasis = rule.calcMode === 'incremental'
        ? Math.max(0, targetBasisCents - baseline)
        : targetBasisCents;
      const projKicker = roundDiv(projKickerBasis * nextTier.rateBps, 10000);
      const projectedEarnedCents = projBase + projKicker;
      const unlockedDeltaCents = projectedEarnedCents - earnedCents;
      const pullForwardRoiPct = spendNeededCents > 0
        ? Number(((unlockedDeltaCents / spendNeededCents) * 100).toFixed(1))
        : 0;

      cliff = {
        nextThresholdLabel: `+${(nextTier.thresholdBps / 100).toFixed(1)}% YoY (${formatCents(targetBasisCents)})`,
        nextRateLabel: `+${(nextTier.rateBps / 100).toFixed(2)}% kicker`,
        targetBasisCents,
        spendNeededCents,
        projectedEarnedCents,
        unlockedDeltaCents,
        pullForwardRoiPct,
        isActionable: spendNeededCents > 0 && (
          spendNeededCents <= roundDiv(targetBasisCents * 15, 100) || pullForwardRoiPct >= 15
        )
      };
    }

    return {
      activeTierLabel: activeTier
        ? `Base ${(baseRateBps / 100).toFixed(2)}% + ${(kickerBps / 100).toFixed(2)}% (${(growthPctBps / 100).toFixed(1)}% YoY)`
        : `Base ${(baseRateBps / 100).toFixed(2)}% (${(growthPctBps / 100).toFixed(1)}% YoY)`,
      effectiveRateBps,
      earnedCents,
      growthPctBps,
      cliff
    };
  }

  // Standard Volume Tier program
  const sorted = [...(rule.tiers || [])]
    .sort((a, b) => (a.thresholdCents || 0) - (b.thresholdCents || 0));

  if (sorted.length === 0) {
    return { activeTierLabel: 'No tiers', effectiveRateBps: 0, earnedCents: 0, growthPctBps: null, cliff: null };
  }

  const calcVolumeEarned = (amountCents) => {
    if (amountCents <= 0) return { earned: 0, active: null, next: sorted[0] };
    let active = null;
    let next = null;
    for (const t of sorted) {
      if (amountCents >= (t.thresholdCents || 0)) {
        active = t;
      } else if (!next) {
        next = t;
      }
    }
    if (rule.calcMode === 'incremental') {
      let earned = 0;
      for (let i = 0; i < sorted.length; i++) {
        const lower = sorted[i].thresholdCents || 0;
        const upper = i + 1 < sorted.length ? sorted[i + 1].thresholdCents : Infinity;
        if (amountCents <= lower) break;
        const slice = Math.min(amountCents, upper) - lower;
        earned += roundDiv(slice * (sorted[i].rateBps || 0), 10000);
      }
      return { earned, active, next };
    }
    // Retroactive back to dollar one
    const rate = active ? (active.rateBps || 0) : 0;
    return { earned: roundDiv(amountCents * rate, 10000), active, next };
  };

  const { earned: earnedCents, active: activeTier, next: nextTier } = calcVolumeEarned(safeBasis);
  const effectiveRateBps = safeBasis > 0 ? roundDiv(earnedCents * 10000, safeBasis) : (activeTier?.rateBps || 0);

  let cliff = null;
  if (nextTier) {
    const targetBasisCents = nextTier.thresholdCents;
    const spendNeededCents = Math.max(0, targetBasisCents - safeBasis);
    const { earned: projectedEarnedCents } = calcVolumeEarned(targetBasisCents);
    const unlockedDeltaCents = projectedEarnedCents - earnedCents;
    const pullForwardRoiPct = spendNeededCents > 0
      ? Number(((unlockedDeltaCents / spendNeededCents) * 100).toFixed(1))
      : 0;

    cliff = {
      nextThresholdLabel: formatCents(targetBasisCents),
      nextRateLabel: `${(nextTier.rateBps / 100).toFixed(2)}%`,
      targetBasisCents,
      spendNeededCents,
      projectedEarnedCents,
      unlockedDeltaCents,
      pullForwardRoiPct,
      isActionable: spendNeededCents > 0 && (
        spendNeededCents <= roundDiv(targetBasisCents * 15, 100) || pullForwardRoiPct >= 15
      )
    };
  }

  return {
    activeTierLabel: activeTier
      ? `${(activeTier.rateBps / 100).toFixed(2)}% (${rule.calcMode})`
      : 'Below Tier 1 (0.00%)',
    effectiveRateBps,
    earnedCents,
    growthPctBps: null,
    cliff
  };
}

/**
 * Main deterministic audit pipeline.
 */
export function runAudit({
  matrix,
  headerIndex = 0,
  mapping,
  config = {},
  rulesByCanonical = {},
  ignoredDuplicateRowIds = new Set()
}) {
  const periodStart = config.periodStart || '2026-01-01';
  const periodEnd = config.periodEnd || '2026-12-31';
  const dateSystem = config.dateSystem || '1900';
  const dayFirst = Boolean(config.dayFirst);
  const fillDown = Boolean(config.fillDown);
  const amountMode = mapping.amountMode || 'single';

  // Build alias lookup map: NORMALIZED_ALIAS -> rule
  const aliasToRule = new Map();
  for (const rule of Object.values(rulesByCanonical)) {
    aliasToRule.set(normalizeVendorKey(rule.canonicalName), rule);
    for (const alias of rule.aliases || []) {
      aliasToRule.set(normalizeVendorKey(alias), rule);
    }
  }

  const rawDataSlice = matrix.slice(headerIndex + 1);
  const processedRows = fillDown ? applyFillDown(rawDataSlice, mapping) : rawDataSlice;

  const getCell = (row, idx) => (idx !== null && idx !== undefined && idx >= 0 ? row[idx] : '');

  // Global Reconciliation Bridge (exact integer cents)
  const bridge = {
    fileAllRowsCents: 0,
    subtotalExcludedCents: 0,
    rawOperationalCents: 0,
    outOfPeriodCents: 0,
    duplicateExcludedCents: 0,
    excludedFreightCents: 0,
    excludedTaxCents: 0,
    excludedSpaCents: 0,
    excludedPriorRebateCents: 0,
    excludedCustomCents: 0,
    netEligiblePreDiscountCents: 0,
    grossEligiblePurchasesCents: 0,
    eligibleCreditMemosCents: 0,
    earlyPayDiscountCents: 0,
    netRebateBasisCents: 0,
    tieOutDeltaCents: 0
  };

  const health = {
    totalRowsScanned: 0,
    emptyRowsSkipped: 0,
    subtotalsQuarantined: 0,
    parseErrors: 0,
    outOfPeriodCount: 0,
    suspectDuplicateCount: 0,
    excludedDuplicateCount: 0,
    scientificIdCount: 0,
    scientificIdSamples: []
  };

  const seenFingerprints = new Map();
  const vendorBuckets = new Map();
  const ledger = [];

  const getOrCreateBucket = (canonicalName, rule) => {
    if (!vendorBuckets.has(canonicalName)) {
      vendorBuckets.set(canonicalName, {
        canonicalName,
        rule,
        rawAliasesSeen: new Set(),
        lineCount: 0,
        eligibleLineCount: 0,
        excludedLineCount: 0,
        rawOperationalCents: 0,
        outOfPeriodCents: 0,
        duplicateExcludedCents: 0,
        excludedFreightCents: 0,
        excludedTaxCents: 0,
        excludedSpaCents: 0,
        excludedPriorRebateCents: 0,
        excludedCustomCents: 0,
        grossEligiblePurchasesCents: 0,
        eligibleCreditMemosCents: 0,
        netEligiblePreDiscountCents: 0,
        standardTierBasisCents: 0,
        overrideGroups: new Map() // keyword -> { keyword, rateBps, countsTowardTier, cents }
      });
    }
    return vendorBuckets.get(canonicalName);
  };

  for (let i = 0; i < processedRows.length; i++) {
    const row = processedRows[i];
    const sourceRowNumber = headerIndex + 2 + i; // 1-based spreadsheet row number

    if (!row || row.every(c => String(c ?? '').trim() === '')) {
      health.emptyRowsSkipped++;
      continue;
    }
    health.totalRowsScanned++;

    const rawVendor = String(getCell(row, mapping.vendor) ?? '').trim();
    const invoice = String(getCell(row, mapping.invoice) ?? '').trim();
    const rawDate = getCell(row, mapping.date);
    const description = String(getCell(row, mapping.description) ?? '').trim();
    const sku = String(getCell(row, mapping.sku) ?? '').trim();
    const category = String(getCell(row, mapping.category) ?? '').trim();

    // Parse amount according to active mode
    let amountCents = 0;
    let amountValid = true;
    let rawAmountDisplay = '';

    if (amountMode === 'debit_credit') {
      const dr = parseMoneyToCents(getCell(row, mapping.debit));
      const cr = parseMoneyToCents(getCell(row, mapping.credit));
      amountValid = dr.valid && cr.valid;
      amountCents = amountValid ? (dr.cents - Math.abs(cr.cents)) : 0;
      rawAmountDisplay = `DR:${dr.raw || '0'} / CR:${cr.raw || '0'}`;
    } else if (amountMode === 'qty_cost') {
      const q = parseQuantity(getCell(row, mapping.qty));
      const uc = parseMoneyToCents(getCell(row, mapping.unitCost));
      amountValid = q.valid && uc.valid;
      amountCents = amountValid ? Math.round(q.value * uc.cents) : 0;
      rawAmountDisplay = `${q.value ?? '?'} x ${uc.raw || '0'}`;
    } else {
      const m = parseMoneyToCents(getCell(row, mapping.amount));
      amountValid = m.valid;
      amountCents = m.valid ? m.cents : 0;
      rawAmountDisplay = m.raw;
    }

    // 1. Check Subtotal / Grand Total Row FIRST
    if (isSubtotalRow(row, mapping)) {
      health.subtotalsQuarantined++;
      if (amountValid) {
        bridge.fileAllRowsCents += amountCents;
        bridge.subtotalExcludedCents += amountCents;
      }
      ledger.push({
        rowId: `R${sourceRowNumber}`,
        sourceRowNumber,
        rawVendor: rawVendor || '(Subtotal)',
        canonicalVendor: '(Subtotal)',
        invoice,
        dateISO: null,
        sku,
        category,
        description: description || rawVendor || 'Detected Subtotal Row',
        amountCents,
        status: 'SUBTOTAL_ROW',
        reason: 'Auto-quarantined ERP subtotal / grand total row',
        isSuspectDuplicate: false
      });
      continue;
    }

    if (amountValid) {
      bridge.fileAllRowsCents += amountCents;
      bridge.rawOperationalCents += amountCents;
    }

    // Check Excel scientific-notation corruption in IDs
    if (hasScientificNotationId(invoice) || hasScientificNotationId(sku)) {
      health.scientificIdCount++;
      if (health.scientificIdSamples.length < 5) {
        health.scientificIdSamples.push(`Row ${sourceRowNumber}: ${invoice || sku}`);
      }
    }

    // Resolve vendor & rule
    const vendorKey = normalizeVendorKey(rawVendor || 'UNASSIGNED VENDOR');
    const rule = aliasToRule.get(vendorKey) || createDefaultRule(rawVendor || 'Unassigned Vendor');
    const canonicalVendor = rule.canonicalName;
    const bucket = getOrCreateBucket(canonicalVendor, rule);
    bucket.rawAliasesSeen.add(rawVendor || 'Unassigned Vendor');
    bucket.lineCount++;

    const dateISO = parseDateToISO(rawDate, dateSystem, dayFirst);

    // 2. Parse Error Check (corrupt amount or invalid/missing date when date column mapped)
    const dateColMapped = mapping.date !== null && mapping.date !== undefined && mapping.date >= 0;
    if (!amountValid || (dateColMapped && !dateISO)) {
      health.parseErrors++;
      const errMsg = !amountValid
        ? `Unparseable amount: "${rawAmountDisplay}"`
        : `Invalid/missing date: "${String(rawDate ?? '')}"`;
      if (amountValid) {
        bucket.rawOperationalCents += amountCents;
        // Count unparseable-date rows under outOfPeriod for exact bridge tie-out
        bridge.outOfPeriodCents += amountCents;
        bucket.outOfPeriodCents += amountCents;
      }
      bucket.excludedLineCount++;
      ledger.push({
        rowId: `R${sourceRowNumber}`,
        sourceRowNumber,
        rawVendor,
        canonicalVendor,
        invoice,
        dateISO,
        sku,
        category,
        description,
        amountCents,
        status: 'PARSE_ERROR',
        reason: errMsg,
        isSuspectDuplicate: false
      });
      continue;
    }

    bucket.rawOperationalCents += amountCents;

    // 3. Suspect Exact Duplicate Detection (non-destructive unless user explicitly excludes)
    const rowId = `R${sourceRowNumber}`;
    let isSuspectDuplicate = false;
    if (invoice && amountCents !== 0) {
      const fp = `${canonicalVendor}|${invoice}|${dateISO || ''}|${sku}|${description}|${amountCents}`;
      if (seenFingerprints.has(fp)) {
        isSuspectDuplicate = true;
        health.suspectDuplicateCount++;
      } else {
        seenFingerprints.set(fp, rowId);
      }
    }

    if (isSuspectDuplicate && ignoredDuplicateRowIds.has(rowId)) {
      health.excludedDuplicateCount++;
      bridge.duplicateExcludedCents += amountCents;
      bucket.duplicateExcludedCents += amountCents;
      bucket.excludedLineCount++;
      ledger.push({
        rowId,
        sourceRowNumber,
        rawVendor,
        canonicalVendor,
        invoice,
        dateISO,
        sku,
        category,
        description,
        amountCents,
        status: 'EXCLUDED_DUPLICATE',
        reason: 'Confirmed duplicate excluded by reviewer',
        isSuspectDuplicate: true
      });
      continue;
    }

    // 4. Period Window Check (pure calendar string comparison)
    if (dateISO && (dateISO < periodStart || dateISO > periodEnd)) {
      health.outOfPeriodCount++;
      bridge.outOfPeriodCents += amountCents;
      bucket.outOfPeriodCents += amountCents;
      bucket.excludedLineCount++;
      ledger.push({
        rowId,
        sourceRowNumber,
        rawVendor,
        canonicalVendor,
        invoice,
        dateISO,
        sku,
        category,
        description,
        amountCents,
        status: 'OUT_OF_PERIOD',
        reason: `Invoice date ${dateISO} outside ${periodStart} to ${periodEnd}`,
        isSuspectDuplicate
      });
      continue;
    }

    // 5. Exclusion Rule Checks (Priority: Prior Rebate Credit -> Freight -> Tax -> SPA -> Custom)
    const haystack = `${description} ${category} ${sku}`.toLowerCase();

    if (rule.excludePriorRebate !== false) {
      const hit = matchesAnyKeyword(haystack, DEFAULT_EXCLUSION_KEYWORDS.priorRebate);
      if (hit) {
        bridge.excludedPriorRebateCents += amountCents;
        bucket.excludedPriorRebateCents += amountCents;
        bucket.excludedLineCount++;
        ledger.push({
          rowId, sourceRowNumber, rawVendor, canonicalVendor, invoice, dateISO, sku, category, description, amountCents,
          status: 'PRIOR_REBATE_CREDIT',
          reason: `Matched prior-rebate settlement keyword "${hit}"`,
          isSuspectDuplicate
        });
        continue;
      }
    }

    if (rule.excludeFreight !== false) {
      const hit = matchesAnyKeyword(haystack, DEFAULT_EXCLUSION_KEYWORDS.freight);
      if (hit) {
        bridge.excludedFreightCents += amountCents;
        bucket.excludedFreightCents += amountCents;
        bucket.excludedLineCount++;
        ledger.push({
          rowId, sourceRowNumber, rawVendor, canonicalVendor, invoice, dateISO, sku, category, description, amountCents,
          status: 'EXCLUDED_FREIGHT',
          reason: `Matched freight/shipping exclusion "${hit}"`,
          isSuspectDuplicate
        });
        continue;
      }
    }

    if (rule.excludeTax !== false) {
      const hit = matchesAnyKeyword(haystack, DEFAULT_EXCLUSION_KEYWORDS.tax);
      if (hit) {
        bridge.excludedTaxCents += amountCents;
        bucket.excludedTaxCents += amountCents;
        bucket.excludedLineCount++;
        ledger.push({
          rowId, sourceRowNumber, rawVendor, canonicalVendor, invoice, dateISO, sku, category, description, amountCents,
          status: 'EXCLUDED_TAX',
          reason: `Matched tax exclusion "${hit}"`,
          isSuspectDuplicate
        });
        continue;
      }
    }

    if (rule.excludeSpa !== false) {
      const hit = matchesAnyKeyword(haystack, DEFAULT_EXCLUSION_KEYWORDS.spa);
      if (hit) {
        bridge.excludedSpaCents += amountCents;
        bucket.excludedSpaCents += amountCents;
        bucket.excludedLineCount++;
        ledger.push({
          rowId, sourceRowNumber, rawVendor, canonicalVendor, invoice, dateISO, sku, category, description, amountCents,
          status: 'EXCLUDED_SPA',
          reason: `Matched SPA / special bid exclusion "${hit}"`,
          isSuspectDuplicate
        });
        continue;
      }
    }

    if (rule.customExcludeKeywords && rule.customExcludeKeywords.length > 0) {
      const hit = matchesAnyKeyword(haystack, rule.customExcludeKeywords);
      if (hit) {
        bridge.excludedCustomCents += amountCents;
        bucket.excludedCustomCents += amountCents;
        bucket.excludedLineCount++;
        ledger.push({
          rowId, sourceRowNumber, rawVendor, canonicalVendor, invoice, dateISO, sku, category, description, amountCents,
          status: 'EXCLUDED_CUSTOM',
          reason: `Matched custom exclusion "${hit}"`,
          isSuspectDuplicate
        });
        continue;
      }
    }

    // 6. Eligible Transaction (Purchase or Credit Memo Return)
    bucket.eligibleLineCount++;
    bucket.netEligiblePreDiscountCents += amountCents;
    bridge.netEligiblePreDiscountCents += amountCents;

    if (amountCents < 0) {
      bucket.eligibleCreditMemosCents += amountCents;
      bridge.eligibleCreditMemosCents += amountCents;
    } else {
      bucket.grossEligiblePurchasesCents += amountCents;
      bridge.grossEligiblePurchasesCents += amountCents;
    }

    // Check Category/SKU Rate Overrides
    let matchedOverride = null;
    for (const ov of rule.categoryOverrides || []) {
      const kw = String(ov.keyword || '').trim().toLowerCase();
      if (kw && haystack.includes(kw)) {
        matchedOverride = ov;
        break;
      }
    }

    if (matchedOverride) {
      const key = matchedOverride.keyword.toLowerCase();
      if (!bucket.overrideGroups.has(key)) {
        bucket.overrideGroups.set(key, {
          keyword: matchedOverride.keyword,
          rateBps: matchedOverride.rateBps || 0,
          countsTowardTier: matchedOverride.countsTowardTier !== undefined
            ? Boolean(matchedOverride.countsTowardTier)
            : (matchedOverride.rateBps || 0) > 0,
          cents: 0
        });
      }
      bucket.overrideGroups.get(key).cents += amountCents;
    } else {
      bucket.standardTierBasisCents += amountCents;
    }

    const status = amountCents < 0 ? 'CREDIT_MEMO' : 'ELIGIBLE';
    const overrideNote = matchedOverride
      ? `Override rate ${(matchedOverride.rateBps / 100).toFixed(2)}% ("${matchedOverride.keyword}")`
      : (isSuspectDuplicate ? 'Suspect duplicate — verify before claiming' : 'Qualified purchase');

    ledger.push({
      rowId,
      sourceRowNumber,
      rawVendor,
      canonicalVendor,
      invoice,
      dateISO,
      sku,
      category,
      description,
      amountCents,
      status,
      reason: amountCents < 0 ? `Eligible return credit memo (${overrideNote})` : overrideNote,
      isSuspectDuplicate
    });
  }

  // Finalize per-vendor calculations
  const vendorSummaries = [];
  let totalEarnedCents = 0;
  let totalBuyingGroupAdjCents = 0;
  let totalExpectedCents = 0;
  let totalVendorPaidCents = 0;
  let totalVarianceCents = 0;
  let actionableCliffCount = 0;

  for (const bucket of vendorBuckets.values()) {
    const rule = bucket.rule;
    const epBps = Math.max(0, rule.earlyPayDiscountBps || 0);

    // Apply early-pay cash discount adjustment proportionally if configured
    const earlyPayDiscountCents = epBps > 0 && bucket.netEligiblePreDiscountCents > 0
      ? roundDiv(bucket.netEligiblePreDiscountCents * epBps, 10000)
      : 0;
    const netRebateBasisCents = bucket.netEligiblePreDiscountCents - earlyPayDiscountCents;

    bridge.earlyPayDiscountCents += earlyPayDiscountCents;
    bridge.netRebateBasisCents += netRebateBasisCents;

    const discountFactor = (cents) => (epBps > 0 && cents > 0 ? cents - roundDiv(cents * epBps, 10000) : cents);

    const standardAfterDiscount = discountFactor(bucket.standardTierBasisCents);
    let overrideTierQualifyingCents = 0;
    let overrideEarnedCents = 0;
    const overrideBreakdown = [];

    for (const grp of bucket.overrideGroups.values()) {
      const grpNet = discountFactor(grp.cents);
      const grpEarned = grpNet > 0 ? roundDiv(grpNet * grp.rateBps, 10000) : 0;
      overrideEarnedCents += grpEarned;
      if (grp.countsTowardTier) overrideTierQualifyingCents += grpNet;
      overrideBreakdown.push({
        keyword: grp.keyword,
        rateBps: grp.rateBps,
        countsTowardTier: grp.countsTowardTier,
        basisCents: grpNet,
        earnedCents: grpEarned
      });
    }

    // Evaluate tier threshold on total tier-qualifying spend, apply tier rate to standard pool
    const tierQualifyingVolumeCents = standardAfterDiscount + overrideTierQualifyingCents;
    const tierEval = evaluateContractRebate(tierQualifyingVolumeCents, rule);

    // If overrides exist that count toward tier volume, scale standard earned accurately
    let standardEarnedCents = tierEval.earnedCents;
    if (overrideTierQualifyingCents !== 0 && tierQualifyingVolumeCents > 0) {
      const standardShare = evaluateContractRebate(standardAfterDiscount, {
        ...rule,
        // Use the tier rate unlocked by total qualifying volume
        tiers: rule.programType === 'volume' && rule.calcMode === 'retroactive'
          ? [{ thresholdCents: 0, rateBps: tierEval.effectiveRateBps }]
          : rule.tiers
      });
      standardEarnedCents = rule.programType === 'volume' && rule.calcMode === 'retroactive'
        ? roundDiv(Math.max(0, standardAfterDiscount) * tierEval.effectiveRateBps, 10000)
        : standardShare.earnedCents;
    }

    const earnedRebateCents = standardEarnedCents + overrideEarnedCents;
    const buyingGroupAdjustmentCents = rule.buyingGroupAdjustmentCents || 0;
    const totalExpectedVendorCents = earnedRebateCents + buyingGroupAdjustmentCents;
    const vendorPaidCents = rule.vendorPaidCents || 0;
    const varianceCents = vendorPaidCents - totalExpectedVendorCents;

    if (tierEval.cliff?.isActionable) actionableCliffCount++;

    totalEarnedCents += earnedRebateCents;
    totalBuyingGroupAdjCents += buyingGroupAdjustmentCents;
    totalExpectedCents += totalExpectedVendorCents;
    totalVendorPaidCents += vendorPaidCents;
    totalVarianceCents += varianceCents;

    vendorSummaries.push({
      canonicalName: bucket.canonicalName,
      rule,
      rawAliasesSeen: Array.from(bucket.rawAliasesSeen),
      lineCount: bucket.lineCount,
      eligibleLineCount: bucket.eligibleLineCount,
      excludedLineCount: bucket.excludedLineCount,
      rawOperationalCents: bucket.rawOperationalCents,
      excludedTotalCents:
        bucket.outOfPeriodCents +
        bucket.duplicateExcludedCents +
        bucket.excludedFreightCents +
        bucket.excludedTaxCents +
        bucket.excludedSpaCents +
        bucket.excludedPriorRebateCents +
        bucket.excludedCustomCents,
      grossEligiblePurchasesCents: bucket.grossEligiblePurchasesCents,
      eligibleCreditMemosCents: bucket.eligibleCreditMemosCents,
      netEligiblePreDiscountCents: bucket.netEligiblePreDiscountCents,
      earlyPayDiscountCents,
      netRebateBasisCents,
      activeTierLabel: tierEval.activeTierLabel,
      effectiveRateBps: netRebateBasisCents > 0
        ? roundDiv(earnedRebateCents * 10000, netRebateBasisCents)
        : 0,
      growthPctBps: tierEval.growthPctBps,
      earnedRebateCents,
      buyingGroupAdjustmentCents,
      totalExpectedCents: totalExpectedVendorCents,
      vendorPaidCents,
      varianceCents,
      cliff: tierEval.cliff,
      overrideBreakdown
    });
  }

  // Sort vendors by highest eligible spend descending
  vendorSummaries.sort((a, b) => b.netRebateBasisCents - a.netRebateBasisCents);

  // Verify mathematical bridge tie-out to the exact cent
  const expectedNetPreDiscount =
    bridge.rawOperationalCents -
    bridge.outOfPeriodCents -
    bridge.duplicateExcludedCents -
    bridge.excludedFreightCents -
    bridge.excludedTaxCents -
    bridge.excludedSpaCents -
    bridge.excludedPriorRebateCents -
    bridge.excludedCustomCents;
  bridge.tieOutDeltaCents = bridge.netEligiblePreDiscountCents - expectedNetPreDiscount;

  return {
    schemaVersion: SCHEMA_VERSION,
    periodStart,
    periodEnd,
    bridge,
    health,
    totals: {
      vendorCount: vendorSummaries.length,
      earnedRebateCents: totalEarnedCents,
      buyingGroupAdjustmentCents: totalBuyingGroupAdjCents,
      totalExpectedCents,
      vendorPaidCents: totalVendorPaidCents,
      varianceCents: totalVarianceCents,
      actionableCliffCount
    },
    vendorSummaries,
    ledger
  };
}