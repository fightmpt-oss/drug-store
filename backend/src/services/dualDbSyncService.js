// dualDbSyncService.js — ระบบฐานข้อมูลคู่ (SQLite + MySQL `drugstore_data`) & ซิงก์หลายเครื่อง
// เลียนแบบสถาปัตยกรรมจาก Dashboard Takwang (pcd_mysql_sync_service.py + backup_restore_service.py):
//   1. SQLite (`backup/drugstore.db` หรือโฟลเดอร์ `backupDir` ที่ตั้งไว้) ใช้ `node:sqlite` (DatabaseSync) ในตัว Node 24
//      - ไม่ต้องลงไลบรารี npm เพิ่ม ทำให้ Cloud Auto-Update ทำงานได้ทันทีโดยไม่ต้องลงตัวติดตั้ง .exe ใหม่
//   2. MySQL กลาง (`drugstore_data`) บนเซิร์ฟเวอร์เดียวกับ `jhcisdb`
//      - ไม่แก้ไขหรือเขียนทับ `jhcisdb` เด็ดขาด (jhcisdb คงสถานะ Read-Only 100%)
//      - มองเห็นและ Backup/Restore ผ่าน MySQL Administrator / Navicat / HeidiSQL ได้เหมือน jhcisdb
//      - ใช้ SHA-256 `sync_key` CHAR(64) กันข้อมูลซ้ำ + ซิงก์ 2 ทิศทางระหว่างหลายเครื่อง Client
//   3. โฟลเดอร์สำรองมองเห็นได้ชัดเจน `backup/Auto_Daily/` (เก็บ 14 วัน) และ `backup/Manual/`
//      - เก็บไฟล์ `.db` (SQLite), `drugstore_data_*.sql` (MySQL SQL dump) และ `FILE_LIST_*.txt`

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const mysql = require('mysql2/promise');

let DatabaseSync = null;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch (e) {
  DatabaseSync = null;
}

const MYSQL_DB_NAME = 'drugstore_data';
const AUTO_DAILY_KEEP_DAYS = 14;
const AUTO_SYNC_INTERVAL_SEC = 60;

// 11 ตารางครอบคลุมข้อมูลทั้งหมดที่บันทึกและนำเข้าในระบบคลังยา รพ.สต.
const TABLE_SPECS = [
  {
    table: 'ds_receipts',
    label: 'ใบรับยา (หัวใบ Excel/PDF/คีย์เอง)',
    scope: 'receipts',
    nkCols: ['receiveno'],
    cols: [
      ['receiveno', 'TEXT', 'VARCHAR(128) NOT NULL'],
      ['receivedate', 'TEXT', "VARCHAR(20) DEFAULT ''"],
      ['supplier', 'TEXT', 'TEXT'],
      ['receiver', 'TEXT', 'TEXT'],
      ['note', 'TEXT', 'LONGTEXT'],
      ['source_file', 'TEXT', 'TEXT'],
      ['source_type', 'TEXT', "VARCHAR(32) DEFAULT 'excel'"],
      ['created_by', 'TEXT', "VARCHAR(191) DEFAULT ''"],
      ['created_at', 'TEXT', "VARCHAR(40) DEFAULT ''"],
      ['items_count', 'INTEGER', 'INT DEFAULT 0'],
      ['items_json', 'TEXT', 'LONGTEXT'],
      ['updated_at', 'TEXT', "VARCHAR(40) DEFAULT ''"]
    ]
  },
  {
    table: 'ds_receipt_items',
    label: 'รายการยาในใบรับยา (รายแถว)',
    scope: 'receipts',
    nkCols: ['receiveno', 'line_no'],
    cols: [
      ['receiveno', 'TEXT', 'VARCHAR(128) NOT NULL'],
      ['line_no', 'INTEGER', 'INT NOT NULL'],
      ['drugcode', 'TEXT', "VARCHAR(64) NOT NULL DEFAULT ''"],
      ['drugname', 'TEXT', 'TEXT'],
      ['hosdrugcode', 'TEXT', "VARCHAR(64) DEFAULT ''"],
      ['tmtid', 'TEXT', "VARCHAR(64) DEFAULT ''"],
      ['lotno', 'TEXT', "VARCHAR(128) DEFAULT ''"],
      ['dateexpire', 'TEXT', 'VARCHAR(20) DEFAULT NULL'],
      ['amount', 'REAL', 'DOUBLE DEFAULT 0'],
      ['unit_type', 'TEXT', "VARCHAR(24) DEFAULT 'dispense'"],
      ['pack_size', 'REAL', 'DOUBLE DEFAULT NULL'],
      ['issued_qty', 'REAL', 'DOUBLE DEFAULT NULL'],
      ['count_by_pack', 'INTEGER', 'INT DEFAULT 0'],
      ['is_local_only', 'INTEGER', 'INT DEFAULT 0'],
      ['local_unit', 'TEXT', "VARCHAR(64) DEFAULT ''"],
      ['is_dual_unit', 'INTEGER', 'INT DEFAULT 0'],
      ['conversion_factor', 'REAL', 'DOUBLE DEFAULT 1'],
      ['main_store_unit', 'TEXT', "VARCHAR(64) DEFAULT ''"],
      ['counter_unit', 'TEXT', "VARCHAR(64) DEFAULT ''"],
      ['costprice', 'REAL', 'DOUBLE DEFAULT 0'],
      ['match_type', 'TEXT', "VARCHAR(64) DEFAULT ''"],
      ['confidence', 'REAL', 'DOUBLE DEFAULT 0']
    ]
  },
  {
    table: 'ds_stock_counts',
    label: 'ยอดตรวจนับยกมา (รายตัว)',
    scope: 'stock_counts',
    nkCols: ['drugcode'],
    cols: [
      ['drugcode', 'TEXT', 'VARCHAR(64) NOT NULL'],
      ['drugname', 'TEXT', 'TEXT'],
      ['total_amount', 'REAL', 'DOUBLE DEFAULT 0'],
      ['count_date', 'TEXT', "VARCHAR(20) DEFAULT ''"],
      ['counted_by', 'TEXT', 'TEXT'],
      ['remark', 'TEXT', 'LONGTEXT'],
      ['lots_json', 'TEXT', 'LONGTEXT'],
      ['updated_by', 'TEXT', "VARCHAR(191) DEFAULT ''"],
      ['updated_at', 'TEXT', "VARCHAR(40) DEFAULT ''"]
    ]
  },
  {
    table: 'ds_stock_count_lots',
    label: 'รายละเอียด Lot/Exp ยอดยกมา',
    scope: 'stock_counts',
    nkCols: ['drugcode', 'lot_idx'],
    cols: [
      ['drugcode', 'TEXT', 'VARCHAR(64) NOT NULL'],
      ['lot_idx', 'INTEGER', 'INT NOT NULL'],
      ['lotno', 'TEXT', "VARCHAR(128) DEFAULT ''"],
      ['dateexpire', 'TEXT', "VARCHAR(20) DEFAULT ''"],
      ['amount', 'REAL', 'DOUBLE DEFAULT 0'],
      ['costprice', 'REAL', 'DOUBLE DEFAULT 0'],
      ['remark', 'TEXT', 'TEXT'],
      ['count_date', 'TEXT', "VARCHAR(20) DEFAULT ''"],
      ['updated_at', 'TEXT', "VARCHAR(40) DEFAULT ''"]
    ]
  },
  {
    table: 'ds_substock_transfers',
    label: 'ประวัติเบิกคลังในไปเคาน์เตอร์ (QR)',
    scope: 'substock_transfers',
    nkCols: ['transfer_id'],
    cols: [
      ['transfer_id', 'TEXT', 'VARCHAR(128) NOT NULL'],
      ['transfer_no', 'TEXT', "VARCHAR(128) DEFAULT ''"],
      ['transfer_date', 'TEXT', "VARCHAR(20) DEFAULT ''"],
      ['transfer_time', 'TEXT', "VARCHAR(20) DEFAULT ''"],
      ['drugcode', 'TEXT', "VARCHAR(64) NOT NULL DEFAULT ''"],
      ['drugname', 'TEXT', 'TEXT'],
      ['hosdrugcode', 'TEXT', "VARCHAR(64) DEFAULT ''"],
      ['hospital_drug_name', 'TEXT', 'TEXT'],
      ['lotno', 'TEXT', "VARCHAR(128) DEFAULT ''"],
      ['dateexpire', 'TEXT', 'VARCHAR(20) DEFAULT NULL'],
      ['amount', 'REAL', 'DOUBLE DEFAULT 0'],
      ['conversion_factor', 'REAL', 'DOUBLE DEFAULT 1'],
      ['counter_yield', 'REAL', 'DOUBLE DEFAULT 0'],
      ['main_store_unit', 'TEXT', "VARCHAR(64) DEFAULT ''"],
      ['counter_unit', 'TEXT', "VARCHAR(64) DEFAULT ''"],
      ['dispensed_by', 'TEXT', "VARCHAR(191) DEFAULT ''"],
      ['note', 'TEXT', 'LONGTEXT'],
      ['exclude_same_day_dispense', 'INTEGER', 'INT DEFAULT 0'],
      ['bottle_closed', 'INTEGER', 'INT DEFAULT 0'],
      ['bottle_closed_at', 'TEXT', 'VARCHAR(20) DEFAULT NULL'],
      ['bottle_closed_by', 'TEXT', "VARCHAR(191) DEFAULT ''"],
      ['bottle_close_reason', 'TEXT', 'TEXT'],
      ['created_at', 'TEXT', "VARCHAR(40) DEFAULT ''"]
    ]
  },
  {
    table: 'ds_adjustments',
    label: 'รายการปรับปรุง/ตัดจำหน่าย/โอน/คืน',
    scope: 'adjustments',
    nkCols: ['adjustment_id'],
    cols: [
      ['adjustment_id', 'TEXT', 'VARCHAR(128) NOT NULL'],
      ['adj_date', 'TEXT', "VARCHAR(20) DEFAULT ''"],
      ['drugcode', 'TEXT', "VARCHAR(64) NOT NULL DEFAULT ''"],
      ['drugname', 'TEXT', 'TEXT'],
      ['category', 'TEXT', "VARCHAR(64) DEFAULT ''"],
      ['category_label', 'TEXT', "VARCHAR(191) DEFAULT ''"],
      ['direction', 'TEXT', "VARCHAR(16) DEFAULT 'out'"],
      ['quantity', 'REAL', 'DOUBLE DEFAULT 0'],
      ['lotno', 'TEXT', "VARCHAR(128) DEFAULT ''"],
      ['dateexpire', 'TEXT', 'VARCHAR(20) DEFAULT NULL'],
      ['doc_no', 'TEXT', "VARCHAR(128) DEFAULT ''"],
      ['reason', 'TEXT', 'LONGTEXT'],
      ['created_by', 'TEXT', "VARCHAR(191) DEFAULT ''"],
      ['created_at', 'TEXT', "VARCHAR(40) DEFAULT ''"]
    ]
  },
  {
    table: 'ds_drug_settings',
    label: 'ตั้งค่ายาเฉพาะ (Min/Max/Dual/BUD)',
    scope: 'drug_settings',
    nkCols: ['drugcode'],
    cols: [
      ['drugcode', 'TEXT', 'VARCHAR(64) NOT NULL'],
      ['min_stock', 'REAL', 'DOUBLE DEFAULT NULL'],
      ['max_stock', 'REAL', 'DOUBLE DEFAULT NULL'],
      ['is_dual_unit', 'INTEGER', 'INT DEFAULT 0'],
      ['conversion_factor', 'REAL', 'DOUBLE DEFAULT 1'],
      ['main_store_unit', 'TEXT', "VARCHAR(64) DEFAULT ''"],
      ['counter_unit', 'TEXT', "VARCHAR(64) DEFAULT ''"],
      ['is_floor_stock', 'INTEGER', 'INT DEFAULT 0'],
      ['bud_days', 'INTEGER', 'INT DEFAULT NULL'],
      ['settings_json', 'TEXT', 'LONGTEXT'],
      ['updated_by', 'TEXT', "VARCHAR(191) DEFAULT ''"],
      ['updated_at', 'TEXT', "VARCHAR(40) DEFAULT ''"]
    ]
  },
  {
    table: 'ds_drug_mappings',
    label: 'ตารางจับคู่รหัสยา รพ. ↔ JHCIS',
    scope: 'mappings',
    nkCols: ['mapping_key'],
    cols: [
      ['mapping_key', 'TEXT', 'VARCHAR(255) NOT NULL'],
      ['mapping_id', 'TEXT', "VARCHAR(128) DEFAULT ''"],
      ['pcucode', 'TEXT', "VARCHAR(32) DEFAULT ''"],
      ['hosdrugcode', 'TEXT', "VARCHAR(64) DEFAULT ''"],
      ['hospital_drug_name', 'TEXT', 'TEXT'],
      ['jhcisdrugcode', 'TEXT', "VARCHAR(64) DEFAULT ''"],
      ['jhcisdrugname', 'TEXT', 'TEXT'],
      ['mapping_json', 'TEXT', 'LONGTEXT'],
      ['updated_at', 'TEXT', "VARCHAR(40) DEFAULT ''"]
    ]
  },
  {
    table: 'ds_fiscal_years',
    label: 'ปีงบประมาณและยอดยกข้ามปี',
    scope: 'fiscal_years',
    nkCols: ['fy'],
    cols: [
      ['fy', 'INTEGER', 'INT NOT NULL'],
      ['is_active', 'INTEGER', 'INT DEFAULT 0'],
      ['start_date', 'TEXT', "VARCHAR(20) DEFAULT ''"],
      ['end_date', 'TEXT', "VARCHAR(20) DEFAULT ''"],
      ['note', 'TEXT', 'LONGTEXT'],
      ['record_json', 'TEXT', 'LONGTEXT'],
      ['updated_at', 'TEXT', "VARCHAR(40) DEFAULT ''"]
    ]
  },
  {
    table: 'ds_stock_counts_audit',
    label: 'ประวัติแก้ไขยอดตรวจนับสต็อก',
    scope: 'stock_counts_audit',
    nkCols: ['audit_key'],
    cols: [
      ['audit_key', 'TEXT', 'VARCHAR(191) NOT NULL'],
      ['ts', 'TEXT', "VARCHAR(40) DEFAULT ''"],
      ['actor', 'TEXT', "VARCHAR(191) DEFAULT ''"],
      ['drugcode', 'TEXT', "VARCHAR(64) DEFAULT ''"],
      ['action', 'TEXT', "VARCHAR(64) DEFAULT ''"],
      ['old_total', 'REAL', 'DOUBLE DEFAULT NULL'],
      ['new_total', 'REAL', 'DOUBLE DEFAULT NULL'],
      ['payload_json', 'TEXT', 'LONGTEXT']
    ]
  },
  {
    table: 'ds_mfa_users',
    label: 'ข้อมูลผูก 2FA ของเจ้าหน้าที่',
    scope: 'mfa_users',
    nkCols: ['username'],
    cols: [
      ['username', 'TEXT', 'VARCHAR(128) NOT NULL'],
      ['enabled', 'INTEGER', 'INT DEFAULT 0'],
      ['enrolled_at', 'TEXT', "VARCHAR(40) DEFAULT ''"],
      ['payload_json', 'TEXT', 'LONGTEXT'],
      ['updated_at', 'TEXT', "VARCHAR(40) DEFAULT ''"]
    ]
  }
];

const README_BACKUP_THAI = [
  '========================================================================',
  '  โฟลเดอร์สำรองข้อมูล (Backup) — ระบบบริหารคลังยา รพ.สต. (JHCIS Drug Store)',
  '========================================================================',
  '',
  'โครงสร้างโฟลเดอร์:',
  '  1. drugstore.db  — ฐานข้อมูล SQLite หลัก (เปิดดูด้วย DB Browser for SQLite ได้ทันที)',
  '  2. Auto_Daily\\   — สำรองอัตโนมัติวันละ 1 ครั้ง (เก็บย้อนหลังอัตโนมัติ 14 วัน)',
  '  3. Manual\\       — สำรองเมื่อกดปุ่ม "สำรองชุด (.db + .sql + รายการไฟล์) ทันที"',
  '',
  'ไฟล์ที่อยู่ในแต่ละรอบการสำรอง:',
  '  - DrugStore_*.db        : ฐานข้อมูล SQLite ครบทั้ง 11 ตาราง',
  '  - drugstore_data_*.sql  : ไฟล์สำรองฐานข้อมูล MySQL (`drugstore_data`) สำหรับ Restore ผ่าน',
  '                            MySQL Administrator / Navicat / HeidiSQL ได้เหมือน jhcisdb',
  '  - FILE_LIST_*.txt       : รายการไฟล์และจำนวนแถวข้อมูลในแต่ละตาราง (เปิดอ่านด้วย Notepad ได้)',
  '',
  'ฐานข้อมูลกลาง MySQL:',
  '  ข้อมูลสำคัญทั้งหมดที่บันทึกและนำเข้า (ใบรับยา Excel/PDF, ยอดยกมา, เบิกคลังใน QR,',
  '  ปรับปรุงยอด, ตั้งค่ายา, จับคู่รหัสยา, ปีงบประมาณ, 2FA) จะถูกซิงก์เก็บคู่ขนานไว้ใน',
  '  ฐานข้อมูล MySQL ชื่อ `drugstore_data` คู่กับ `jhcisdb` (ไม่แก้ไข `jhcisdb` เด็ดขาด)',
  '  รองรับหลายเครื่อง Client บันทึกและเห็นข้อมูลตรงกันแบบ 2 ทิศทางอัตโนมัติ'
].join('\r\n');

const _syncState = {
  lastSqliteSyncAt: '',
  lastMysqlSyncAt: '',
  lastMysqlPullAt: '',
  lastError: '',
  mysqlAvailable: null
};

let _lastLocalWriteMs = 0;
let _syncRunning = false;
const _debounceTimers = new Map();
const _pendingDeleteFlags = new Map();

function nowIso() {
  return new Date().toISOString();
}

function formatNowLocal() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatStamp(isDaily) {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  const ymd = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  if (isDaily) return ymd;
  return `${ymd}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function computeSyncKey(row, nkCols) {
  const raw = nkCols.map(c => (row[c] !== undefined && row[c] !== null ? String(row[c]).trim() : '')).join('||');
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

function safeJsonParse(raw, fallback) {
  try {
    if (typeof raw !== 'string' || !raw.trim()) return fallback;
    return JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

function getSourceHost() {
  try {
    return os.hostname().slice(0, 120);
  } catch (e) {
    return 'unknown';
  }
}

function getBackupDir() {
  const backupService = require('./backupService');
  return backupService.getBackupDir();
}

function getSqliteDbPath(overrideDir = null) {
  const dir = overrideDir ? path.resolve(overrideDir) : getBackupDir();
  return path.join(dir, 'drugstore.db');
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function toSqlVal(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}

function openSqlite(dbPath = getSqliteDbPath()) {
  if (!DatabaseSync) {
    throw new Error('Node.js รุ่นนี้ไม่รองรับ node:sqlite (ต้องใช้ Node.js 22.5+ หรือ 24+)');
  }
  ensureDir(path.dirname(dbPath));
  const conn = new DatabaseSync(dbPath);
  conn.exec('PRAGMA journal_mode = WAL;');
  conn.exec('PRAGMA synchronous = NORMAL;');
  conn.exec('CREATE TABLE IF NOT EXISTS _ds_sync_meta (k TEXT PRIMARY KEY, v TEXT);');
  for (const spec of TABLE_SPECS) {
    const defs = ['"sync_key" TEXT PRIMARY KEY'];
    for (const [col, stype] of spec.cols) {
      defs.push(`"${col}" ${stype}`);
    }
    defs.push('"synced_at" TEXT');
    conn.exec(`CREATE TABLE IF NOT EXISTS "${spec.table}" (${defs.join(', ')});`);
  }
  return conn;
}

function makeMappingKey(m) {
  if (!m || typeof m !== 'object') return '';
  if (m.id) return String(m.id).trim();
  return `${String(m.pcucode || '').trim()}||${String(m.hosdrugcode || '').trim()}||${String(m.hospitalDrugName || '').trim()}||${String(m.jhcisdrugcode || '').trim()}`;
}

function makeAuditKey(entry, idx) {
  if (!entry || typeof entry !== 'object') return `idx_${idx}`;
  const raw = `${entry.ts || ''}|${entry.by || ''}|${entry.drugcode || ''}|${entry.action || ''}|${entry.oldTotal ?? ''}|${entry.newTotal ?? ''}|${idx}`;
  return crypto.createHash('sha1').update(raw, 'utf8').digest('hex');
}

function extractRowsFromLocalStores(scopes = null) {
  const scopeSet = Array.isArray(scopes) && scopes.length > 0 ? new Set(scopes) : null;
  const need = s => !scopeSet || scopeSet.has(s);
  const out = {};

  const localStore = require('./localStore');

  if (need('receipts')) {
    const receipts = localStore.receiptsStore.get() || [];
    const rRows = [];
    const riRows = [];
    for (const r of receipts) {
      if (!r || !r.receiveno) continue;
      const items = Array.isArray(r.items) ? r.items : [];
      rRows.push({
        receiveno: String(r.receiveno),
        receivedate: r.receivedate ? String(r.receivedate) : '',
        supplier: r.supplier ? String(r.supplier) : '',
        receiver: r.receiver ? String(r.receiver) : '',
        note: r.note ? String(r.note) : '',
        source_file: r.sourceFile ? String(r.sourceFile) : '',
        source_type: r.sourceType ? String(r.sourceType) : 'excel',
        created_by: r.createdBy ? String(r.createdBy) : '',
        created_at: r.createdAt ? String(r.createdAt) : '',
        items_count: items.length,
        items_json: JSON.stringify(items),
        updated_at: r.updatedAt || r.createdAt || ''
      });
      items.forEach((it, idx) => {
        const lineNo = Number(it.line) > 0 ? Number(it.line) : (idx + 1);
        riRows.push({
          receiveno: String(r.receiveno),
          line_no: lineNo,
          drugcode: String(it.drugcode || ''),
          drugname: String(it.drugname || ''),
          hosdrugcode: String(it.hosdrugcode || ''),
          tmtid: String(it.tmtid || ''),
          lotno: String(it.lotno || ''),
          dateexpire: it.dateexpire ? String(it.dateexpire) : null,
          amount: Number(it.amount) || 0,
          unit_type: String(it.unitType || 'dispense'),
          pack_size: it.packSize !== undefined && it.packSize !== null ? Number(it.packSize) : null,
          issued_qty: it.issuedQty !== undefined && it.issuedQty !== null ? Number(it.issuedQty) : null,
          count_by_pack: it.countByPack ? 1 : 0,
          is_local_only: it.isLocalOnly ? 1 : 0,
          local_unit: String(it.localUnit || ''),
          is_dual_unit: it.isDualUnit ? 1 : 0,
          conversion_factor: Number(it.conversionFactor) > 0 ? Number(it.conversionFactor) : 1,
          main_store_unit: String(it.mainStoreUnit || ''),
          counter_unit: String(it.counterUnit || ''),
          costprice: Number(it.costprice) || 0,
          match_type: String(it.matchType || ''),
          confidence: Number(it.confidence) || 0
        });
      });
    }
    out.ds_receipts = rRows;
    out.ds_receipt_items = riRows;
  }

  if (need('stock_counts')) {
    const counts = localStore.getStockCounts() || {};
    const cRows = [];
    const lotRows = [];
    for (const [code, rec] of Object.entries(counts)) {
      if (!rec || typeof rec !== 'object') continue;
      const lots = Array.isArray(rec.lots) ? rec.lots : [];
      cRows.push({
        drugcode: String(rec.drugcode || code),
        drugname: String(rec.drugname || ''),
        total_amount: Number(rec.totalAmount) || 0,
        count_date: rec.countDate ? String(rec.countDate) : '',
        counted_by: rec.countedBy ? String(rec.countedBy) : '',
        remark: rec.remark ? String(rec.remark) : '',
        lots_json: JSON.stringify(lots),
        updated_by: rec.updatedBy ? String(rec.updatedBy) : '',
        updated_at: rec.updatedAt ? String(rec.updatedAt) : ''
      });
      lots.forEach((l, idx) => {
        lotRows.push({
          drugcode: String(rec.drugcode || code),
          lot_idx: idx,
          lotno: l.lotno ? String(l.lotno) : '',
          dateexpire: l.dateexpire ? String(l.dateexpire) : '',
          amount: Number(l.amount) || 0,
          costprice: Number(l.costprice) || 0,
          remark: l.remark ? String(l.remark) : '',
          count_date: rec.countDate ? String(rec.countDate) : '',
          updated_at: rec.updatedAt ? String(rec.updatedAt) : ''
        });
      });
    }
    out.ds_stock_counts = cRows;
    out.ds_stock_count_lots = lotRows;
  }

  if (need('substock_transfers')) {
    const transfers = localStore.substockTransfersStore.get() || [];
    out.ds_substock_transfers = transfers
      .filter(t => t && (t.id || t.transferNo))
      .map(t => ({
        transfer_id: String(t.id || t.transferNo),
        transfer_no: String(t.transferNo || ''),
        transfer_date: String(t.date || ''),
        transfer_time: String(t.time || ''),
        drugcode: String(t.drugcode || ''),
        drugname: String(t.drugname || ''),
        hosdrugcode: String(t.hosdrugcode || ''),
        hospital_drug_name: String(t.hospitalDrugName || ''),
        lotno: String(t.lotno || ''),
        dateexpire: t.dateexpire ? String(t.dateexpire) : null,
        amount: Number(t.amount) || 0,
        conversion_factor: Number(t.conversionFactor) > 0 ? Number(t.conversionFactor) : 1,
        counter_yield: Number(t.counterYield) || 0,
        main_store_unit: String(t.mainStoreUnit || ''),
        counter_unit: String(t.counterUnit || ''),
        dispensed_by: String(t.dispensedBy || ''),
        note: String(t.note || ''),
        exclude_same_day_dispense: t.excludeSameDayDispense ? 1 : 0,
        bottle_closed: t.bottleClosed ? 1 : 0,
        bottle_closed_at: t.bottleClosedAt ? String(t.bottleClosedAt) : null,
        bottle_closed_by: String(t.bottleClosedBy || ''),
        bottle_close_reason: String(t.bottleCloseReason || ''),
        created_at: String(t.createdAt || '')
      }));
  }

  if (need('adjustments')) {
    const adjs = localStore.adjustmentsStore.get() || [];
    out.ds_adjustments = adjs
      .filter(a => a && a.id)
      .map(a => ({
        adjustment_id: String(a.id),
        adj_date: String(a.date || ''),
        drugcode: String(a.drugcode || ''),
        drugname: String(a.drugname || ''),
        category: String(a.category || ''),
        category_label: String(a.categoryLabel || ''),
        direction: String(a.direction || 'out'),
        quantity: Number(a.quantity) || 0,
        lotno: String(a.lotno || ''),
        dateexpire: a.dateexpire ? String(a.dateexpire) : null,
        doc_no: String(a.docNo || ''),
        reason: String(a.reason || ''),
        created_by: String(a.createdBy || ''),
        created_at: String(a.createdAt || '')
      }));
  }

  if (need('drug_settings')) {
    const settingsMap = localStore.drugSettingsStore.get() || {};
    out.ds_drug_settings = Object.entries(settingsMap)
      .filter(([, v]) => v && typeof v === 'object')
      .map(([code, s]) => ({
        drugcode: String(s.drugcode || code),
        min_stock: s.minStock !== undefined && s.minStock !== '' && s.minStock !== null ? Number(s.minStock) : null,
        max_stock: s.maxStock !== undefined && s.maxStock !== '' && s.maxStock !== null ? Number(s.maxStock) : null,
        is_dual_unit: s.isDualUnit ? 1 : 0,
        conversion_factor: Number(s.conversionFactor) > 0 ? Number(s.conversionFactor) : 1,
        main_store_unit: String(s.mainStoreUnit || ''),
        counter_unit: String(s.counterUnit || ''),
        is_floor_stock: s.isFloorStock ? 1 : 0,
        bud_days: s.budDays !== undefined && s.budDays !== '' && s.budDays !== null ? Number(s.budDays) : null,
        settings_json: JSON.stringify(s),
        updated_by: String(s.updatedBy || ''),
        updated_at: String(s.updatedAt || '')
      }));
  }

  if (need('mappings')) {
    const db = require('../config/db');
    const mappings = Array.isArray(db.memoryStore?.drugMappings) ? db.memoryStore.drugMappings : [];
    const seen = new Set();
    const mRows = [];
    for (const m of mappings) {
      const key = makeMappingKey(m);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      mRows.push({
        mapping_key: key.slice(0, 255),
        mapping_id: String(m.id || ''),
        pcucode: String(m.pcucode || ''),
        hosdrugcode: String(m.hosdrugcode || ''),
        hospital_drug_name: String(m.hospitalDrugName || ''),
        jhcisdrugcode: String(m.jhcisdrugcode || ''),
        jhcisdrugname: String(m.jhcisdrugname || ''),
        mapping_json: JSON.stringify(m),
        updated_at: String(m.updatedAt || '')
      });
    }
    out.ds_drug_mappings = mRows;
  }

  if (need('fiscal_years')) {
    const fyData = localStore.getFiscalYearsData() || { activeFy: null, years: {} };
    const activeFy = Number(fyData.activeFy) || 0;
    const years = fyData.years && typeof fyData.years === 'object' ? fyData.years : {};
    out.ds_fiscal_years = Object.entries(years)
      .filter(([k, v]) => Number(k) > 0 && v && typeof v === 'object')
      .map(([k, rec]) => {
        const fyNum = Number(rec.fy || k);
        return {
          fy: fyNum,
          is_active: fyNum === activeFy ? 1 : 0,
          start_date: String(rec.startDate || ''),
          end_date: String(rec.endDate || ''),
          note: String(rec.note || ''),
          record_json: JSON.stringify(rec),
          updated_at: String(rec.updatedAt || '')
        };
      });
  }

  if (need('stock_counts_audit')) {
    const history = localStore.getCountAudit(5000).slice().reverse();
    out.ds_stock_counts_audit = history.map((entry, idx) => ({
      audit_key: makeAuditKey(entry, idx),
      ts: String(entry.ts || ''),
      actor: String(entry.by || ''),
      drugcode: String(entry.drugcode || ''),
      action: String(entry.action || 'COUNT'),
      old_total: entry.oldTotal !== undefined && entry.oldTotal !== null ? Number(entry.oldTotal) : null,
      new_total: entry.newTotal !== undefined && entry.newTotal !== null ? Number(entry.newTotal) : null,
      payload_json: JSON.stringify(entry)
    }));
  }

  if (need('mfa_users')) {
    const mfaService = require('./mfaService');
    const allMfa = mfaService.getAllMfaUsers() || {};
    out.ds_mfa_users = Object.entries(allMfa)
      .filter(([u, v]) => u && v && typeof v === 'object')
      .map(([username, rec]) => ({
        username: String(username),
        enabled: rec.enabled ? 1 : 0,
        enrolled_at: String(rec.enrolledAt || ''),
        payload_json: JSON.stringify(rec),
        updated_at: String(rec.updatedAt || rec.enrolledAt || '')
      }));
  }

  return out;
}

function isNewerTs(incoming, existing) {
  if (!incoming) return false;
  if (!existing) return true;
  return String(incoming) > String(existing);
}

function applyRowsToLocalStores(tableRowsMap, { overwriteExisting = false } = {}) {
  const localStore = require('./localStore');
  const db = require('../config/db');
  const mfaService = require('./mfaService');

  let inserted = 0;
  let updated = 0;
  let changed = false;

  // 1. Receipts
  if (Array.isArray(tableRowsMap.ds_receipts) && tableRowsMap.ds_receipts.length > 0) {
    const current = (localStore.receiptsStore.get() || []).slice();
    const byNo = new Map(current.map((r, i) => [String(r.receiveno), i]));
    let dirty = false;
    for (const row of tableRowsMap.ds_receipts) {
      const no = String(row.receiveno || '').trim();
      if (!no) continue;
      const items = safeJsonParse(row.items_json, []);
      const obj = {
        receiveno: no,
        receivedate: row.receivedate || '',
        supplier: row.supplier || '',
        receiver: row.receiver || '',
        note: row.note || '',
        sourceFile: row.source_file || '',
        sourceType: row.source_type || 'excel',
        createdBy: row.created_by || '',
        createdAt: row.created_at || row.updated_at || nowIso(),
        updatedAt: row.updated_at || row.created_at || '',
        items: Array.isArray(items) ? items : []
      };
      if (byNo.has(no)) {
        const idx = byNo.get(no);
        const existingTs = current[idx].updatedAt || current[idx].createdAt || '';
        if (overwriteExisting || isNewerTs(obj.updatedAt, existingTs)) {
          current[idx] = { ...current[idx], ...obj };
          updated += 1;
          dirty = true;
        }
      } else {
        current.unshift(obj);
        byNo.clear();
        current.forEach((r, i) => byNo.set(String(r.receiveno), i));
        inserted += 1;
        dirty = true;
      }
    }
    if (dirty) {
      localStore.receiptsStore.set(current);
      changed = true;
    }
  }

  // 2. Stock Counts
  if (Array.isArray(tableRowsMap.ds_stock_counts) && tableRowsMap.ds_stock_counts.length > 0) {
    const current = { ...(localStore.getStockCounts() || {}) };
    let dirty = false;
    for (const row of tableRowsMap.ds_stock_counts) {
      const code = String(row.drugcode || '').trim();
      if (!code) continue;
      const lots = safeJsonParse(row.lots_json, []);
      const obj = {
        drugcode: code,
        drugname: row.drugname || '',
        lots: Array.isArray(lots) ? lots : [],
        totalAmount: Number(row.total_amount) || 0,
        countDate: row.count_date || '',
        countedBy: row.counted_by || '',
        remark: row.remark || '',
        updatedBy: row.updated_by || '',
        updatedAt: row.updated_at || ''
      };
      if (current[code]) {
        if (overwriteExisting || isNewerTs(obj.updatedAt, current[code].updatedAt)) {
          current[code] = obj;
          updated += 1;
          dirty = true;
        }
      } else {
        current[code] = obj;
        inserted += 1;
        dirty = true;
      }
    }
    if (dirty) {
      localStore.countsStore.set(current);
      changed = true;
    }
  }

  // 3. Substock Transfers
  if (Array.isArray(tableRowsMap.ds_substock_transfers) && tableRowsMap.ds_substock_transfers.length > 0) {
    const current = (localStore.substockTransfersStore.get() || []).slice();
    const byId = new Map(current.map((t, i) => [String(t.id || t.transferNo), i]));
    let dirty = false;
    for (const row of tableRowsMap.ds_substock_transfers) {
      const id = String(row.transfer_id || '').trim();
      if (!id) continue;
      const obj = {
        id,
        transferNo: row.transfer_no || id,
        date: row.transfer_date || '',
        time: row.transfer_time || '',
        drugcode: row.drugcode || '',
        drugname: row.drugname || '',
        hosdrugcode: row.hosdrugcode || '',
        hospitalDrugName: row.hospital_drug_name || '',
        lotno: row.lotno || 'N/A',
        dateexpire: row.dateexpire || null,
        amount: Number(row.amount) || 0,
        conversionFactor: Number(row.conversion_factor) > 0 ? Number(row.conversion_factor) : 1,
        counterYield: Number(row.counter_yield) || 0,
        mainStoreUnit: row.main_store_unit || '',
        counterUnit: row.counter_unit || '',
        dispensedBy: row.dispensed_by || '',
        note: row.note || '',
        excludeSameDayDispense: Boolean(row.exclude_same_day_dispense),
        createdAt: row.created_at || nowIso()
      };
      if (row.bottle_closed) {
        obj.bottleClosed = true;
        obj.bottleClosedAt = row.bottle_closed_at || null;
        obj.bottleClosedBy = row.bottle_closed_by || '';
        obj.bottleCloseReason = row.bottle_close_reason || '';
      }
      if (byId.has(id)) {
        const idx = byId.get(id);
        const existingClosed = Boolean(current[idx].bottleClosed);
        if (overwriteExisting || (obj.bottleClosed && !existingClosed)) {
          current[idx] = { ...current[idx], ...obj };
          updated += 1;
          dirty = true;
        }
      } else {
        current.push(obj);
        byId.set(id, current.length - 1);
        inserted += 1;
        dirty = true;
      }
    }
    if (dirty) {
      current.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      localStore.substockTransfersStore.set(current);
      changed = true;
    }
  }

  // 4. Adjustments
  if (Array.isArray(tableRowsMap.ds_adjustments) && tableRowsMap.ds_adjustments.length > 0) {
    const current = (localStore.adjustmentsStore.get() || []).slice();
    const byId = new Map(current.map((a, i) => [String(a.id), i]));
    let dirty = false;
    for (const row of tableRowsMap.ds_adjustments) {
      const id = String(row.adjustment_id || '').trim();
      if (!id) continue;
      const obj = {
        id,
        date: row.adj_date || '',
        drugcode: row.drugcode || '',
        drugname: row.drugname || '',
        category: row.category || '',
        categoryLabel: row.category_label || '',
        direction: row.direction || 'out',
        quantity: Number(row.quantity) || 0,
        lotno: row.lotno || '',
        dateexpire: row.dateexpire || null,
        docNo: row.doc_no || '',
        reason: row.reason || '',
        createdBy: row.created_by || '',
        createdAt: row.created_at || nowIso()
      };
      if (byId.has(id)) {
        if (overwriteExisting) {
          current[byId.get(id)] = obj;
          updated += 1;
          dirty = true;
        }
      } else {
        current.push(obj);
        byId.set(id, current.length - 1);
        inserted += 1;
        dirty = true;
      }
    }
    if (dirty) {
      current.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      localStore.adjustmentsStore.set(current);
      changed = true;
    }
  }

  // 5. Drug Settings
  if (Array.isArray(tableRowsMap.ds_drug_settings) && tableRowsMap.ds_drug_settings.length > 0) {
    const current = { ...(localStore.drugSettingsStore.get() || {}) };
    let dirty = false;
    for (const row of tableRowsMap.ds_drug_settings) {
      const code = String(row.drugcode || '').trim();
      if (!code) continue;
      const parsed = safeJsonParse(row.settings_json, {});
      const obj = {
        ...parsed,
        drugcode: code,
        updatedBy: row.updated_by || parsed.updatedBy || '',
        updatedAt: row.updated_at || parsed.updatedAt || ''
      };
      if (current[code]) {
        if (overwriteExisting || isNewerTs(obj.updatedAt, current[code].updatedAt)) {
          current[code] = obj;
          updated += 1;
          dirty = true;
        }
      } else {
        current[code] = obj;
        inserted += 1;
        dirty = true;
      }
    }
    if (dirty) {
      localStore.drugSettingsStore.set(current);
      changed = true;
    }
  }

  // 6. Drug Mappings
  if (Array.isArray(tableRowsMap.ds_drug_mappings) && tableRowsMap.ds_drug_mappings.length > 0) {
    const current = Array.isArray(db.memoryStore?.drugMappings) ? db.memoryStore.drugMappings.slice() : [];
    const byKey = new Map(current.map((m, i) => [makeMappingKey(m).slice(0, 255), i]));
    let dirty = false;
    for (const row of tableRowsMap.ds_drug_mappings) {
      const key = String(row.mapping_key || '').trim();
      if (!key) continue;
      const parsed = safeJsonParse(row.mapping_json, null);
      const obj = parsed && typeof parsed === 'object' ? parsed : {
        id: row.mapping_id || key,
        pcucode: row.pcucode || '',
        hosdrugcode: row.hosdrugcode || '',
        hospitalDrugName: row.hospital_drug_name || '',
        jhcisdrugcode: row.jhcisdrugcode || '',
        jhcisdrugname: row.jhcisdrugname || '',
        updatedAt: row.updated_at || ''
      };
      if (byKey.has(key)) {
        const idx = byKey.get(key);
        if (overwriteExisting || isNewerTs(obj.updatedAt, current[idx].updatedAt)) {
          current[idx] = obj;
          updated += 1;
          dirty = true;
        }
      } else {
        current.push(obj);
        byKey.set(key, current.length - 1);
        inserted += 1;
        dirty = true;
      }
    }
    if (dirty) {
      db.memoryStore.drugMappings = current;
      const mappingFile = process.env.JHCIS_DATA_DIR
        ? path.join(path.resolve(process.env.JHCIS_DATA_DIR), 'mappings.json')
        : path.join(__dirname, '../data/mappings.json');
      ensureDir(path.dirname(mappingFile));
      fs.writeFileSync(mappingFile, JSON.stringify(current, null, 2), 'utf8');
      changed = true;
    }
  }

  // 7. Fiscal Years
  if (Array.isArray(tableRowsMap.ds_fiscal_years) && tableRowsMap.ds_fiscal_years.length > 0) {
    const current = localStore.getFiscalYearsData();
    const nextYears = { ...(current.years || {}) };
    let nextActive = current.activeFy;
    let dirty = false;
    for (const row of tableRowsMap.ds_fiscal_years) {
      const fyNum = Number(row.fy);
      if (!fyNum) continue;
      const key = String(fyNum);
      const parsed = safeJsonParse(row.record_json, { fy: fyNum });
      if (nextYears[key]) {
        if (overwriteExisting || isNewerTs(row.updated_at, nextYears[key].updatedAt)) {
          nextYears[key] = parsed;
          updated += 1;
          dirty = true;
        }
      } else {
        nextYears[key] = parsed;
        inserted += 1;
        dirty = true;
      }
      if (row.is_active && (!nextActive || overwriteExisting)) {
        nextActive = fyNum;
        dirty = true;
      }
    }
    if (dirty) {
      localStore.fiscalYearsStore.set({ activeFy: nextActive, years: nextYears });
      changed = true;
    }
  }

  // 8. Stock Counts Audit
  if (Array.isArray(tableRowsMap.ds_stock_counts_audit) && tableRowsMap.ds_stock_counts_audit.length > 0) {
    const current = localStore.getCountAudit(5000).slice().reverse();
    const existingKeys = new Set(current.map((e, i) => makeAuditKey(e, i)));
    let dirty = false;
    for (const row of tableRowsMap.ds_stock_counts_audit) {
      const ak = String(row.audit_key || '').trim();
      if (!ak || existingKeys.has(ak)) continue;
      const entry = safeJsonParse(row.payload_json, null);
      if (entry && typeof entry === 'object') {
        current.push(entry);
        existingKeys.add(ak);
        inserted += 1;
        dirty = true;
      }
    }
    if (dirty) {
      current.sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')));
      if (current.length > 5000) current.splice(0, current.length - 5000);
      const { JsonStore } = require('./storage');
      const auditStore = new JsonStore('stock_counts_audit', []);
      auditStore.set(current);
      changed = true;
    }
  }

  // 9. MFA Users
  if (Array.isArray(tableRowsMap.ds_mfa_users) && tableRowsMap.ds_mfa_users.length > 0) {
    const current = { ...(mfaService.getAllMfaUsers() || {}) };
    let dirty = false;
    for (const row of tableRowsMap.ds_mfa_users) {
      const username = String(row.username || '').trim();
      if (!username) continue;
      const parsed = safeJsonParse(row.payload_json, null);
      if (!parsed || typeof parsed !== 'object') continue;
      if (current[username]) {
        const exTs = current[username].updatedAt || current[username].enrolledAt || '';
        const inTs = row.updated_at || parsed.enrolledAt || '';
        if (overwriteExisting || isNewerTs(inTs, exTs)) {
          current[username] = parsed;
          updated += 1;
          dirty = true;
        }
      } else {
        current[username] = parsed;
        inserted += 1;
        dirty = true;
      }
    }
    if (dirty) {
      mfaService.replaceAllMfaUsers(current);
      changed = true;
    }
  }

  if (changed) {
    try { localStore.reloadAllStores(); } catch (e) {}
    try { db.reloadMappings(); } catch (e) {}
    try { mfaService.reloadMfaStore(); } catch (e) {}
  }

  return { inserted, updated, changed };
}

function syncLocalJsonToSqlite(scopes = null, { propagateDeletes = true, dbPath = null } = {}) {
  if (!DatabaseSync) {
    return { success: false, available: false, error: 'node:sqlite ไม่พร้อมใช้งานใน Node.js รุ่นนี้' };
  }
  const targetDb = dbPath || getSqliteDbPath();
  const rowsMap = extractRowsFromLocalStores(scopes);
  const scopeSet = Array.isArray(scopes) && scopes.length > 0 ? new Set(scopes) : null;
  const specs = TABLE_SPECS.filter(s => !scopeSet || scopeSet.has(s.scope));

  let conn = null;
  let totalSynced = 0;
  let totalDeleted = 0;
  const ts = nowIso();
  try {
    conn = openSqlite(targetDb);
    conn.exec('BEGIN IMMEDIATE;');
    for (const spec of specs) {
      const rows = rowsMap[spec.table] || [];
      const colNames = spec.cols.map(c => c[0]);
      const allCols = ['sync_key', ...colNames, 'synced_at'];
      const ph = allCols.map(() => '?').join(', ');
      const colSql = allCols.map(c => `"${c}"`).join(', ');
      const updSql = [...colNames, 'synced_at'].map(c => `"${c}" = excluded."${c}"`).join(', ');
      const stmt = conn.prepare(`INSERT INTO "${spec.table}" (${colSql}) VALUES (${ph}) ON CONFLICT("sync_key") DO UPDATE SET ${updSql}`);
      const seenKeys = new Set();

      for (const r of rows) {
        const sk = computeSyncKey(r, spec.nkCols);
        seenKeys.add(sk);
        const vals = [sk, ...colNames.map(c => toSqlVal(r[c])), ts];
        stmt.run(...vals);
        totalSynced += 1;
      }

      if (propagateDeletes) {
        const existingRows = conn.prepare(`SELECT "sync_key" FROM "${spec.table}"`).all();
        const delStmt = conn.prepare(`DELETE FROM "${spec.table}" WHERE "sync_key" = ?`);
        for (const er of existingRows) {
          if (!seenKeys.has(er.sync_key)) {
            delStmt.run(er.sync_key);
            totalDeleted += 1;
          }
        }
      }
    }
    const metaStmt = conn.prepare('INSERT INTO _ds_sync_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v');
    metaStmt.run('last_sqlite_sync_at', ts);
    conn.exec('COMMIT;');
    _syncState.lastSqliteSyncAt = ts;
    return { success: true, available: true, dbPath: targetDb, synced: totalSynced, deleted: totalDeleted };
  } catch (err) {
    try { if (conn) conn.exec('ROLLBACK;'); } catch (e) {}
    _syncState.lastError = err.message;
    return { success: false, available: Boolean(DatabaseSync), dbPath: targetDb, error: err.message };
  } finally {
    try { if (conn) conn.close(); } catch (e) {}
  }
}

function readAllRowsFromSqlite(dbPath = getSqliteDbPath()) {
  if (!DatabaseSync || !fs.existsSync(dbPath)) return null;
  let conn = null;
  try {
    conn = openSqlite(dbPath);
    const out = {};
    for (const spec of TABLE_SPECS) {
      out[spec.table] = conn.prepare(`SELECT * FROM "${spec.table}"`).all();
    }
    return out;
  } catch (err) {
    return null;
  } finally {
    try { if (conn) conn.close(); } catch (e) {}
  }
}

function hydrateLocalJsonFromSqlite({ overwriteExisting = false, dbPath = null } = {}) {
  const targetDb = dbPath || getSqliteDbPath();
  const rowsMap = readAllRowsFromSqlite(targetDb);
  if (!rowsMap) {
    return { success: false, error: 'ไม่พบไฟล์ฐานข้อมูล SQLite หรืออ่านข้อมูลไม่ได้' };
  }
  const applied = applyRowsToLocalStores(rowsMap, { overwriteExisting });
  return { success: true, dbPath: targetDb, ...applied };
}

function isLocalDataEmpty() {
  const rowsMap = extractRowsFromLocalStores(['receipts', 'stock_counts', 'substock_transfers', 'adjustments']);
  const count = (rowsMap.ds_receipts?.length || 0)
    + (rowsMap.ds_stock_counts?.length || 0)
    + (rowsMap.ds_substock_transfers?.length || 0)
    + (rowsMap.ds_adjustments?.length || 0);
  return count === 0;
}

async function connectMysql(cfgOverride = null, selectDb = true) {
  const db = require('../config/db');
  const cfg = cfgOverride || db.getConfig();
  if (!cfgOverride && cfg.mode === 'demo') {
    return null;
  }
  if (!cfg.host) return null;
  const connCfg = {
    host: cfg.host,
    port: Number(cfg.port) || 3333,
    user: cfg.user || 'root',
    password: cfg.password || '',
    charset: 'utf8mb4',
    connectTimeout: 4000
  };
  if (selectDb) connCfg.database = MYSQL_DB_NAME;
  return mysql.createConnection(connCfg);
}

async function ensureMysqlSchema(cfgOverride = null) {
  let conn = null;
  try {
    conn = await connectMysql(cfgOverride, false);
    if (!conn) {
      return { success: false, available: false, database: MYSQL_DB_NAME, skipped: true, error: 'โหมด Demo ไม่เชื่อมต่อ MySQL' };
    }
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${MYSQL_DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await conn.query(`USE \`${MYSQL_DB_NAME}\``);
    for (const spec of TABLE_SPECS) {
      const defs = [
        '`sync_id` BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY',
        '`sync_key` CHAR(64) NOT NULL'
      ];
      for (const [col, , mdef] of spec.cols) {
        defs.push(`\`${col}\` ${mdef}`);
      }
      defs.push("`source_host` VARCHAR(128) DEFAULT ''");
      defs.push('`synced_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');
      defs.push(`UNIQUE KEY \`uk_${spec.table}_sync_key\` (\`sync_key\`)`);
      await conn.query(`CREATE TABLE IF NOT EXISTS \`${spec.table}\` (${defs.join(', ')}) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    }
    _syncState.mysqlAvailable = true;
    _syncState.lastError = '';
    return { success: true, available: true, database: MYSQL_DB_NAME, tables: TABLE_SPECS.length };
  } catch (err) {
    _syncState.mysqlAvailable = false;
    _syncState.lastError = String(err.message || '').slice(0, 300);
    return { success: false, available: false, database: MYSQL_DB_NAME, error: _syncState.lastError };
  } finally {
    try { if (conn) await conn.end(); } catch (e) {}
  }
}

async function syncSqliteToMysql({ scopes = null, cfg = null, propagateDeletes = false, dbPath = null } = {}) {
  const targetDb = dbPath || getSqliteDbPath();
  if (DatabaseSync) {
    syncLocalJsonToSqlite(scopes, { propagateDeletes, dbPath: targetDb });
  }

  const schemaRes = await ensureMysqlSchema(cfg);
  if (!schemaRes.success) return schemaRes;

  const scopeSet = Array.isArray(scopes) && scopes.length > 0 ? new Set(scopes) : null;
  const specs = TABLE_SPECS.filter(s => !scopeSet || scopeSet.has(s.scope));

  let sconn = null;
  let mconn = null;
  let synced = 0;
  let deleted = 0;
  const sourceHost = getSourceHost();

  try {
    const sqliteRowsMap = {};
    if (DatabaseSync && fs.existsSync(targetDb)) {
      sconn = openSqlite(targetDb);
      for (const spec of specs) {
        sqliteRowsMap[spec.table] = sconn.prepare(`SELECT * FROM "${spec.table}"`).all();
      }
    } else {
      const extracted = extractRowsFromLocalStores(scopes);
      for (const spec of specs) {
        sqliteRowsMap[spec.table] = (extracted[spec.table] || []).map(r => ({
          sync_key: computeSyncKey(r, spec.nkCols),
          ...r
        }));
      }
    }

    mconn = await connectMysql(cfg, true);
    for (const spec of specs) {
      const rows = sqliteRowsMap[spec.table] || [];
      const colNames = spec.cols.map(c => c[0]);
      const allCols = ['sync_key', ...colNames, 'source_host'];
      const colSql = allCols.map(c => `\`${c}\``).join(', ');
      const ph = allCols.map(() => '?').join(', ');
      const updSql = [...colNames, 'source_host'].map(c => `\`${c}\` = VALUES(\`${c}\`)`).join(', ');
      const upsertSql = `INSERT INTO \`${spec.table}\` (${colSql}) VALUES (${ph}) ON DUPLICATE KEY UPDATE ${updSql}`;
      const seenKeys = new Set();

      for (const r of rows) {
        const sk = r.sync_key || computeSyncKey(r, spec.nkCols);
        seenKeys.add(sk);
        const vals = [sk, ...colNames.map(c => toSqlVal(r[c])), sourceHost];
        await mconn.query(upsertSql, vals);
        synced += 1;
      }

      if (propagateDeletes) {
        const [mKeys] = await mconn.query(`SELECT \`sync_key\` FROM \`${spec.table}\``);
        const toDel = mKeys.map(k => k.sync_key).filter(k => !seenKeys.has(k));
        for (let i = 0; i < toDel.length; i += 200) {
          const chunk = toDel.slice(i, i + 200);
          const dph = chunk.map(() => '?').join(', ');
          await mconn.query(`DELETE FROM \`${spec.table}\` WHERE \`sync_key\` IN (${dph})`, chunk);
          deleted += chunk.length;
        }
      }
    }

    _syncState.mysqlAvailable = true;
    _syncState.lastMysqlSyncAt = nowIso();
    _syncState.lastError = '';
    return { success: true, available: true, database: MYSQL_DB_NAME, synced, deleted };
  } catch (err) {
    _syncState.mysqlAvailable = false;
    _syncState.lastError = String(err.message || '').slice(0, 300);
    return { success: false, available: false, database: MYSQL_DB_NAME, error: _syncState.lastError };
  } finally {
    try { if (sconn) sconn.close(); } catch (e) {}
    try { if (mconn) await mconn.end(); } catch (e) {}
  }
}

async function hydrateFromMysql({ cfg = null, overwriteExisting = false, dbPath = null } = {}) {
  let mconn = null;
  let sconn = null;
  const targetDb = dbPath || getSqliteDbPath();

  try {
    mconn = await connectMysql(cfg, true);
    if (!mconn) {
      return { success: false, available: false, skipped: true, error: 'โหมด Demo ไม่เชื่อมต่อ MySQL' };
    }

    const mysqlRowsMap = {};
    for (const spec of TABLE_SPECS) {
      try {
        const [rows] = await mconn.query(`SELECT * FROM \`${spec.table}\``);
        mysqlRowsMap[spec.table] = rows || [];
      } catch (e) {
        mysqlRowsMap[spec.table] = [];
      }
    }

    if (DatabaseSync) {
      sconn = openSqlite(targetDb);
      const ts = nowIso();
      sconn.exec('BEGIN IMMEDIATE;');
      for (const spec of TABLE_SPECS) {
        const mrows = mysqlRowsMap[spec.table] || [];
        if (mrows.length === 0) continue;
        const colNames = spec.cols.map(c => c[0]);
        const hasUpdatedCol = colNames.includes('updated_at');
        const selStmt = hasUpdatedCol
          ? sconn.prepare(`SELECT "sync_key", "updated_at" FROM "${spec.table}" WHERE "sync_key" = ?`)
          : sconn.prepare(`SELECT "sync_key" FROM "${spec.table}" WHERE "sync_key" = ?`);
        const allCols = ['sync_key', ...colNames, 'synced_at'];
        const ph = allCols.map(() => '?').join(', ');
        const colSql = allCols.map(c => `"${c}"`).join(', ');
        const updSql = [...colNames, 'synced_at'].map(c => `"${c}" = excluded."${c}"`).join(', ');
        const upStmt = sconn.prepare(`INSERT INTO "${spec.table}" (${colSql}) VALUES (${ph}) ON CONFLICT("sync_key") DO UPDATE SET ${updSql}`);

        for (const r of mrows) {
          const sk = String(r.sync_key || '').trim();
          if (!sk) continue;
          const existing = selStmt.get(sk);
          if (!existing || overwriteExisting || (hasUpdatedCol && isNewerTs(r.updated_at, existing.updated_at))) {
            upStmt.run(sk, ...colNames.map(c => toSqlVal(r[c])), ts);
          }
        }
      }
      sconn.exec('COMMIT;');
      _syncState.lastSqliteSyncAt = ts;
    }

    const applied = applyRowsToLocalStores(mysqlRowsMap, { overwriteExisting });
    _syncState.mysqlAvailable = true;
    _syncState.lastMysqlPullAt = nowIso();
    _syncState.lastError = '';
    return { success: true, available: true, database: MYSQL_DB_NAME, ...applied };
  } catch (err) {
    try { if (sconn) sconn.exec('ROLLBACK;'); } catch (e) {}
    _syncState.mysqlAvailable = false;
    _syncState.lastError = String(err.message || '').slice(0, 300);
    return { success: false, available: false, database: MYSQL_DB_NAME, error: _syncState.lastError };
  } finally {
    try { if (sconn) sconn.close(); } catch (e) {}
    try { if (mconn) await mconn.end(); } catch (e) {}
  }
}

async function startupSyncAndHydrate({ cfg = null } = {}) {
  try {
    ensureVisibleBackupStructure();
  } catch (e) {}

  let sqliteHydrated = null;
  if (DatabaseSync && isLocalDataEmpty() && fs.existsSync(getSqliteDbPath())) {
    sqliteHydrated = hydrateLocalJsonFromSqlite({ overwriteExisting: false });
  } else {
    syncLocalJsonToSqlite(null, { propagateDeletes: false });
  }

  const schemaRes = await ensureMysqlSchema(cfg);
  if (!schemaRes.success) {
    console.log(`[DualDB] SQLite ready at ${getSqliteDbPath()} | MySQL ${MYSQL_DB_NAME} skipped (${schemaRes.error || 'offline/demo'})`);
    return { success: true, sqliteReady: Boolean(DatabaseSync), sqliteHydrated, mysql: schemaRes };
  }

  const pulled = await hydrateFromMysql({ cfg, overwriteExisting: false });
  const pushed = await syncSqliteToMysql({ cfg, propagateDeletes: false });
  console.log(`[DualDB] ✅ SQLite + MySQL \`${MYSQL_DB_NAME}\` ready (pulled=${(pulled.inserted || 0) + (pulled.updated || 0)}, pushed=${pushed.synced || 0})`);
  return { success: true, sqliteReady: true, sqliteHydrated, pulled, pushed };
}

async function syncBidirectionalFromMysql({ cfg = null } = {}) {
  if (_syncRunning) return { success: true, skipped: true, reason: 'already_running' };
  if (Date.now() - _lastLocalWriteMs < 3000) return { success: true, skipped: true, reason: 'recent_local_write' };
  const db = require('../config/db');
  if (!cfg && db.getConfig().mode === 'demo') return { success: true, skipped: true, reason: 'demo_mode' };

  _syncRunning = true;
  try {
    const pulled = await hydrateFromMysql({ cfg, overwriteExisting: false });
    if (!pulled.success) return pulled;
    const pushed = await syncSqliteToMysql({ cfg, propagateDeletes: false });
    return { success: Boolean(pushed.success), pulled, pushed };
  } finally {
    _syncRunning = false;
  }
}

function triggerDualDbSync(scope = 'all', { propagateDeletes = false, delayMs = 400 } = {}) {
  _lastLocalWriteMs = Date.now();
  const scopes = scope === 'all' ? null : [scope];

  // 1. บันทึกลง SQLite ในโฟลเดอร์ backup/ ทันที (ห้ามทำให้การบันทึกหลักพัง)
  try {
    syncLocalJsonToSqlite(scopes, { propagateDeletes });
  } catch (e) {}

  // 2. ข้ามการ push MySQL อัตโนมัติในโหมด demo
  try {
    const db = require('../config/db');
    if (db.getConfig().mode === 'demo') return;
  } catch (e) {
    return;
  }

  // 3. Debounced async push ขึ้นฐาน MySQL `drugstore_data` บน Server
  const prevDel = Boolean(_pendingDeleteFlags.get(scope));
  _pendingDeleteFlags.set(scope, prevDel || Boolean(propagateDeletes));

  const oldTimer = _debounceTimers.get(scope);
  if (oldTimer) clearTimeout(oldTimer);

  const timer = setTimeout(() => {
    _debounceTimers.delete(scope);
    const shouldDel = Boolean(_pendingDeleteFlags.get(scope));
    _pendingDeleteFlags.delete(scope);
    syncSqliteToMysql({ scopes, propagateDeletes: shouldDel }).catch(() => {});
  }, delayMs);
  if (typeof timer.unref === 'function') timer.unref();
  _debounceTimers.set(scope, timer);
}

async function exportDrugstoreSqlDump(outputPath, { cfg = null, dbPath = null } = {}) {
  const targetDb = dbPath || getSqliteDbPath();
  if (DatabaseSync) {
    syncLocalJsonToSqlite(null, { propagateDeletes: false, dbPath: targetDb });
  }

  let source = 'sqlite';
  let tableRowsMap = {};
  let mconn = null;

  try {
    mconn = await connectMysql(cfg, true);
    if (mconn) {
      for (const spec of TABLE_SPECS) {
        const [rows] = await mconn.query(`SELECT * FROM \`${spec.table}\``);
        tableRowsMap[spec.table] = rows || [];
      }
      source = 'mysql';
    }
  } catch (e) {
    tableRowsMap = {};
  } finally {
    try { if (mconn) await mconn.end(); } catch (e) {}
  }

  if (source !== 'mysql') {
    const sqliteData = readAllRowsFromSqlite(targetDb);
    if (sqliteData) {
      tableRowsMap = sqliteData;
      source = 'sqlite';
    } else {
      tableRowsMap = extractRowsFromLocalStores(null);
      source = 'json';
    }
  }

  ensureDir(path.dirname(path.resolve(outputPath)));
  const lines = [
    `-- JHCIS Drug Store MySQL Backup (\`${MYSQL_DB_NAME}\`)`,
    `-- Generated at: ${formatNowLocal()}`,
    `-- Source: ${source}`,
    'SET NAMES utf8mb4;',
    'SET FOREIGN_KEY_CHECKS = 0;',
    '',
    `CREATE DATABASE IF NOT EXISTS \`${MYSQL_DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`,
    `USE \`${MYSQL_DB_NAME}\`;`,
    ''
  ];

  const sourceHost = getSourceHost();
  let totalRows = 0;

  for (const spec of TABLE_SPECS) {
    const defs = [
      '`sync_id` BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY',
      '`sync_key` CHAR(64) NOT NULL'
    ];
    for (const [col, , mdef] of spec.cols) {
      defs.push(`\`${col}\` ${mdef}`);
    }
    defs.push("`source_host` VARCHAR(128) DEFAULT ''");
    defs.push('`synced_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');
    defs.push(`UNIQUE KEY \`uk_${spec.table}_sync_key\` (\`sync_key\`)`);

    lines.push(`-- Table: \`${spec.table}\` (${spec.label})`);
    lines.push(`DROP TABLE IF EXISTS \`${spec.table}\`;`);
    lines.push(`CREATE TABLE IF NOT EXISTS \`${spec.table}\` (${defs.join(', ')}) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
    lines.push('');

    const colNames = spec.cols.map(c => c[0]);
    const insCols = ['sync_key', ...colNames, 'source_host'];
    const colList = insCols.map(c => `\`${c}\``).join(', ');
    const rows = tableRowsMap[spec.table] || [];

    for (const r of rows) {
      const sk = r.sync_key || computeSyncKey(r, spec.nkCols);
      const vals = [sk, ...colNames.map(c => toSqlVal(r[c])), r.source_host || sourceHost];
      const escaped = vals.map(v => mysql.escape(v)).join(', ');
      lines.push(`INSERT INTO \`${spec.table}\` (${colList}) VALUES (${escaped});`);
      totalRows += 1;
    }
    lines.push('');
  }

  lines.push('SET FOREIGN_KEY_CHECKS = 1;');
  fs.writeFileSync(outputPath, lines.join('\n') + '\n', 'utf8');
  return {
    success: true,
    path: outputPath,
    source,
    totalRows,
    sizeBytes: fs.statSync(outputPath).size
  };
}

function ensureVisibleBackupStructure(overrideRoot = null) {
  const bkRoot = overrideRoot ? path.resolve(overrideRoot) : getBackupDir();
  const autoDailyDir = path.join(bkRoot, 'Auto_Daily');
  const manualDir = path.join(bkRoot, 'Manual');
  ensureDir(autoDailyDir);
  ensureDir(manualDir);
  const readmePath = path.join(bkRoot, 'README_BACKUP.txt');
  if (!fs.existsSync(readmePath)) {
    try { fs.writeFileSync(readmePath, README_BACKUP_THAI + '\r\n', 'utf8'); } catch (e) {}
  }
  return { backupRoot: bkRoot, autoDailyDir, manualDir, readmePath };
}

function pruneOldFiles(folderPath, keepDays = AUTO_DAILY_KEEP_DAYS) {
  if (!fs.existsSync(folderPath)) return 0;
  const cutoff = Date.now() - keepDays * 86400 * 1000;
  let removed = 0;
  for (const name of fs.readdirSync(folderPath)) {
    const full = path.join(folderPath, name);
    try {
      const st = fs.statSync(full);
      if (st.isFile() && st.mtimeMs < cutoff) {
        fs.unlinkSync(full);
        removed += 1;
      }
    } catch (e) {}
  }
  return removed;
}

async function createVisibleBackupBundle({ mode = 'manual', actor = 'system', cfg = null, overrideRoot = null } = {}) {
  const dirs = ensureVisibleBackupStructure(overrideRoot);
  const isAuto = mode === 'auto_daily';
  const targetDir = isAuto ? dirs.autoDailyDir : dirs.manualDir;
  const stamp = formatStamp(isAuto);
  const prefix = isAuto ? 'DrugStore_AutoBackup' : 'DrugStore_ManualBackup';

  const dbPath = getSqliteDbPath(dirs.backupRoot);
  const sqliteSyncRes = syncLocalJsonToSqlite(null, { propagateDeletes: false, dbPath });
  const mysqlSyncRes = await syncSqliteToMysql({ cfg, propagateDeletes: false, dbPath });

  const createdFiles = [];
  let sqliteCopied = false;
  const destDbName = `${prefix}_${stamp}.db`;
  const destDbPath = path.join(targetDir, destDbName);

  if (DatabaseSync && fs.existsSync(dbPath)) {
    let copiedViaVacuum = false;
    let sconn = null;
    try {
      if (fs.existsSync(destDbPath)) fs.unlinkSync(destDbPath);
      sconn = openSqlite(dbPath);
      const escDest = destDbPath.replace(/'/g, "''");
      sconn.exec(`VACUUM INTO '${escDest}';`);
      copiedViaVacuum = true;
    } catch (e) {
      copiedViaVacuum = false;
    } finally {
      try { if (sconn) sconn.close(); } catch (e) {}
    }
    if (!copiedViaVacuum) {
      fs.copyFileSync(dbPath, destDbPath);
    }
    if (fs.existsSync(destDbPath)) {
      sqliteCopied = true;
      createdFiles.push({ name: destDbName, sizeBytes: fs.statSync(destDbPath).size, kind: 'db' });
    }
  }

  const sqlName = `${MYSQL_DB_NAME}_${stamp}.sql`;
  const sqlPath = path.join(targetDir, sqlName);
  let sqlDumpRes = { success: false };
  try {
    sqlDumpRes = await exportDrugstoreSqlDump(sqlPath, { cfg, dbPath });
    if (sqlDumpRes.success && fs.existsSync(sqlPath)) {
      createdFiles.push({ name: sqlName, sizeBytes: fs.statSync(sqlPath).size, kind: 'sql' });
    }
  } catch (e) {
    sqlDumpRes = { success: false, error: e.message };
  }

  const status = await getDualDbStatus({ cfg, overrideRoot: dirs.backupRoot });
  const flName = `FILE_LIST_${stamp}.txt`;
  const flPath = path.join(targetDir, flName);
  const flLines = [
    '========================================================================',
    `  รายงานไฟล์สำรองข้อมูลคลังยา (${isAuto ? 'อัตโนมัติรายวัน' : 'สำรองด้วยตนเอง'})`,
    '========================================================================',
    `วันที่/เวลา: ${formatNowLocal()}`,
    `ผู้สั่งสำรอง: ${actor || mode}`,
    `โฟลเดอร์ที่เก็บ: ${targetDir}`,
    '',
    '[ไฟล์ที่สร้างในรอบนี้]',
    ...createdFiles.map(cf => `  - ${cf.name} (${(cf.sizeBytes / 1024).toFixed(1)} KB)`),
    '',
    `[สถานะฐานข้อมูลคู่: SQLite (${path.basename(dbPath)}) | MySQL \`${MYSQL_DB_NAME}\` (online=${status.mysql.available})]`,
    ...status.tables.map(t => `  - ${t.table} (${t.label}): SQLite=${t.sqliteCount} | MySQL=${t.mysqlCount !== null ? t.mysqlCount : '-'}`)
  ];
  fs.writeFileSync(flPath, flLines.join('\r\n') + '\r\n', 'utf8');
  createdFiles.push({ name: flName, sizeBytes: fs.statSync(flPath).size, kind: 'manifest' });

  const prunedOldFiles = isAuto ? pruneOldFiles(targetDir, AUTO_DAILY_KEEP_DAYS) : 0;

  return {
    success: true,
    mode,
    backupRoot: dirs.backupRoot,
    targetDir,
    files: createdFiles,
    sqliteSynced: Boolean(sqliteSyncRes.success),
    sqliteCopied,
    sqlDumped: Boolean(sqlDumpRes.success),
    sqlSource: sqlDumpRes.source || null,
    mysqlSynced: Boolean(mysqlSyncRes.success),
    prunedOldFiles
  };
}

async function runDailyBackupIfNeeded({ overrideRoot = null, cfg = null } = {}) {
  const dirs = ensureVisibleBackupStructure(overrideRoot);
  const stamp = formatStamp(true);
  const expectedDb = path.join(dirs.autoDailyDir, `DrugStore_AutoBackup_${stamp}.db`);
  if (fs.existsSync(expectedDb)) {
    return { success: true, skipped: true, reason: 'already_backed_up_today', path: expectedDb };
  }
  return createVisibleBackupBundle({ mode: 'auto_daily', actor: 'AutoDaily', cfg, overrideRoot: dirs.backupRoot });
}

function listVisibleBackupFiles(overrideRoot = null) {
  const dirs = ensureVisibleBackupStructure(overrideRoot);
  const files = [];
  for (const [subName, subPath] of [['Auto_Daily', dirs.autoDailyDir], ['Manual', dirs.manualDir]]) {
    if (!fs.existsSync(subPath)) continue;
    for (const name of fs.readdirSync(subPath)) {
      const full = path.join(subPath, name);
      try {
        const st = fs.statSync(full);
        if (!st.isFile()) continue;
        const low = name.toLowerCase();
        const kind = low.endsWith('.db') ? 'db' : (low.endsWith('.sql') ? 'sql' : 'manifest');
        files.push({
          folder: subName,
          name,
          sizeBytes: st.size,
          modifiedAt: st.mtime.toISOString(),
          mtimeMs: st.mtimeMs,
          kind
        });
      } catch (e) {}
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return {
    backupRoot: dirs.backupRoot,
    autoDailyDir: dirs.autoDailyDir,
    manualDir: dirs.manualDir,
    files: files.map(({ mtimeMs, ...rest }) => rest)
  };
}

function resolveVisibleBackupFile(folder, filename, overrideRoot = null) {
  if (folder !== 'Auto_Daily' && folder !== 'Manual') return null;
  const raw = String(filename || '').trim();
  const safeName = path.basename(raw);
  if (!safeName || safeName !== raw || safeName.includes('..') || safeName.includes('\0')) return null;
  const dirs = ensureVisibleBackupStructure(overrideRoot);
  const subDir = folder === 'Auto_Daily' ? dirs.autoDailyDir : dirs.manualDir;
  const candidate = path.resolve(subDir, safeName);
  if (!candidate.startsWith(path.resolve(subDir) + path.sep)) return null;
  return fs.existsSync(candidate) && fs.statSync(candidate).isFile() ? candidate : null;
}

async function getDualDbStatus({ cfg = null, overrideRoot = null } = {}) {
  const db = require('../config/db');
  const appCfg = cfg || db.getConfig();
  const dirs = ensureVisibleBackupStructure(overrideRoot);
  const dbPath = getSqliteDbPath(dirs.backupRoot);

  const sqliteCounts = {};
  let sqliteTotal = 0;
  let sqliteExists = false;
  let sqliteSize = 0;
  let sconn = null;
  if (DatabaseSync && fs.existsSync(dbPath)) {
    sqliteExists = true;
    try { sqliteSize = fs.statSync(dbPath).size; } catch (e) {}
    try {
      sconn = openSqlite(dbPath);
      for (const spec of TABLE_SPECS) {
        try {
          const row = sconn.prepare(`SELECT COUNT(*) AS cnt FROM "${spec.table}"`).get();
          const c = Number(row?.cnt) || 0;
          sqliteCounts[spec.table] = c;
          sqliteTotal += c;
        } catch (e) {
          sqliteCounts[spec.table] = 0;
        }
      }
    } catch (e) {
      // ignore
    } finally {
      try { if (sconn) sconn.close(); } catch (e) {}
    }
  }

  const mysqlCounts = {};
  let mysqlAvailable = false;
  let mysqlTotal = 0;
  let mysqlErr = _syncState.lastError;
  let mconn = null;
  try {
    mconn = await connectMysql(cfg, true);
    if (mconn) {
      mysqlAvailable = true;
      for (const spec of TABLE_SPECS) {
        try {
          const [rows] = await mconn.query(`SELECT COUNT(*) AS cnt FROM \`${spec.table}\``);
          const c = Number(rows?.[0]?.cnt) || 0;
          mysqlCounts[spec.table] = c;
          mysqlTotal += c;
        } catch (e) {
          mysqlCounts[spec.table] = 0;
        }
      }
      mysqlErr = '';
    }
  } catch (err) {
    mysqlAvailable = false;
    mysqlErr = String(err.message || '').slice(0, 300);
  } finally {
    try { if (mconn) await mconn.end(); } catch (e) {}
  }

  const tables = TABLE_SPECS.map(spec => ({
    table: spec.table,
    label: spec.label,
    scope: spec.scope,
    sqliteCount: sqliteCounts[spec.table] ?? 0,
    mysqlCount: mysqlAvailable ? (mysqlCounts[spec.table] ?? 0) : null
  }));

  return {
    database: MYSQL_DB_NAME,
    sqlite: {
      available: Boolean(DatabaseSync),
      dbPath,
      exists: sqliteExists,
      sizeBytes: sqliteSize,
      totalRows: sqliteTotal,
      lastSyncAt: _syncState.lastSqliteSyncAt
    },
    mysql: {
      available: mysqlAvailable,
      database: MYSQL_DB_NAME,
      host: appCfg.host || '',
      port: Number(appCfg.port) || 3333,
      mode: appCfg.mode || 'live',
      lastSyncAt: _syncState.lastMysqlSyncAt,
      lastPullAt: _syncState.lastMysqlPullAt,
      lastError: mysqlErr,
      totalRows: mysqlTotal,
      autoSyncIntervalSec: AUTO_SYNC_INTERVAL_SEC
    },
    tables,
    backupFolder: listVisibleBackupFiles(dirs.backupRoot)
  };
}

module.exports = {
  MYSQL_DB_NAME,
  AUTO_SYNC_INTERVAL_SEC,
  TABLE_SPECS,
  getSqliteDbPath,
  syncLocalJsonToSqlite,
  hydrateLocalJsonFromSqlite,
  ensureMysqlSchema,
  syncSqliteToMysql,
  hydrateFromMysql,
  startupSyncAndHydrate,
  syncBidirectionalFromMysql,
  triggerDualDbSync,
  exportDrugstoreSqlDump,
  ensureVisibleBackupStructure,
  createVisibleBackupBundle,
  runDailyBackupIfNeeded,
  listVisibleBackupFiles,
  resolveVisibleBackupFile,
  getDualDbStatus
};
