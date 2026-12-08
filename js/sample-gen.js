/**
 * NetBack Part 2 — Deterministic 3,000-Row Messy ERP Test Generator
 * Plants every real-world wholesale rebate trap for instant verification.
 */

import { SCHEMA_VERSION } from './engine.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fmtMoneyStyle(cents, style) {
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100).toLocaleString('en-US');
  const rem = String(abs % 100).padStart(2, '0');
  if (!neg) return style === 'plain' ? `${Math.floor(abs / 100)}.${rem}` : `$${dollars}.${rem}`;
  if (style === 'paren') return `($${dollars}.${rem})`;
  if (style === 'trailing') return `${dollars}.${rem}-`;
  if (style === 'cr') return `${dollars}.${rem} CR`;
  return `-$${dollars}.${rem}`;
}

function csvEsc(val) {
  const s = String(val ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function getSamplePresetRules() {
  return {
    'Watts Water Technologies': {
      schemaVersion: SCHEMA_VERSION,
      id: 'WATTS',
      canonicalName: 'Watts Water Technologies',
      aliases: ['WATTS REGULATOR', 'WATTS WATER TECH', 'WATTS - BRANCH 2'],
      programType: 'volume',
      calcMode: 'retroactive',
      priorYearBaselineCents: 0,
      growthBaseRateBps: 0,
      tiers: [
        { thresholdCents: 0, rateBps: 150 },
        { thresholdCents: 100000000, rateBps: 300 }
      ],
      earlyPayDiscountBps: 0,
      buyingGroupAdjustmentCents: 0,
      vendorPaidCents: 985000, // Short paid ($9,850 paid vs ~$14,700+ earned)
      categoryOverrides: [],
      excludeFreight: true,
      excludeTax: true,
      excludeSpa: true,
      excludePriorRebate: true,
      customExcludeKeywords: []
    },
    'Carrier Commercial HVAC': {
      schemaVersion: SCHEMA_VERSION,
      id: 'CARRIER',
      canonicalName: 'Carrier Commercial HVAC',
      aliases: ['CARRIER COMMERCIAL HVAC', 'CARRIER CORP - DIST'],
      programType: 'growth',
      calcMode: 'retroactive',
      priorYearBaselineCents: 110000000, // $1,100,000 FY2025 baseline
      growthBaseRateBps: 100,            // 1.00% base
      tiers: [
        { thresholdBps: 700, rateBps: 100 },  // +1.0% at +7% YoY ($1,177,000)
        { thresholdBps: 1500, rateBps: 200 }  // +2.0% at +15% YoY ($1,265,000)
      ],
      earlyPayDiscountBps: 0,
      buyingGroupAdjustmentCents: 450000, // $4,500 AD group pool note
      vendorPaidCents: 2150000,
      categoryOverrides: [],
      excludeFreight: true,
      excludeTax: true,
      excludeSpa: true,
      excludePriorRebate: true,
      customExcludeKeywords: []
    },
    'Rheem Manufacturing': {
      schemaVersion: SCHEMA_VERSION,
      id: 'RHEEM',
      canonicalName: 'Rheem Manufacturing',
      aliases: ['RHEEM MANUFACTURING'],
      programType: 'volume',
      calcMode: 'retroactive',
      priorYearBaselineCents: 0,
      growthBaseRateBps: 0,
      tiers: [
        { thresholdCents: 0, rateBps: 200 },
        { thresholdCents: 50000000, rateBps: 300 }
      ],
      earlyPayDiscountBps: 0,
      buyingGroupAdjustmentCents: 0,
      vendorPaidCents: 1420000,
      categoryOverrides: [
        { keyword: 'accessory', rateBps: 100, countsTowardTier: true },
        { keyword: 'copper', rateBps: 0, countsTowardTier: false }
      ],
      excludeFreight: true,
      excludeTax: true,
      excludeSpa: true,
      excludePriorRebate: true,
      customExcludeKeywords: []
    },
    'Square D / Schneider': {
      schemaVersion: SCHEMA_VERSION,
      id: 'SQUARED',
      canonicalName: 'Square D / Schneider',
      aliases: ['SQUARE D / SCHNEIDER', 'SCHNEIDER ELECTRIC USA'],
      programType: 'volume',
      calcMode: 'incremental',
      priorYearBaselineCents: 0,
      growthBaseRateBps: 0,
      tiers: [
        { thresholdCents: 0, rateBps: 150 },
        { thresholdCents: 40000000, rateBps: 250 },
        { thresholdCents: 80000000, rateBps: 350 }
      ],
      earlyPayDiscountBps: 0,
      buyingGroupAdjustmentCents: 0,
      vendorPaidCents: 1120000,
      categoryOverrides: [],
      excludeFreight: true,
      excludeTax: true,
      excludeSpa: true,
      excludePriorRebate: true,
      customExcludeKeywords: []
    },
    'NIBCO Inc.': {
      schemaVersion: SCHEMA_VERSION,
      id: 'NIBCO',
      canonicalName: 'NIBCO Inc.',
      aliases: ['NIBCO INC.'],
      programType: 'volume',
      calcMode: 'retroactive',
      priorYearBaselineCents: 0,
      growthBaseRateBps: 0,
      tiers: [
        { thresholdCents: 0, rateBps: 175 },
        { thresholdCents: 45000000, rateBps: 275 }
      ],
      earlyPayDiscountBps: 200, // 2/10 Net 30 basis adjustment
      buyingGroupAdjustmentCents: 0,
      vendorPaidCents: 620000,
      categoryOverrides: [],
      excludeFreight: true,
      excludeTax: true,
      excludeSpa: true,
      excludePriorRebate: true,
      customExcludeKeywords: []
    },
    'Viega LLC': {
      schemaVersion: SCHEMA_VERSION,
      id: 'VIEGA',
      canonicalName: 'Viega LLC',
      aliases: ['VIEGA LLC'],
      programType: 'volume',
      calcMode: 'incremental',
      priorYearBaselineCents: 0,
      growthBaseRateBps: 0,
      tiers: [
        { thresholdCents: 0, rateBps: 200 },
        { thresholdCents: 35000000, rateBps: 300 }
      ],
      earlyPayDiscountBps: 0,
      buyingGroupAdjustmentCents: 0,
      vendorPaidCents: 710000,
      categoryOverrides: [],
      excludeFreight: true,
      excludeTax: true,
      excludeSpa: true,
      excludePriorRebate: true,
      customExcludeKeywords: []
    }
  };
}

export function generateMessySampleCsv(targetRows = 3000) {
  const rng = mulberry32(20261207);
  const lines = [];

  // 3 junk ERP report banner rows at top
  lines.push('MIDWEST INDEPENDENT SUPPLY CO. - AP PURCHASE DETAIL EXPORT,,,,,,,');
  lines.push('ERP: Epicor Prophet 21 | Run Date: 12/07/2026 08:14 AM | Fiscal Year: 2026,,,,,,,');
  lines.push(',,,,,,,');

  // Row 4: Real header
  lines.push('Vendor_Name,Invoice_No,Invoice_Date,PO_Number,SKU,Line_Description,Product_Category,Line_Extended_Amt');

  let grandTotalCents = 0;
  let invSeq = 480000;
  const rowsData = [];

  const randomDate2026 = (epicorTimestamp = false) => {
    const month = Math.floor(rng() * 11) + 1; // Jan..Nov + early Dec
    const maxDay = month === 2 ? 28 : [4, 6, 9, 11].includes(month) ? 30 : 31;
    const day = Math.floor(rng() * maxDay) + 1;
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    return epicorTimestamp ? `${mm}/${dd}/2026 09:42:10` : `2026-${mm}-${dd}`;
  };

  const pushRow = (vendor, inv, dateStr, po, sku, desc, cat, cents, style = 'dollar') => {
    grandTotalCents += cents;
    rowsData.push([vendor, inv, dateStr, po, sku, desc, cat, fmtMoneyStyle(cents, style)]);
  };

  // --- Planted Realistic Traps (first ~24 rows) ---
  // 1. Prior-year rebate settlement credit memo inside FY2026 file (MUST NOT slash FY2026 spend)
  pushRow('WATTS REGULATOR', 'CM-2026-0019', '02/14/2026', 'N/A', 'REB-FY25', 'FY2025 Annual Volume Rebate Credit Memo', 'Settlement', -2850000, 'paren');
  // 2. Out-of-period Dec 29, 2025 invoice & Jan 2, 2027 pre-bill
  pushRow('SQUARE D / SCHNEIDER', 'INV-479901', '12/29/2025', 'PO-88101', 'SQD-QO120', 'QO 20A Single-Pole Circuit Breaker', 'Breakers', 1425000, 'dollar');
  pushRow('SQUARE D / SCHNEIDER', 'INV-599002', '2027-01-02', 'PO-99901', 'SQD-HOM200', 'Homeline 200A Main Breaker Panel', 'Panels', 880000, 'dollar');
  // 3. Exact duplicate invoice lines (flagged, NOT silently deleted)
  pushRow('SQUARE D / SCHNEIDER', 'INV-884120', '2026-06-18', 'PO-91244', 'SQD-QO250', 'QO 50A Two-Pole Breaker Box (Case)', 'Breakers', 415000, 'dollar');
  pushRow('SQUARE D / SCHNEIDER', 'INV-884120', '2026-06-18', 'PO-91244', 'SQD-QO250', 'QO 50A Two-Pole Breaker Box (Case)', 'Breakers', 415000, 'dollar');
  // 4. Excel-corrupted scientific notation SKU warning
  pushRow('SQUARE D / SCHNEIDER', 'INV-884125', '2026-06-19', 'PO-91250', '1.23E+11', 'Commercial Load Center Assembly', 'Panels', 640000, 'dollar');
  // 5. Boundary date Jan 1, 2026 (tests zero UTC timezone shift)
  pushRow('WATTS WATER TECH', 'INV-480001', '2026-01-01', 'PO-90001', 'WTS-009M2', 'Backflow Preventer 1-1/2" Bronze', 'Backflow', 850000, 'dollar');
  // 6. Trailing-minus & CR credit memos on Rheem
  pushRow('RHEEM MANUFACTURING', 'CM-88210', '07/12/2026', 'RMA-441', 'RHM-XE50', 'Damaged Tank RMA Return Credit', 'Water Heaters', -142050, 'trailing');
  pushRow('RHEEM MANUFACTURING', 'CM-88211', '08/03/2026', 'RMA-459', 'RHM-PRO50', 'Warranty Defective Unit Return', 'Water Heaters', -285000, 'cr');
  // 7. Special Pricing Agreement (SPA) excluded bid lines on Carrier
  pushRow('CARRIER COMMERCIAL HVAC', 'INV-481050', '2026-05-11', 'PO-JOB44', 'CAR-48TC', 'SPA Bid Quote #4412 Rooftop Unit 10-Ton', 'Commercial RTU', 4200000, 'dollar');
  pushRow('CARRIER COMMERCIAL HVAC', 'INV-481051', '2026-05-11', 'PO-JOB44', 'FRT-LTL', 'LTL Freight & Liftgate Delivery Charge', 'Freight', 185000, 'dollar');

  // --- Distribute Remaining Rows to Hit Exact Strategic Targets ---
  // Watts Water Technologies across 3 aliases -> target ~$982,000 net eligible (cliff at $1,000,000!)
  const wattsAliases = ['WATTS REGULATOR', 'WATTS WATER TECH', 'WATTS - BRANCH 2'];
  const wattsProducts = [
    ['WTS-LF25AUB', 'Lead-Free Pressure Reducing Valve 1"', 'Valves'],
    ['WTS-009M2', 'Reduced Pressure Zone Backflow 2"', 'Backflow'],
    ['WTS-LF007', 'Double Check Valve Assembly 1-1/4"', 'Backflow'],
    ['WTS-LF1170', 'Thermostatic Mixing Valve Commercial', 'Hydronics']
  ];
  // 540 eligible Watts lines averaging ~$1,802.77 -> ~$973,500 + $8,500 Jan 1 = ~$982,000
  for (let i = 0; i < 540; i++) {
    invSeq++;
    const alias = wattsAliases[i % 3];
    const prod = wattsProducts[i % wattsProducts.length];
    const amt = 130000 + Math.floor(rng() * 100500); // $1,300 to $2,305
    pushRow(alias, `INV-${invSeq}`, randomDate2026(i % 4 === 0), `PO-${90100 + i}`, prod[0], prod[1], prod[2], amt, 'dollar');
  }
  // Watts freight, tax, and normal returns (60 rows)
  for (let i = 0; i < 60; i++) {
    invSeq++;
    const alias = wattsAliases[i % 3];
    if (i % 3 === 0) {
      pushRow(alias, `INV-${invSeq}`, randomDate2026(), `PO-${91000 + i}`, 'FRT-01', 'UPS Ground Freight Charge', 'Freight', 14500 + Math.floor(rng() * 18000), 'plain');
    } else if (i % 3 === 1) {
      pushRow(alias, `INV-${invSeq}`, randomDate2026(), `PO-${91000 + i}`, 'TAX-01', 'State Sales Tax Assessment', 'Tax', 9200 + Math.floor(rng() * 11000), 'plain');
    } else {
      pushRow(alias, `CM-${invSeq}`, randomDate2026(), `RMA-${200 + i}`, 'WTS-LF25AUB', 'Restock Return Credit Memo', 'Valves', -(42000 + Math.floor(rng() * 25000)), i % 2 === 0 ? 'paren' : 'trailing');
    }
  }

  // Carrier Commercial HVAC across 2 aliases -> target ~$1,244,000 eligible (Growth cliff at +15% = $1,265,000!)
  const carrierAliases = ['CARRIER COMMERCIAL HVAC', 'CARRIER CORP - DIST'];
  for (let i = 0; i < 580; i++) {
    invSeq++;
    const alias = carrierAliases[i % 2];
    const amt = 165000 + Math.floor(rng() * 99000); // avg ~$2,145 * 580 = ~$1,244,100
    pushRow(alias, `INV-${invSeq}`, randomDate2026(i % 5 === 0), `PO-${92000 + i}`, `CAR-24ACC${i % 6}`, 'Performance Series Condenser / Air Handler', 'HVAC Equipment', amt, 'dollar');
  }
  for (let i = 0; i < 50; i++) {
    invSeq++;
    if (i % 2 === 0) {
      pushRow('CARRIER COMMERCIAL HVAC', `INV-${invSeq}`, randomDate2026(), `PO-BID${i}`, 'CAR-SPA', 'Special Pricing Bid Quote Commercial', 'SPA', 210000 + Math.floor(rng() * 150000), 'dollar');
    } else {
      pushRow('CARRIER CORP - DIST', `INV-${invSeq}`, randomDate2026(), `PO-${92900 + i}`, 'FRT-FUEL', 'LTL Fuel Surcharge & Cartage', 'Freight', 16500 + Math.floor(rng() * 12000), 'plain');
    }
  }

  // Rheem Manufacturing (core water heaters 3%, accessories 1%, copper 0%) — 560 rows
  for (let i = 0; i < 560; i++) {
    invSeq++;
    if (i % 7 === 0) {
      pushRow('RHEEM MANUFACTURING', `INV-${invSeq}`, randomDate2026(), `PO-${93000 + i}`, 'RHM-ACC09', 'Expansion Tank & Vent Kit Accessory', 'Accessory', 48000 + Math.floor(rng() * 42000), 'dollar');
    } else if (i % 11 === 0) {
      pushRow('RHEEM MANUFACTURING', `INV-${invSeq}`, randomDate2026(), `PO-${93000 + i}`, 'RHM-COP10', 'Copper Line Set Commodity Bundle', 'Copper', 65000 + Math.floor(rng() * 35000), 'dollar');
    } else {
      pushRow('RHEEM MANUFACTURING', `INV-${invSeq}`, randomDate2026(), `PO-${93000 + i}`, 'RHM-PRO50', 'ProTerra Hybrid Commercial Water Heater', 'Water Heaters', 95000 + Math.floor(rng() * 75000), 'dollar');
    }
  }

  // Square D / Schneider — 460 rows
  for (let i = 0; i < 460; i++) {
    invSeq++;
    const alias = i % 3 === 0 ? 'SCHNEIDER ELECTRIC USA' : 'SQUARE D / SCHNEIDER';
    pushRow(alias, `INV-${invSeq}`, randomDate2026(), `PO-${94000 + i}`, `SQD-QO${100 + (i % 50)}`, 'QO Commercial Panelboard & Breakers', 'Electrical', 110000 + Math.floor(rng() * 90000), 'dollar');
  }

  // NIBCO Inc. (with 2% early pay discount rule) — 390 rows
  for (let i = 0; i < 390; i++) {
    invSeq++;
    if (i % 15 === 0) {
      pushRow('NIBCO INC.', `INV-${invSeq}`, randomDate2026(), `PO-${95000 + i}`, 'TAX-ST', 'Local & State Sales Tax', 'Tax', 7500 + Math.floor(rng() * 6000), 'plain');
    } else {
      pushRow('NIBCO INC.', `INV-${invSeq}`, randomDate2026(), `PO-${95000 + i}`, 'NIB-T585', 'Bronze Ball Valve Full Port Threaded', 'Valves & Fittings', 82000 + Math.floor(rng() * 64000), 'dollar');
    }
  }

  // Viega LLC — fill remaining rows up to exact targetRows (3,000)
  const remaining = Math.max(0, targetRows - rowsData.length);
  for (let i = 0; i < remaining; i++) {
    invSeq++;
    pushRow('VIEGA LLC', `INV-${invSeq}`, randomDate2026(), `PO-${96000 + i}`, 'VGA-77317', 'ProPress Copper Coupling & Elbow Box', 'Press Fittings', 74000 + Math.floor(rng() * 58000), 'dollar');
  }

  for (const r of rowsData) {
    lines.push(r.map(csvEsc).join(','));
  }

  // Bottom ERP Grand Total row (MUST be auto-quarantined so spend does not double!)
  lines.push(`Grand Total,,,,,,,${csvEsc(fmtMoneyStyle(grandTotalCents, 'dollar'))}`);

  return {
    filename: 'Prophet21_AP_Purchase_Detail_FY2026_Messy.csv',
    csvText: lines.join('\r\n') + '\r\n',
    operationalRowCount: rowsData.length,
    grandTotalCents
  };
}