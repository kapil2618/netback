import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseDelimited,
  detectHeaderRow,
  parseMoneyToCents,
  parseDateToISO,
  isSubtotalRow,
  autoGuessMapping,
  sanitizeCsvCell,
  buildCsv
} from '../js/parsers.js';

import {
  createDefaultRule,
  evaluateContractRebate,
  runAudit
} from '../js/engine.js';

import {
  generateMessySampleCsv,
  getSamplePresetRules
} from '../js/sample-gen.js';

test('1. UTF-8 BOM, sep=;, semicolon delimiter, and quoted commas/newlines', () => {
  const raw = '\uFEFFsep=;\r\nVendor;Invoice;Date;Desc;Amount\r\n"Watts, Inc.";INV-1;2026-03-01;"Valve\n2-inch";$1,250.50\r\n';
  const { rows, delimiter } = parseDelimited(raw);
  assert.equal(delimiter, ';');
  assert.equal(rows.length, 2);
  assert.equal(rows[0][0], 'Vendor');
  assert.equal(rows[1][0], 'Watts, Inc.');
  assert.equal(rows[1][3], 'Valve\n2-inch');
});

test('2. Accounting money parser: parens, trailing minus, CR, exact cents', () => {
  assert.equal(parseMoneyToCents('($1,250.50)').cents, -125050);
  assert.equal(parseMoneyToCents('1,250.50-').cents, -125050);
  assert.equal(parseMoneyToCents('1250.00 CR').cents, -125000);
  assert.equal(parseMoneyToCents('-$45.99').cents, -4599);
  assert.equal(parseMoneyToCents('USD 0.10').cents + parseMoneyToCents('USD 0.20').cents, 30);
  assert.equal(parseMoneyToCents('NOT_A_NUMBER').valid, false);
});

test('3. Pure calendar date parser: zero UTC timezone shift & Excel 1900/1904 serials', () => {
  assert.equal(parseDateToISO('2026-01-01'), '2026-01-01');
  assert.equal(parseDateToISO('12/31/2026 23:59:59'), '2026-12-31');
  assert.equal(parseDateToISO('15-Jan-2026'), '2026-01-15');
  assert.equal(parseDateToISO('20/05/2026', '1900', true), '2026-05-20');
  assert.equal(parseDateToISO(46023, '1900'), '2026-01-01');
  assert.equal(parseDateToISO(44561, '1904'), '2026-01-01');
  assert.equal(parseDateToISO('2026-02-30'), null);
});

test('4. Subtotal quarantine does NOT drop vendors named "Total Plumbing Supply"', () => {
  const mapping = { vendor: 0, invoice: 1, date: 2, description: 3, amount: 4 };
  assert.equal(isSubtotalRow(['Grand Total', '', '', '', '$900,000.00'], mapping), true);
  assert.equal(isSubtotalRow(['Subtotal:', '', '', '', '$12,000.00'], mapping), true);
  assert.equal(isSubtotalRow(['Total Plumbing Supply', 'INV-101', '2026-04-01', 'Copper Pipe', '$1,500.00'], mapping), false);
});

test('5. Grouped ERP report fill-down & split Debit/Credit + Qty*Cost modes', () => {
  const matrix = [
    ['Vendor', 'Invoice', 'Date', 'Desc', 'Debit', 'Credit'],
    ['Watts', 'INV-1', '2026-05-01', 'Valve A', '1000.00', ''],
    ['', '', '', 'Valve B', '500.00', ''],
    ['', '', '', 'Return', '', '200.00']
  ];
  const mapping = { vendor: 0, invoice: 1, date: 2, description: 3, debit: 4, credit: 5, amountMode: 'debit_credit' };
  const res = runAudit({ matrix, headerIndex: 0, mapping, config: { fillDown: true } });
  assert.equal(res.vendorSummaries.length, 1);
  assert.equal(res.vendorSummaries[0].netEligiblePreDiscountCents, 130000);
  assert.equal(res.bridge.tieOutDeltaCents, 0);

  const qtyMatrix = [
    ['Vendor', 'Invoice', 'Date', 'Desc', 'Qty', 'Unit_Cost'],
    ['Rheem', 'INV-9', '2026-05-02', 'Tank', '4', '$250.25']
  ];
  const qtyRes = runAudit({
    matrix: qtyMatrix,
    headerIndex: 0,
    mapping: { vendor: 0, invoice: 1, date: 2, description: 3, qty: 4, unitCost: 5, amountMode: 'qty_cost' }
  });
  assert.equal(qtyRes.vendorSummaries[0].netEligiblePreDiscountCents, 100100);
});

test('6. Retroactive vs Incremental Volume tiers & Tier-Cliff >100% pull-forward ROI', () => {
  const retroRule = {
    ...createDefaultRule('Watts'),
    calcMode: 'retroactive',
    tiers: [
      { thresholdCents: 0, rateBps: 150 },
      { thresholdCents: 100000000, rateBps: 300 }
    ]
  };
  const evalRetro = evaluateContractRebate(98500000, retroRule);
  assert.equal(evalRetro.earnedCents, 1477500);          // $14,775.00
  assert.equal(evalRetro.cliff.spendNeededCents, 1500000); // $15,000.00
  assert.equal(evalRetro.cliff.unlockedDeltaCents, 1522500); // +$15,225.00
  assert.equal(evalRetro.cliff.pullForwardRoiPct, 101.5);

  const incRule = { ...retroRule, calcMode: 'incremental' };
  const evalInc = evaluateContractRebate(120000000, incRule);
  // $1M @ 1.5% ($15,000) + $200k @ 3.0% ($6,000) = $21,000
  assert.equal(evalInc.earnedCents, 2100000);
});

test('7. Growth-over-Baseline contracts: Retroactive vs Incremental', () => {
  const baseRule = {
    ...createDefaultRule('Carrier'),
    programType: 'growth',
    priorYearBaselineCents: 100000000, // $1,000,000
    growthBaseRateBps: 100,            // 1.0%
    tiers: [
      { thresholdBps: 700, rateBps: 100 },  // +1% at 7% YoY
      { thresholdBps: 1500, rateBps: 200 }  // +2% at 15% YoY
    ]
  };
  const retro = evaluateContractRebate(120000000, { ...baseRule, calcMode: 'retroactive' });
  // Base 1% of $1.2M ($12,000) + 2% of $1.2M ($24,000) = $36,000
  assert.equal(retro.earnedCents, 3600000);

  const inc = evaluateContractRebate(120000000, { ...baseRule, calcMode: 'incremental' });
  // Base 1% of $1.2M ($12,000) + 2% of $200k growth ($4,000) = $16,000
  assert.equal(inc.earnedCents, 1600000);
});

test('8. Vendor aliases, prior-rebate exclusion, early-pay discount, buying group & variance', () => {
  const matrix = [
    ['Vendor', 'Invoice', 'Date', 'Desc', 'Amount'],
    ['WATTS REGULATOR', 'INV-1', '2026-02-01', 'Backflow Valve', '$600,000.00'],
    ['WATTS WATER TECH', 'INV-2', '2026-08-01', 'Mixing Valve', '$420,000.00'],
    ['WATTS REGULATOR', 'CM-99', '2026-02-15', 'FY2025 Annual Volume Rebate Credit Memo', '($28,500.00)'],
    ['WATTS REGULATOR', 'CM-100', '2026-09-01', 'Defective Valve Return', '($20,000.00)']
  ];
  const rule = {
    ...createDefaultRule('Watts Water'),
    aliases: ['WATTS REGULATOR', 'WATTS WATER TECH'],
    tiers: [{ thresholdCents: 0, rateBps: 200 }, { thresholdCents: 100000000, rateBps: 300 }],
    earlyPayDiscountBps: 200, // 2%
    buyingGroupAdjustmentCents: 500000, // $5,000
    vendorPaidCents: 2500000 // $25,000 paid
  };
  const res = runAudit({
    matrix,
    headerIndex: 0,
    mapping: autoGuessMapping(matrix[0]),
    rulesByCanonical: { 'Watts Water': rule }
  });
  const v = res.vendorSummaries[0];
  // Eligible pre-discount: $600k + $420k - $20k return = $1,000,000 (prior rebate -$28.5k excluded!)
  assert.equal(v.netEligiblePreDiscountCents, 100000000);
  // Early pay 2% discount = $20,000 -> net basis = $980,000 (drops below $1M cliff -> 2.0% = $19,600)
  assert.equal(v.earlyPayDiscountCents, 2000000);
  assert.equal(v.netRebateBasisCents, 98000000);
  assert.equal(v.earnedRebateCents, 1960000);
  // Total expected = $19,600 + $5,000 buying group = $24,600; Paid $25,000 -> +$400 variance
  assert.equal(v.totalExpectedCents, 2460000);
  assert.equal(v.varianceCents, 40000);
  assert.equal(res.bridge.tieOutDeltaCents, 0);
});

test('9. Suspect duplicates are flagged, NOT silently deleted, until confirmed', () => {
  const matrix = [
    ['Vendor', 'Invoice', 'Date', 'SKU', 'Desc', 'Amount'],
    ['Viega', 'INV-55', '2026-04-10', 'V-1', 'Press Elbow', '$1,000.00'],
    ['Viega', 'INV-55', '2026-04-10', 'V-1', 'Press Elbow', '$1,000.00']
  ];
  const mapping = autoGuessMapping(matrix[0]);
  const firstRun = runAudit({ matrix, headerIndex: 0, mapping });
  assert.equal(firstRun.health.suspectDuplicateCount, 1);
  assert.equal(firstRun.vendorSummaries[0].netEligiblePreDiscountCents, 200000);

  const dupRowId = firstRun.ledger.find(r => r.isSuspectDuplicate).rowId;
  const secondRun = runAudit({
    matrix,
    headerIndex: 0,
    mapping,
    ignoredDuplicateRowIds: new Set([dupRowId])
  });
  assert.equal(secondRun.vendorSummaries[0].netEligiblePreDiscountCents, 100000);
  assert.equal(secondRun.bridge.tieOutDeltaCents, 0);
});

test('10. OWASP CSV formula injection neutralization preserves numeric columns', () => {
  assert.equal(sanitizeCsvCell('=SUM(1,1)', false), `"'=SUM(1,1)"`);
  assert.equal(sanitizeCsvCell('+cmd', false), "'+cmd");
  assert.equal(sanitizeCsvCell('-1+1', false), "'-1+1");
  assert.equal(sanitizeCsvCell('@SUM(A1)', false), "'@SUM(A1)");
  assert.equal(sanitizeCsvCell('＝1+1', false), "'＝1+1");
  assert.equal(sanitizeCsvCell('-6450.00', true), '-6450.00');
  const csv = buildCsv(['Desc', 'Amount'], [['=HYPERLINK("http://evil")', '-500.00']], new Set([1]));
  assert.ok(csv.includes('"\'=HYPERLINK(""http://evil"")",-500.00'));
});

test('11. End-to-end 3,000-row messy ERP test CSV tie-out and trap detection', () => {
  const sample = generateMessySampleCsv(3000);
  assert.equal(sample.operationalRowCount, 3000);

  const { rows } = parseDelimited(sample.csvText);
  const { headerIndex, headers } = detectHeaderRow(rows);
  assert.equal(headerIndex, 3); // Skips 3 banner rows

  const res = runAudit({
    matrix: rows,
    headerIndex,
    mapping: autoGuessMapping(headers),
    rulesByCanonical: getSamplePresetRules()
  });

  assert.equal(res.bridge.tieOutDeltaCents, 0);
  assert.equal(res.health.subtotalsQuarantined, 1);
  assert.equal(res.health.scientificIdCount, 1);
  assert.equal(res.health.suspectDuplicateCount, 1);
  assert.equal(res.health.outOfPeriodCount, 2);
  assert.equal(res.totals.vendorCount, 6);
  assert.ok(res.totals.actionableCliffCount >= 2, 'Should flag both Watts and Carrier tier cliffs');

  const watts = res.vendorSummaries.find(v => v.canonicalName === 'Watts Water Technologies');
  assert.equal(watts.rawAliasesSeen.length, 3);
  assert.ok(watts.cliff && watts.cliff.isActionable, 'Watts should be an actionable retroactive cliff');
  assert.ok(watts.varianceCents < 0, 'Watts should show vendor underpayment');
});