import argon2 from 'argon2';
import { pathToFileURL } from 'node:url';
import { ownerPool, withOrgTx } from './pool.js';
import { encryptSecret } from '../utils/crypto.js';
import { fromCents, toCents, fromMilliQty, fromMicroCost, computeValueCents } from '../utils/money.js';

const DEMO_PASSWORD = 'DemoPass123!';

const ACCOUNTS_TEMPLATE = [
  ['1000', 'Assets', 'ASSET', false, null],
  ['1010', 'Cash and Bank - Operating', 'ASSET', true, 'BANK'],
  ['1020', 'Cash and Bank - Payroll', 'ASSET', true, null],
  ['1030', 'Petty Cash', 'ASSET', true, null],
  ['1100', 'Accounts Receivable', 'ASSET', true, 'AR'],
  ['1110', 'Allowance for Doubtful Accounts', 'ASSET', true, null],
  ['1200', 'Inventory Asset', 'ASSET', true, 'INVENTORY'],
  ['1210', 'Inventory in Transit', 'ASSET', true, null],
  ['1300', 'Prepaid Expenses', 'ASSET', true, null],
  ['1400', 'Input Tax Recoverable', 'ASSET', true, 'TAX'],
  ['1500', 'Property and Equipment', 'ASSET', false, null],
  ['1510', 'Warehouse Equipment', 'ASSET', true, null],
  ['1520', 'Office IT Equipment', 'ASSET', true, null],
  ['1590', 'Accumulated Depreciation', 'ASSET', true, null],
  ['2000', 'Liabilities', 'LIABILITY', false, null],
  ['2010', 'Accounts Payable', 'LIABILITY', true, 'AP'],
  ['2020', 'Goods Received Not Invoiced (GR/IR)', 'LIABILITY', true, 'GR_IR'],
  ['2100', 'Accrued Liabilities', 'LIABILITY', true, null],
  ['2200', 'Sales Tax Payable', 'LIABILITY', true, null],
  ['2300', 'Customer Deposits', 'LIABILITY', true, null],
  ['2400', 'Short-Term Debt', 'LIABILITY', true, null],
  ['3000', 'Equity', 'EQUITY', false, null],
  ['3010', 'Common Stock', 'EQUITY', true, null],
  ['3020', 'Retained Earnings', 'EQUITY', true, null],
  ['3030', 'Opening Balance Equity', 'EQUITY', true, null],
  ['4000', 'Revenue', 'REVENUE', false, null],
  ['4010', 'Product Sales Revenue', 'REVENUE', true, null],
  ['4020', 'Service and Maintenance Revenue', 'REVENUE', true, null],
  ['4030', 'Shipping and Freight Revenue', 'REVENUE', true, null],
  ['4090', 'Sales Discounts', 'REVENUE', true, null],
  ['5000', 'Cost of Goods Sold', 'EXPENSE', false, null],
  ['5010', 'Cost of Goods Sold - Standard', 'EXPENSE', true, null],
  ['5020', 'Purchase Price Variance', 'EXPENSE', true, null],
  ['5030', 'Inventory Shrinkage', 'EXPENSE', true, null],
  ['5040', 'Freight-In Expense', 'EXPENSE', true, null],
  ['6000', 'Operating Expenses', 'EXPENSE', false, null],
  ['6010', 'Warehouse Rent and Utilities', 'EXPENSE', true, null],
  ['6020', 'Salaries and Wages', 'EXPENSE', true, null],
  ['6030', 'Office Supplies', 'EXPENSE', true, null],
  ['6040', 'Software and Cloud Hosting', 'EXPENSE', true, null],
  ['6050', 'Insurance Expense', 'EXPENSE', true, null],
  ['6060', 'Travel and Logistics', 'EXPENSE', true, null],
  ['6070', 'Professional Fees', 'EXPENSE', true, null],
  ['6080', 'Bank Charges', 'EXPENSE', true, null],
  ['6090', 'Depreciation Expense', 'EXPENSE', true, null],
] as const;

const VENDOR_NAMES = [
  'Apex Industrial Hardware', 'Northstar Bearings Corp', 'Pacific Steel & Alloys',
  'Summit Packaging Solutions', 'Cascade Fasteners Ltd', 'Redwood Electrical Supply',
  'Keystone Valves & Fittings', 'Harbor Freight & Logistics', 'Precision Tooling Inc',
  'Clearwater Lubricants Co', 'Atlas Safety Gear', 'Meridian Hydraulics',
  'BlueRidge Plastics', 'Vanguard Cables & Wire', 'Ironwood Timber & Pallets',
  'Frontier Chemical Supply', 'Granite Abrasives', 'Sterling Pumps & Motors',
  'Horizon Sensors Ltd', 'Beacon Industrial Filters', 'Canyon Conveyor Systems',
  'Liberty Welding Supplies', 'Evergreen Labels & Print', 'Delta Pneumatics',
  'Trident Sealants & Gaskets',
];

const CUSTOMER_NAMES = [
  'Metro Transit Authority', 'Kestrel Manufacturing', 'Orion Food Processing',
  'Silverline Construction', 'Aether Robotics', 'Pinnacle Medical Devices',
  'Lakeside Bottling Co', 'Vortex Aerospace Parts', 'Crestview Builders',
  'Solstice Solar Energy', 'Halcyon Marine Services', 'Boreal Paper Mills',
  'Titan Heavy Equipment', 'Veridian AgriTech', 'Aurora Cold Storage',
  'Cedar Creek Farms', 'Cobalt Data Centers', 'Polaris Rail Systems',
  'Sequoia Packaging Group', 'Monarch Textile Mills', 'Helios Glassworks',
  'Riverbend Utilities', 'Sapphire Electronics', 'Oakridge Logistics',
  'Catalyst Biotech Labs', 'Alpine Mining Corp', 'Bayview Shipyards',
  'Crown Automotive Assembly', 'Keystone Warehousing', 'Zenith Retail Distribution',
];

const ITEM_CATEGORIES = [
  'Hex Bolt M10x40', 'Stainless Washer M10', 'Deep Groove Ball Bearing 6205',
  'Hydraulic Hose 1/2in', 'Industrial Safety Helmet', 'Nitrile Work Gloves (Box)',
  'Corrugated Shipping Box 18x12', 'Pallet Stretch Wrap 18in', 'LED High-Bay Light 150W',
  'Circuit Breaker 30A', 'Copper Wire 12AWG (100m)', 'Ball Valve Brass 1in',
  'Pressure Gauge 0-300 PSI', 'Synthetic Gear Oil 20L', 'Cutting Disc 4.5in',
  'Air Filter Cartridge', 'Conveyor Belt Roller', 'Pneumatic Cylinder 50mm',
  'Silicone Sealant Tube', 'Digital Multimeter',
];

export async function seedDatabase(large = false): Promise<void> {
  const existing = await ownerPool.query(`SELECT id FROM organizations WHERE slug = 'acme'`);
  if ((existing.rowCount ?? 0) > 0) {
    if (large) {
      await seedLarge(existing.rows[0].id as string);
    } else {
      console.log('Seed already present; skipping.');
    }
    return;
  }

  const passwordHash = await argon2.hash(DEMO_PASSWORD);

  // Create Org 1 (Acme) & Org 2 (Beacon)
  const org1Res = await ownerPool.query<{ id: string }>(
    `INSERT INTO organizations (name, slug, base_currency) VALUES ('Acme Industrial Supply', 'acme', 'USD') RETURNING id`
  );
  const org1Id = org1Res.rows[0].id;

  const org2Res = await ownerPool.query<{ id: string }>(
    `INSERT INTO organizations (name, slug, base_currency) VALUES ('Beacon Logistics', 'beacon', 'USD') RETURNING id`
  );
  const org2Id = org2Res.rows[0].id;

  await withOrgTx(org1Id, async (client) => {
    // Branches, Departments, Warehouses
    const b1 = (await client.query<{ id: string }>(`INSERT INTO branches (org_id, code, name) VALUES ($1, 'HQ', 'Headquarters') RETURNING id`, [org1Id])).rows[0].id;
    const b2 = (await client.query<{ id: string }>(`INSERT INTO branches (org_id, code, name) VALUES ($1, 'WEST', 'West Coast Branch') RETURNING id`, [org1Id])).rows[0].id;

    const dOps = (await client.query<{ id: string }>(`INSERT INTO departments (org_id, code, name) VALUES ($1, 'OPS', 'Operations') RETURNING id`, [org1Id])).rows[0].id;
    const dFin = (await client.query<{ id: string }>(`INSERT INTO departments (org_id, code, name) VALUES ($1, 'FIN', 'Finance') RETURNING id`, [org1Id])).rows[0].id;
    const dEng = (await client.query<{ id: string }>(`INSERT INTO departments (org_id, code, name) VALUES ($1, 'ENG', 'Engineering') RETURNING id`, [org1Id])).rows[0].id;

    const w1 = (await client.query<{ id: string }>(`INSERT INTO warehouses (org_id, branch_id, code, name) VALUES ($1, $2, 'WH-CENTRAL', 'Central Warehouse') RETURNING id`, [org1Id, b1])).rows[0].id;
    const w2 = (await client.query<{ id: string }>(`INSERT INTO warehouses (org_id, branch_id, code, name) VALUES ($1, $2, 'WH-WEST', 'West Warehouse') RETURNING id`, [org1Id, b2])).rows[0].id;

    // Users (11 users across all 6 roles)
    const usersSpec = [
      ['admin@acme.local', 'Alex Rivera', 'erp_admin', '0.00'],
      ['fin1@acme.local', 'Elena Vance', 'finance_officer', '25000.00'],
      ['fin2@acme.local', 'Marcus Chen', 'finance_officer', '100000.00'],
      ['proc1@acme.local', 'Priya Nair', 'procurement_officer', '0.00'],
      ['proc2@acme.local', 'Samir Patel', 'procurement_officer', '0.00'],
      ['wh1@acme.local', 'Jordan Brooks', 'warehouse_operator', '0.00'],
      ['wh2@acme.local', 'Taylor Ortiz', 'warehouse_operator', '0.00'],
      ['sales1@acme.local', 'Hannah Kim', 'sales_user', '0.00'],
      ['sales2@acme.local', 'Devon Ross', 'sales_user', '0.00'],
      ['mgr1@acme.local', 'Claire Bennett', 'department_manager', '10000.00'],
      ['mgr2@acme.local', 'David Kowalski', 'department_manager', '50000.00'],
    ] as const;

    const userMap: Record<string, string> = {};
    for (const [email, fullName, role, limit] of usersSpec) {
      const r = await client.query<{ id: string }>(
        `INSERT INTO users (org_id, email, full_name, password_hash, role, approval_limit) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [org1Id, email, fullName, passwordHash, role, limit]
      );
      userMap[email] = r.rows[0].id;
    }

    // Scope grants
    const grants: Array<[string, string, string]> = [
      [userMap['admin@acme.local'], 'ORG', org1Id],
      [userMap['fin1@acme.local'], 'ORG', org1Id],
      [userMap['fin2@acme.local'], 'ORG', org1Id],
      [userMap['proc1@acme.local'], 'BRANCH', b1],
      [userMap['proc1@acme.local'], 'DEPARTMENT', dOps],
      [userMap['proc2@acme.local'], 'BRANCH', b2],
      [userMap['proc2@acme.local'], 'DEPARTMENT', dEng],
      [userMap['wh1@acme.local'], 'BRANCH', b1],
      [userMap['wh1@acme.local'], 'WAREHOUSE', w1],
      [userMap['wh2@acme.local'], 'BRANCH', b2],
      [userMap['wh2@acme.local'], 'WAREHOUSE', w2],
      [userMap['sales1@acme.local'], 'BRANCH', b1],
      [userMap['sales1@acme.local'], 'WAREHOUSE', w1],
      [userMap['sales2@acme.local'], 'BRANCH', b2],
      [userMap['sales2@acme.local'], 'WAREHOUSE', w2],
      [userMap['mgr1@acme.local'], 'BRANCH', b1],
      [userMap['mgr1@acme.local'], 'DEPARTMENT', dOps],
      [userMap['mgr2@acme.local'], 'BRANCH', b1],
      [userMap['mgr2@acme.local'], 'BRANCH', b2],
      [userMap['mgr2@acme.local'], 'DEPARTMENT', dOps],
      [userMap['mgr2@acme.local'], 'DEPARTMENT', dEng],
      [userMap['mgr2@acme.local'], 'DEPARTMENT', dFin],
    ];
    for (const [uid, stype, sid] of grants) {
      await client.query(`INSERT INTO scope_grants (org_id, user_id, scope_type, scope_id) VALUES ($1, $2, $3, $4)`, [org1Id, uid, stype, sid]);
    }

    // Approval policies
    await client.query(
      `INSERT INTO approval_policies (org_id, entity_type, department_id, min_amount, max_amount, required_role) VALUES
       ($1, 'PURCHASE_ORDER', NULL, 0.00, 10000.00, 'department_manager'),
       ($1, 'PURCHASE_ORDER', NULL, 10000.01, 1000000.00, 'finance_officer'),
       ($1, 'PAYMENT', NULL, 5000.00, 1000000.00, 'finance_officer')`,
      [org1Id]
    );

    // Document sequences
    for (const [docType, prefix] of [
      ['JOURNAL', 'JE'], ['PO', 'PO'], ['RECEIPT', 'GR'], ['VENDOR_INVOICE', 'VI'],
      ['SO', 'SO'], ['SALES_INVOICE', 'SI'], ['PAYMENT', 'PAY'],
    ]) {
      await client.query(`INSERT INTO document_sequences (org_id, doc_type, prefix, next_val) VALUES ($1, $2, $3, 100)`, [org1Id, docType, prefix]);
    }

    // Chart of accounts (~45 accounts)
    const acctMap: Record<string, string> = {};
    for (const [code, name, type, postable, ctrl] of ACCOUNTS_TEMPLATE) {
      const r = await client.query<{ id: string }>(
        `INSERT INTO accounts (org_id, code, name, account_type, is_postable, is_control_account, control_kind)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [org1Id, code, name, type, postable, ctrl !== null, ctrl]
      );
      acctMap[code] = r.rows[0].id;
    }

    // 12 Fiscal periods (2026-01 through 2026-12; 1-11 CLOSED, 12 OPEN)
    const periodIds: string[] = [];
    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, '0');
      const start = `2026-${mm}-01`;
      const lastDay = new Date(Date.UTC(2026, m, 0)).getUTCDate();
      const end = `2026-${mm}-${String(lastDay).padStart(2, '0')}`;
      const status = m < 12 ? 'CLOSED' : 'OPEN';
      const r = await client.query<{ id: string }>(
        `INSERT INTO fiscal_periods (org_id, name, start_date, end_date, status, closed_by, closed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [org1Id, `2026-${mm}`, start, end, status, status === 'CLOSED' ? userMap['fin2@acme.local'] : null, status === 'CLOSED' ? new Date() : null]
      );
      periodIds.push(r.rows[0].id);
    }
    const openPeriodId = periodIds[11];

    // Tax codes
    const taxCodes = [
      ['VAT0', 'Zero Rated (0%)', '0.0000', false],
      ['VAT5', 'Standard Reduced (5%)', '0.0500', false],
      ['VAT10', 'Standard Rate (10%)', '0.1000', false],
      ['VAT15', 'Higher Rate (15%)', '0.1500', false],
    ] as const;
    const taxIds: string[] = [];
    for (const [code, name, rate, incl] of taxCodes) {
      const r = await client.query<{ id: string }>(
        `INSERT INTO tax_codes (org_id, code, name, rate, is_inclusive) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [org1Id, code, name, rate, incl]
      );
      taxIds.push(r.rows[0].id);
    }

    // 25 Vendors
    const vendorIds: string[] = [];
    for (let i = 0; i < 25; i++) {
      const acctNum = `99001122${String(1000 + i)}`;
      const r = await client.query<{ id: string }>(
        `INSERT INTO vendors (org_id, code, name, tax_id, bank_account_enc, bank_account_last4, payment_terms_days, email)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [
          org1Id,
          `V-${String(i + 1).padStart(3, '0')}`,
          VENDOR_NAMES[i],
          `US-TAX-${100000 + i}`,
          encryptSecret(acctNum),
          acctNum.slice(-4),
          i % 2 === 0 ? 30 : 45,
          `ap@vendor${i + 1}.example.com`,
        ]
      );
      vendorIds.push(r.rows[0].id);
    }

    // 30 Customers
    const customerIds: string[] = [];
    for (let i = 0; i < 30; i++) {
      const r = await client.query<{ id: string }>(
        `INSERT INTO customers (org_id, code, name, tax_id, email, payment_terms_days)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [org1Id, `C-${String(i + 1).padStart(3, '0')}`, CUSTOMER_NAMES[i], `CUS-${200000 + i}`, `billing@cust${i + 1}.example.com`, 30]
      );
      customerIds.push(r.rows[0].id);
    }

    // 60 Items
    const itemIds: string[] = [];
    for (let i = 0; i < 60; i++) {
      const baseName = ITEM_CATEGORIES[i % ITEM_CATEGORIES.length];
      const suffix = i < 20 ? 'Standard' : i < 40 ? 'Heavy Duty' : 'Bulk Pack';
      const price = ((i % 15) + 1) * 12.5;
      const r = await client.query<{ id: string }>(
        `INSERT INTO items (org_id, sku, name, uom, tax_code_id, reorder_level, standard_price)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [org1Id, `SKU-${String(i + 1001)}`, `${baseName} - ${suffix}`, 'EA', taxIds[i % taxIds.length], '15.000', price.toFixed(2)]
      );
      itemIds.push(r.rows[0].id);
    }

    // Opening equity & cash journal entry (balanced)
    const jeOpen = (await client.query<{ id: string }>(
      `INSERT INTO journal_entries (org_id, entry_number, entry_date, period_id, status, description, source_type, created_by, posted_by, posted_at)
       VALUES ($1, 'JE-00001', '2026-12-01', $2, 'POSTED', 'Opening balance capital and cash', 'MANUAL', $3, $3, now()) RETURNING id`,
      [org1Id, openPeriodId, userMap['fin1@acme.local']]
    )).rows[0].id;
    await client.query(
      `INSERT INTO journal_lines (org_id, journal_entry_id, line_no, account_id, branch_id, department_id, debit, credit, memo) VALUES
       ($1, $2, 1, $3, $5, $6, '500000.00', '0.00', 'Opening Cash'),
       ($1, $2, 2, $4, $5, $6, '0.00', '500000.00', 'Opening Equity')`,
      [org1Id, jeOpen, acctMap['1010'], acctMap['3030'], b1, dFin]
    );

    // 40 Purchase Orders across states (with real receipts + stock + journals for received ones)
    for (let i = 0; i < 40; i++) {
      const branchId = i % 2 === 0 ? b1 : b2;
      const whId = i % 2 === 0 ? w1 : w2;
      const deptId = i % 3 === 0 ? dOps : i % 3 === 1 ? dEng : dFin;
      const creator = i % 2 === 0 ? userMap['proc1@acme.local'] : userMap['proc2@acme.local'];
      const approver = userMap['mgr2@acme.local'];
      const itemId = itemIds[i % itemIds.length];
      const qty = 10 + (i % 5) * 5;
      const unitPrice = 20 + (i % 8) * 5;
      const lineTotalCents = BigInt(qty * unitPrice * 100);
      const status = i < 10 ? 'DRAFT' : i < 16 ? 'PENDING_APPROVAL' : i < 24 ? 'APPROVED' : i < 36 ? 'RECEIVED' : 'CANCELLED';

      const poRes = await client.query<{ id: string }>(
        `INSERT INTO purchase_orders (org_id, po_number, vendor_id, branch_id, department_id, warehouse_id, order_date, status, subtotal, tax_total, total_amount, created_by, approved_by, approved_at)
         VALUES ($1, $2, $3, $4, $5, $6, '2026-12-01', $7, $8, '0.00', $8, $9, $10, $11) RETURNING id`,
        [
          org1Id, `PO-${String(i + 1).padStart(5, '0')}`, vendorIds[i % vendorIds.length],
          branchId, deptId, whId, status, fromCents(lineTotalCents), creator,
          ['APPROVED', 'RECEIVED'].includes(status) ? approver : null,
          ['APPROVED', 'RECEIVED'].includes(status) ? new Date() : null,
        ]
      );
      const poId = poRes.rows[0].id;
      const qtyReceived = status === 'RECEIVED' ? `${qty}.000` : '0.000';
      const poLineId = (await client.query<{ id: string }>(
        `INSERT INTO po_lines (org_id, po_id, line_no, item_id, qty_ordered, qty_received, unit_price, tax_code_id, line_total)
         VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [org1Id, poId, itemId, `${qty}.000`, qtyReceived, `${unitPrice}.0000`, taxIds[0], fromCents(lineTotalCents)]
      )).rows[0].id;

      if (status === 'RECEIVED') {
        const grId = (await client.query<{ id: string }>(
          `INSERT INTO goods_receipts (org_id, receipt_number, po_id, branch_id, warehouse_id, receipt_date, status, created_by, posted_by, posted_at)
           VALUES ($1, $2, $3, $4, $5, '2026-12-02', 'POSTED', $6, $6, now()) RETURNING id`,
          [org1Id, `GR-${String(i + 1).padStart(5, '0')}`, poId, branchId, whId, userMap['wh1@acme.local']]
        )).rows[0].id;
        const grLineId = (await client.query<{ id: string }>(
          `INSERT INTO receipt_lines (org_id, receipt_id, po_line_id, item_id, qty_received, unit_cost)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [org1Id, grId, poLineId, itemId, `${qty}.000`, `${unitPrice}.0000`]
        )).rows[0].id;

        const mQty = BigInt(qty) * 1000n;
        const uCost = BigInt(unitPrice) * 10000n;
        const valCents = computeValueCents(mQty, uCost);
        await client.query(
          `INSERT INTO stock_movements (org_id, item_id, warehouse_id, qty, unit_cost, value, source_type, source_id, line_id, movement_kind, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, 'GOODS_RECEIPT', $7, $8, 'RECEIPT', $9)`,
          [org1Id, itemId, whId, fromMilliQty(mQty), fromMicroCost(uCost), fromCents(valCents), grId, grLineId, userMap['wh1@acme.local']]
        );
        await client.query(
          `INSERT INTO stock_balances (org_id, item_id, warehouse_id, qty, avg_cost, value)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (org_id, item_id, warehouse_id) DO UPDATE SET
             qty = stock_balances.qty + EXCLUDED.qty,
             value = stock_balances.value + EXCLUDED.value,
             avg_cost = CASE WHEN (stock_balances.qty + EXCLUDED.qty) > 0 THEN ROUND((stock_balances.value + EXCLUDED.value) / (stock_balances.qty + EXCLUDED.qty), 4) ELSE 0 END`,
          [org1Id, itemId, whId, fromMilliQty(mQty), fromMicroCost(uCost), fromCents(valCents)]
        );

        const jeId = (await client.query<{ id: string }>(
          `INSERT INTO journal_entries (org_id, entry_number, entry_date, period_id, status, description, source_type, source_id, posting_kind, created_by, posted_by, posted_at)
           VALUES ($1, $2, '2026-12-02', $3, 'POSTED', $4, 'GOODS_RECEIPT', $5, 'PRIMARY', $6, $6, now()) RETURNING id`,
          [org1Id, `JE-GR-${String(i + 1).padStart(4, '0')}`, openPeriodId, `Goods receipt for PO-${String(i + 1).padStart(5, '0')}`, grId, userMap['fin1@acme.local']]
        )).rows[0].id;
        await client.query(
          `INSERT INTO journal_lines (org_id, journal_entry_id, line_no, account_id, branch_id, department_id, debit, credit, memo) VALUES
           ($1, $2, 1, $3, $5, $6, $7, '0.00', 'Inventory receipt'),
           ($1, $2, 2, $4, $5, $6, '0.00', $7, 'GR/IR accrual')`,
          [org1Id, jeId, acctMap['1200'], acctMap['2020'], branchId, deptId, fromCents(valCents)]
        );
      }
    }

    // 30 Sales Orders
    for (let i = 0; i < 30; i++) {
      const branchId = i % 2 === 0 ? b1 : b2;
      const whId = i % 2 === 0 ? w1 : w2;
      const creator = i % 2 === 0 ? userMap['sales1@acme.local'] : userMap['sales2@acme.local'];
      const itemId = itemIds[i % itemIds.length];
      const qty = 5;
      const price = 45;
      const tot = fromCents(toCents(qty * price));
      const status = i < 10 ? 'DRAFT' : i < 25 ? 'CONFIRMED' : 'CANCELLED';
      const soId = (await client.query<{ id: string }>(
        `INSERT INTO sales_orders (org_id, so_number, customer_id, branch_id, warehouse_id, order_date, status, subtotal, tax_total, total_amount, created_by)
         VALUES ($1, $2, $3, $4, $5, '2026-12-02', $6, $7, '0.00', $7, $8) RETURNING id`,
        [org1Id, `SO-${String(i + 1).padStart(5, '0')}`, customerIds[i % customerIds.length], branchId, whId, status, tot, creator]
      )).rows[0].id;
      await client.query(
        `INSERT INTO so_lines (org_id, so_id, line_no, item_id, qty_ordered, unit_price, tax_code_id, line_total)
         VALUES ($1, $2, 1, $3, '5.000', '45.0000', $4, $5)`,
        [org1Id, soId, itemId, taxIds[0], tot]
      );
    }

    // 2 Integration Connections
    await client.query(
      `INSERT INTO integration_connections (org_id, provider, name, status, config_enc, last_success_at) VALUES
       ($1, 'mock_vendor_api', 'Vendor EDI Gateway (MOCK)', 'ACTIVE', $2, now()),
       ($1, 'email_smtp', 'Mailpit SMTP Sandbox', 'ACTIVE', $3, now())`,
      [org1Id, encryptSecret(JSON.stringify({ endpoint: 'mock://vendor-api', timeoutMs: 3000 })), encryptSecret(JSON.stringify({ host: 'mailpit', port: 1025 }))]
    );
  });

  // Org 2 minimal (for tenant isolation tests)
  await withOrgTx(org2Id, async (client) => {
    const b = (await client.query<{ id: string }>(`INSERT INTO branches (org_id, code, name) VALUES ($1, 'B1', 'Beacon Main') RETURNING id`, [org2Id])).rows[0].id;
    const d = (await client.query<{ id: string }>(`INSERT INTO departments (org_id, code, name) VALUES ($1, 'OPS', 'Operations') RETURNING id`, [org2Id])).rows[0].id;
    const w = (await client.query<{ id: string }>(`INSERT INTO warehouses (org_id, branch_id, code, name) VALUES ($1, $2, 'WH-1', 'Beacon Warehouse') RETURNING id`, [org2Id, b])).rows[0].id;
    const uAdmin = (await client.query<{ id: string }>(
      `INSERT INTO users (org_id, email, full_name, password_hash, role, approval_limit) VALUES ($1, 'admin@beacon.local', 'Beacon Admin', $2, 'erp_admin', '0.00') RETURNING id`,
      [org2Id, passwordHash]
    )).rows[0].id;
    const uFin = (await client.query<{ id: string }>(
      `INSERT INTO users (org_id, email, full_name, password_hash, role, approval_limit) VALUES ($1, 'fin@beacon.local', 'Beacon Finance', $2, 'finance_officer', '50000.00') RETURNING id`,
      [org2Id, passwordHash]
    )).rows[0].id;
    await client.query(`INSERT INTO scope_grants (org_id, user_id, scope_type, scope_id) VALUES ($1, $2, 'ORG', $1), ($1, $3, 'ORG', $1)`, [org2Id, uAdmin, uFin]);
    await client.query(`INSERT INTO vendors (org_id, code, name, tax_id) VALUES ($1, 'V-001', 'Beacon Vendor', 'US-TAX-999999')`, [org2Id]);
    await client.query(`INSERT INTO accounts (org_id, code, name, account_type, is_postable, is_control_account, control_kind) VALUES ($1, '1010', 'Beacon Cash', 'ASSET', true, true, 'BANK')`, [org2Id]);
    await client.query(`INSERT INTO fiscal_periods (org_id, name, start_date, end_date, status) VALUES ($1, '2026-12', '2026-12-01', '2026-12-31', 'OPEN')`, [org2Id]);
    await client.query(`INSERT INTO tax_codes (org_id, code, name, rate) VALUES ($1, 'VAT0', 'Zero', '0.0000')`, [org2Id]);
    void d;
    void w;
  });

  console.log('Database seeded successfully.');
  if (large) {
    await seedLarge(org1Id);
  }
}

async function seedLarge(orgId: string): Promise<void> {
  console.log('Seeding large dataset (100k journal lines + 50k stock movements)...');
  await withOrgTx(orgId, async (client) => {
    const periodId = (await client.query<{ id: string }>(`SELECT id FROM fiscal_periods WHERE org_id = $1 AND status = 'OPEN' LIMIT 1`, [orgId])).rows[0].id;
    const userId = (await client.query<{ id: string }>(`SELECT id FROM users WHERE org_id = $1 AND role = 'finance_officer' LIMIT 1`, [orgId])).rows[0].id;
    const cashId = (await client.query<{ id: string }>(`SELECT id FROM accounts WHERE org_id = $1 AND code = '1010'`, [orgId])).rows[0].id;
    const expId = (await client.query<{ id: string }>(`SELECT id FROM accounts WHERE org_id = $1 AND code = '6030'`, [orgId])).rows[0].id;
    const itemId = (await client.query<{ id: string }>(`SELECT id FROM items WHERE org_id = $1 LIMIT 1`, [orgId])).rows[0].id;
    const whId = (await client.query<{ id: string }>(`SELECT id FROM warehouses WHERE org_id = $1 LIMIT 1`, [orgId])).rows[0].id;

    // 50,000 journal entries x 2 lines = 100,000 journal lines
    await client.query(
      `WITH nums AS (SELECT generate_series(1, 50000) AS n),
       ins_je AS (
         INSERT INTO journal_entries (org_id, entry_number, entry_date, period_id, status, description, source_type, created_by, posted_by, posted_at)
         SELECT $1, 'JE-PERF-' || n, '2026-12-02', $2, 'POSTED', 'Perf benchmark entry ' || n, 'PERF', $3, $3, now()
         FROM nums RETURNING id
       )
       INSERT INTO journal_lines (org_id, journal_entry_id, line_no, account_id, debit, credit)
       SELECT $1, id, 1, $4, '10.00', '0.00' FROM ins_je
       UNION ALL
       SELECT $1, id, 2, $5, '0.00', '10.00' FROM ins_je`,
      [orgId, periodId, userId, expId, cashId]
    );

    // 50,000 stock movements
    await client.query(
      `INSERT INTO stock_movements (org_id, item_id, warehouse_id, qty, unit_cost, value, source_type, source_id, line_id, movement_kind, created_by)
       SELECT $1, $2, $3, '1.000', '10.0000', '10.00', 'PERF', gen_random_uuid(), gen_random_uuid(), 'RECEIPT', $4
       FROM generate_series(1, 50000)`,
      [orgId, itemId, whId, userId]
    );
  });
  console.log('Large seed complete.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const large = process.argv.includes('--large');
  seedDatabase(large)
    .then(() => ownerPool.end())
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
