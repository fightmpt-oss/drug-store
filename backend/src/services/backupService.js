// backupService.js — ระบบสร้างและจัดการสำรองข้อมูล (Backup) อัตโนมัติสำหรับระบบคลังยา JHCIS
// ออกแบบให้ทำงานอัตโนมัติเมื่อนำไปติดตั้ง ณ หน่วยบริการ (รพ.สต. / คลินิก) แห่งใดก็ตาม:
//   1. ตรวจสอบและสร้างโฟลเดอร์ drugcatalogue, backup, received_documents อัตโนมัติเมื่อเปิดระบบ
//   2. สำรองข้อมูลอัตโนมัติทุกครั้งที่มีการ:
//      - แก้ไขการตั้งค่าระบบหรือการเชื่อมต่อฐานข้อมูล (config.json)
//      - บันทึกการจับคู่ยา (mappings.json)
//      - ตั้งค่ายาแบ่งบรรจุ / ยาหัตถการห้องทำแผล (drug_settings.json)
//      - นำเข้ายอดยกมา หรือตรวจนับสต็อก (stock_counts.json)
//      - นำเข้าใบรับยา (receipts.json)
//      - อัปโหลดไฟล์ Drug Catalogue
//   3. เก็บประวัติสำรองข้อมูลใน backup/backup_index.json และจำกัดจำนวนไฟล์เพื่อประหยัดพื้นที่ดิสก์

const fs = require('fs');
const path = require('path');

// ระบุ Root ของโปรเจกต์ (ทำงานได้ทั้งโฟลเดอร์พัฒนา และ C:\Drug Store หลังติดตั้ง)
const PROJECT_ROOT = path.resolve(__dirname, '../../..');
const DEFAULT_BACKUP_DIR = process.env.JHCIS_DATA_DIR
  ? path.join(path.resolve(process.env.JHCIS_DATA_DIR), 'backup')
  : path.join(PROJECT_ROOT, 'backup');

const BACKUP_README_TEXT = [
  '========================================================================',
  ' โฟลเดอร์สำรองข้อมูลระบบคลังยา JHCIS (Auto-Backup Directory)',
  '========================================================================',
  'โฟลเดอร์นี้ใช้เก็บไฟล์สำรองข้อมูลอัตโนมัติของระบบเมื่อมีการแก้ไขหรือนำเข้าข้อมูล:',
  '  - config_*.json        : การตั้งค่าระบบและการเชื่อมต่อฐานข้อมูล',
  '  - mappings_*.json      : ข้อมูลการจับคู่ยา (Excel <-> JHCIS cdrug)',
  '  - drug_settings_*.json : การตั้งค่ายาแบ่งบรรจุ (Dual-Unit) และยาหัตถการ (Floor Stock)',
  '  - stock_counts_*.json  : ยอดยกมาและผลการตรวจนับสต็อก',
  '  - receipts_*.json      : ประวัติใบรับยาจาก รพ.แม่ข่าย',
  '  - full_snapshot_*.json : ภาพรวมข้อมูลทั้งหมดในจุดเวลาเดียว (Full Snapshot)',
  '  - catalogue_*.xlsx     : ไฟล์ Drug Catalogue ที่นำเข้า',
  '',
  'หมายเหตุ: ระบบจะหมุนเวียนสำรองข้อมูลอัตโนมัติ ไม่ต้องคอยกดสำรองเอง'
].join('\r\n');

function getBackupDir() {
  try {
    const db = require('../config/db');
    const configured = db.getConfig()?.backupDir;
    if (configured && typeof configured === 'string') {
      const trimmed = configured.trim();
      if (trimmed && !trimmed.includes('\0') && path.isAbsolute(trimmed)) {
        return path.resolve(trimmed);
      }
    }
  } catch (e) {}
  return DEFAULT_BACKUP_DIR;
}

function getIndexFile() {
  return path.join(getBackupDir(), 'backup_index.json');
}

function setBackupDirectory(newDir, { copyExisting = false, actor = 'admin' } = {}) {
  const db = require('../config/db');
  const oldDir = getBackupDir();
  const raw = String(newDir || '').trim();

  if (raw === '') {
    db.setBackupDirConfig('');
    ensureDir(DEFAULT_BACKUP_DIR);
    return {
      backupDir: DEFAULT_BACKUP_DIR,
      defaultBackupDir: DEFAULT_BACKUP_DIR,
      isCustom: false,
      copiedFiles: 0,
      message: `กลับไปใช้โฟลเดอร์สำรองข้อมูลค่าเริ่มต้น (${DEFAULT_BACKUP_DIR}) เรียบร้อยแล้ว`
    };
  }

  if (raw.includes('\0') || !path.isAbsolute(raw)) {
    const err = new Error('กรุณาระบุโฟลเดอร์ปลายทางแบบ Absolute Path ที่ถูกต้อง (เช่น D:\\Backup_DrugStore)');
    err.status = 400;
    throw err;
  }

  const resolved = path.resolve(raw);
  try {
    ensureDir(resolved);
    const probe = path.join(resolved, `.write_probe_${Date.now()}`);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.unlinkSync(probe);
  } catch (ioErr) {
    const err = new Error(`ไม่สามารถสร้างหรือเขียนไฟล์ในโฟลเดอร์ "${resolved}" ได้ (${ioErr.message})`);
    err.status = 400;
    throw err;
  }

  const readmePath = path.join(resolved, 'README.txt');
  if (!fs.existsSync(readmePath)) {
    try { fs.writeFileSync(readmePath, BACKUP_README_TEXT, 'utf8'); } catch (e) {}
  }

  let copiedFiles = 0;
  if (copyExisting && path.resolve(oldDir) !== resolved && fs.existsSync(oldDir)) {
    try {
      const entries = fs.readdirSync(oldDir);
      entries.forEach(name => {
        if (!name.endsWith('.json') && !name.endsWith('.xls') && !name.endsWith('.xlsx') && !name.endsWith('.db') && !name.endsWith('.sql')) return;
        const src = path.join(oldDir, name);
        const dst = path.join(resolved, name);
        try {
          if (fs.statSync(src).isFile() && !fs.existsSync(dst)) {
            fs.copyFileSync(src, dst);
            copiedFiles += 1;
          }
        } catch (e) {}
      });
    } catch (e) {}
  }

  db.setBackupDirConfig(resolved);
  try {
    const dualDbSyncService = require('./dualDbSyncService');
    dualDbSyncService.ensureVisibleBackupStructure(resolved);
    dualDbSyncService.syncLocalJsonToSqlite(null, { propagateDeletes: false, dbPath: dualDbSyncService.getSqliteDbPath(resolved) });
  } catch (e) {}
  console.log(`[BACKUP] 📁 เปลี่ยนโฟลเดอร์สำรองข้อมูลหลักโดย ${actor}: ${resolved} (copied=${copiedFiles})`);
  return {
    backupDir: resolved,
    defaultBackupDir: DEFAULT_BACKUP_DIR,
    isCustom: resolved !== DEFAULT_BACKUP_DIR,
    copiedFiles,
    message: `เปลี่ยนโฟลเดอร์สำรองข้อมูลหลักเป็น "${resolved}" เรียบร้อยแล้ว${copiedFiles > 0 ? ` (คัดลอกไฟล์เดิมมาด้วย ${copiedFiles} ไฟล์)` : ''}`
  };
}
const CATALOGUE_DIR = process.env.JHCIS_CATALOGUE_DIR
  ? path.resolve(process.env.JHCIS_CATALOGUE_DIR)
  : path.join(PROJECT_ROOT, 'drugcatalogue');
const RECEIVED_PDF_DIR = path.join(PROJECT_ROOT, 'received_documents', 'pdf');
const RECEIVED_EXCEL_DIR = path.join(PROJECT_ROOT, 'received_documents', 'excel');
const DATA_DIR = path.resolve(__dirname, '../data');
const LOCALDB_DIR = process.env.JHCIS_DATA_DIR
  ? path.resolve(process.env.JHCIS_DATA_DIR)
  : path.resolve(__dirname, '../data/localdb');
const MAPPINGS_FILE = process.env.JHCIS_DATA_DIR
  ? path.join(LOCALDB_DIR, 'mappings.json')
  : path.join(DATA_DIR, 'mappings.json');

const CONFIG_FILES = [
  ...(process.env.JHCIS_CONFIG_FILE ? [path.resolve(process.env.JHCIS_CONFIG_FILE)] : []),
  path.join(__dirname, '../../config.json'),
  path.join(PROJECT_ROOT, 'config.json'),
  path.join(__dirname, '../config.json')
];

function sanitizeConfigForBackup(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  const hadPassword = Boolean(parsed.password);
  const clean = { ...parsed, password: '' };
  if (hadPassword) {
    clean._passwordRedacted = true;
  }
  return clean;
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/**
 * 1. ตรวจสอบและสร้างโฟลเดอร์ที่จำเป็นทั้งหมดพร้อมคำอธิบาย README.txt
 * เรียกใช้อัตโนมัติเมื่อเซิร์ฟเวอร์เริ่มทำงาน
 */
function initAllFolders() {
  const folders = [
    {
      dir: getBackupDir(),
      readme: [
        '========================================================================',
        ' โฟลเดอร์สำรองข้อมูลระบบคลังยา JHCIS (Auto-Backup Directory)',
        '========================================================================',
        'โฟลเดอร์นี้ใช้เก็บไฟล์สำรองข้อมูลอัตโนมัติของระบบเมื่อมีการแก้ไขหรือนำเข้าข้อมูล:',
        '  - config_*.json        : การตั้งค่าระบบและการเชื่อมต่อฐานข้อมูล',
        '  - mappings_*.json      : ข้อมูลการจับคู่ยา (Excel <-> JHCIS cdrug)',
        '  - drug_settings_*.json : การตั้งค่ายาแบ่งบรรจุ (Dual-Unit) และยาหัตถการ (Floor Stock)',
        '  - stock_counts_*.json  : ยอดยกมาและผลการตรวจนับสต็อก',
        '  - receipts_*.json      : ประวัติใบรับยาจาก รพ.แม่ข่าย',
        '  - full_snapshot_*.json : ภาพรวมข้อมูลทั้งหมดในจุดเวลาเดียว (Full Snapshot)',
        '  - catalogue_*.xlsx     : ไฟล์ Drug Catalogue ที่นำเข้า',
        '',
        'หมายเหตุ: ระบบจะหมุนเวียนสำรองข้อมูลอัตโนมัติ ไม่ต้องคอยกดสำรองเอง'
      ].join('\r\n')
    },
    {
      dir: CATALOGUE_DIR,
      readme: [
        '========================================================================',
        ' โฟลเดอร์เก็บไฟล์ Drug Catalogue (รพ.สต. และ รพ.แม่ข่าย)',
        '========================================================================',
        'สามารถนำไฟล์ Excel (.xlsx, .xls) เช่น รายการยา Approved ของ รพ.สต.',
        'หรือไฟล์รายการยาสมุนไพรของ รพ.แม่ข่าย มาวางไว้ที่นี่ได้',
        'ระบบจะตรวจพบและนำไปเปรียบเทียบกับตาราง cdrug ใน JHCIS อัตโนมัติ'
      ].join('\r\n')
    },
    {
      dir: RECEIVED_PDF_DIR,
      readme: [
        '========================================================================',
        ' โฟลเดอร์เก็บเอกสารใบรับยา PDF (Received PDF Documents)',
        '========================================================================',
        'เก็บไฟล์ PDF ใบรับยาที่อัปโหลดเข้าสู่ระบบ'
      ].join('\r\n')
    },
    {
      dir: RECEIVED_EXCEL_DIR,
      readme: [
        '========================================================================',
        ' โฟลเดอร์เก็บเอกสารใบรับยา Excel (Received Excel Documents)',
        '========================================================================',
        'เก็บไฟล์ Excel ใบส่งมอบยาที่นำเข้าสู่ระบบ'
      ].join('\r\n')
    },
    {
      dir: LOCALDB_DIR,
      readme: [
        '========================================================================',
        ' ฐานข้อมูลของระบบคลังยา (Local Database)',
        '========================================================================',
        'เก็บข้อมูลทั้งหมดของระบบคลังยา (อ่านจาก JHCIS อย่างเดียว ไม่เขียนทับ JHCIS)'
      ].join('\r\n')
    }
  ];

  folders.forEach(({ dir, readme }) => {
    ensureDir(dir);
    const readmeFile = path.join(dir, 'README.txt');
    if (!fs.existsSync(readmeFile)) {
      try {
        fs.writeFileSync(readmeFile, readme, 'utf8');
      } catch (e) {}
    }
  });

  return {
    backupDir: getBackupDir(),
    catalogueDir: CATALOGUE_DIR,
    receivedPdfDir: RECEIVED_PDF_DIR,
    receivedExcelDir: RECEIVED_EXCEL_DIR,
    localDbDir: LOCALDB_DIR
  };
}

function getTimestampStr(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const year = d.getFullYear();
  const month = pad(d.getMonth() + 1);
  const day = pad(d.getDate());
  const hours = pad(d.getHours());
  const minutes = pad(d.getMinutes());
  const seconds = pad(d.getSeconds());
  return `${year}-${month}-${day}_${hours}${minutes}${seconds}`;
}

// -------------------------------------------------------------------------
// ดัชนีบันทึกประวัติการสำรองข้อมูล (backup/backup_index.json)
// -------------------------------------------------------------------------
function getBackupIndex() {
  const dir = getBackupDir();
  const indexFile = getIndexFile();
  ensureDir(dir);
  if (!fs.existsSync(indexFile)) return [];
  try {
    const raw = fs.readFileSync(indexFile, 'utf8');
    return JSON.parse(raw);
  } catch (e) {
    return [];
  }
}

function recordBackupEntry(entry) {
  try {
    const dir = getBackupDir();
    const indexFile = getIndexFile();
    ensureDir(dir);
    const history = getBackupIndex();
    history.unshift({
      id: `bk_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toISOString(),
      ...entry
    });
    // เก็บประวัติสูงสุด 300 รายการ
    if (history.length > 300) history.splice(300);
    fs.writeFileSync(indexFile, JSON.stringify(history, null, 2), 'utf8');
    pruneOldBackups(entry.type, 25);
  } catch (e) {
    console.warn('[BACKUP] Could not write backup index:', e.message);
  }
}

function pruneOldBackups(type, maxKeep = 25) {
  try {
    const dir = getBackupDir();
    const files = fs.readdirSync(dir)
      .filter(f => f.startsWith(`${type}_`) && f.endsWith('.json') && !f.includes('_latest'))
      .map(f => ({
        name: f,
        fullPath: path.join(dir, f),
        mtime: fs.statSync(path.join(dir, f)).mtimeMs
      }))
      .sort((a, b) => b.mtime - a.mtime);

    if (files.length > maxKeep) {
      files.slice(maxKeep).forEach(item => {
        try { fs.unlinkSync(item.fullPath); } catch (e) {}
      });
    }
  } catch (e) {}
}

// -------------------------------------------------------------------------
// ฟังก์ชันสำรองไฟล์ตามประเภท
// -------------------------------------------------------------------------

/**
 * 2a. สำรอง config.json (การตั้งค่าเชื่อมต่อฐานข้อมูล JHCIS / ข้อมูลหน่วยบริการ)
 */
function backupConfig(reason = 'อัปเดตการตั้งค่าระบบ', actor = 'system') {
  ensureDir(getBackupDir());
  let configPath = CONFIG_FILES.find(p => fs.existsSync(p));
  if (!configPath) return null;

  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw);
    const sanitized = sanitizeConfigForBackup(parsed);
    const safeData = {
      ...sanitized,
      _backupMeta: {
        reason,
        actor,
        backupTime: new Date().toISOString()
      }
    };

    const ts = getTimestampStr();
    const backupName = `config_${ts}.json`;
    const targetPath = path.join(getBackupDir(), backupName);
    const latestPath = path.join(getBackupDir(), 'config_latest.json');

    const jsonStr = JSON.stringify(safeData, null, 2);
    fs.writeFileSync(targetPath, jsonStr, 'utf8');
    fs.writeFileSync(latestPath, jsonStr, 'utf8');

    recordBackupEntry({
      type: 'config',
      filename: backupName,
      label: 'การตั้งค่าระบบและการเชื่อมต่อฐานข้อมูล',
      reason,
      actor,
      sizeBytes: Buffer.byteLength(jsonStr, 'utf8')
    });

    console.log(`[BACKUP] ✅ สำรองการตั้งค่าระบบเรียบร้อย: backup/${backupName}`);
    return backupName;
  } catch (err) {
    console.error('[BACKUP] Config backup failed:', err.message);
    return null;
  }
}

/**
 * 2b. สำรอง mappings.json (การจับคู่ยาประจำหน่วยบริการ)
 */
function backupMappings(reason = 'บันทึกการจับคู่ยา', actor = 'system') {
  ensureDir(getBackupDir());
  const mappingsPath = MAPPINGS_FILE;
  if (!fs.existsSync(mappingsPath)) return null;

  try {
    const raw = fs.readFileSync(mappingsPath, 'utf8');
    const ts = getTimestampStr();
    const backupName = `mappings_${ts}.json`;
    const targetPath = path.join(getBackupDir(), backupName);
    const latestPath = path.join(getBackupDir(), 'mappings_latest.json');

    fs.writeFileSync(targetPath, raw, 'utf8');
    fs.writeFileSync(latestPath, raw, 'utf8');

    let count = 0;
    try { count = JSON.parse(raw).length; } catch (e) {}

    recordBackupEntry({
      type: 'mappings',
      filename: backupName,
      label: `การจับคู่ยาประจำหน่วยบริการ (${count} รายการ)`,
      reason,
      actor,
      sizeBytes: Buffer.byteLength(raw, 'utf8')
    });

    console.log(`[BACKUP] ✅ สำรองการจับคู่ยาเรียบร้อย: backup/${backupName} (${count} รายการ)`);
    return backupName;
  } catch (err) {
    console.error('[BACKUP] Mappings backup failed:', err.message);
    return null;
  }
}

/**
 * 2c. สำรอง drug_settings.json (ยาแบ่งบรรจุ 500g->10g, ยาหัตถการ Lidocaine)
 */
function backupDrugSettings(reason = 'ตั้งค่ายาแบ่งบรรจุ/ยาหัตถการ', actor = 'system') {
  ensureDir(getBackupDir());
  const settingsPath = path.join(LOCALDB_DIR, 'drug_settings.json');
  if (!fs.existsSync(settingsPath)) return null;

  try {
    const raw = fs.readFileSync(settingsPath, 'utf8');
    const ts = getTimestampStr();
    const backupName = `drug_settings_${ts}.json`;
    const targetPath = path.join(getBackupDir(), backupName);
    const latestPath = path.join(getBackupDir(), 'drug_settings_latest.json');

    fs.writeFileSync(targetPath, raw, 'utf8');
    fs.writeFileSync(latestPath, raw, 'utf8');

    let count = 0;
    try { count = Object.keys(JSON.parse(raw)).length; } catch (e) {}

    recordBackupEntry({
      type: 'drug_settings',
      filename: backupName,
      label: `การตั้งค่ายาเฉพาะ (${count} รายการ)`,
      reason,
      actor,
      sizeBytes: Buffer.byteLength(raw, 'utf8')
    });

    return backupName;
  } catch (err) {
    console.error('[BACKUP] Drug settings backup failed:', err.message);
    return null;
  }
}

/**
 * 2d. สำรอง stock_counts.json (ยอดยกมาและการตรวจนับสต็อก)
 */
function backupStockCounts(reason = 'นำเข้า/ปรับปรุงยอดยกมา', actor = 'system') {
  ensureDir(getBackupDir());
  const countsPath = path.join(LOCALDB_DIR, 'stock_counts.json');
  if (!fs.existsSync(countsPath)) return null;

  try {
    const raw = fs.readFileSync(countsPath, 'utf8');
    const ts = getTimestampStr();
    const backupName = `stock_counts_${ts}.json`;
    const targetPath = path.join(getBackupDir(), backupName);
    const latestPath = path.join(getBackupDir(), 'stock_counts_latest.json');

    fs.writeFileSync(targetPath, raw, 'utf8');
    fs.writeFileSync(latestPath, raw, 'utf8');

    let count = 0;
    try { count = Object.keys(JSON.parse(raw)).length; } catch (e) {}

    recordBackupEntry({
      type: 'stock_counts',
      filename: backupName,
      label: `ยอดยกมา/ตรวจนับสต็อก (${count} รายการ)`,
      reason,
      actor,
      sizeBytes: Buffer.byteLength(raw, 'utf8')
    });

    console.log(`[BACKUP] ✅ สำรองยอดยกมาเรียบร้อย: backup/${backupName} (${count} รายการ)`);
    return backupName;
  } catch (err) {
    console.error('[BACKUP] Stock counts backup failed:', err.message);
    return null;
  }
}

/**
 * 2e. สำรอง receipts.json (ประวัติใบรับยา)
 */
function backupReceipts(reason = 'นำเข้าใบรับยา', actor = 'system') {
  ensureDir(getBackupDir());
  const receiptsPath = path.join(LOCALDB_DIR, 'receipts.json');
  if (!fs.existsSync(receiptsPath)) return null;

  try {
    const raw = fs.readFileSync(receiptsPath, 'utf8');
    const ts = getTimestampStr();
    const backupName = `receipts_${ts}.json`;
    const targetPath = path.join(getBackupDir(), backupName);
    const latestPath = path.join(getBackupDir(), 'receipts_latest.json');

    fs.writeFileSync(targetPath, raw, 'utf8');
    fs.writeFileSync(latestPath, raw, 'utf8');

    let count = 0;
    try { count = JSON.parse(raw).length; } catch (e) {}

    recordBackupEntry({
      type: 'receipts',
      filename: backupName,
      label: `ประวัติใบรับยา (${count} ใบ)`,
      reason,
      actor,
      sizeBytes: Buffer.byteLength(raw, 'utf8')
    });

    return backupName;
  } catch (err) {
    console.error('[BACKUP] Receipts backup failed:', err.message);
    return null;
  }
}

/**
 * 2e-2. สำรอง substock_transfers.json (ประวัติการเบิกยาคลังในไปเคาน์เตอร์)
 */
function backupSubstockTransfers(reason = 'บันทึกเบิกยาคลังใน', actor = 'system') {
  ensureDir(getBackupDir());
  const transfersPath = path.join(LOCALDB_DIR, 'substock_transfers.json');
  if (!fs.existsSync(transfersPath)) return null;

  try {
    const raw = fs.readFileSync(transfersPath, 'utf8');
    const ts = getTimestampStr();
    const backupName = `substock_transfers_${ts}.json`;
    const targetPath = path.join(getBackupDir(), backupName);
    const latestPath = path.join(getBackupDir(), 'substock_transfers_latest.json');

    fs.writeFileSync(targetPath, raw, 'utf8');
    fs.writeFileSync(latestPath, raw, 'utf8');

    let count = 0;
    try { count = JSON.parse(raw).length; } catch (e) {}

    recordBackupEntry({
      type: 'substock_transfers',
      filename: backupName,
      label: `ประวัติเบิกยาคลังในไปเคาน์เตอร์ (${count} รายการ)`,
      reason,
      actor,
      sizeBytes: Buffer.byteLength(raw, 'utf8')
    });

    return backupName;
  } catch (err) {
    console.error('[BACKUP] Substock transfers backup failed:', err.message);
    return null;
  }
}

/**
 * 2e-3. สำรอง fiscal_years.json (ข้อมูลปีงบประมาณและประวัติปิดงวด/ยกยอด)
 */
function backupFiscalYears(reason = 'อัปเดตปีงบประมาณ', actor = 'system') {
  ensureDir(getBackupDir());
  const fyPath = path.join(LOCALDB_DIR, 'fiscal_years.json');
  if (!fs.existsSync(fyPath)) return null;

  try {
    const raw = fs.readFileSync(fyPath, 'utf8');
    const ts = getTimestampStr();
    const backupName = `fiscal_years_${ts}.json`;
    const targetPath = path.join(getBackupDir(), backupName);
    const latestPath = path.join(getBackupDir(), 'fiscal_years_latest.json');

    fs.writeFileSync(targetPath, raw, 'utf8');
    fs.writeFileSync(latestPath, raw, 'utf8');

    let yearCount = 0;
    try { yearCount = Object.keys(JSON.parse(raw)?.years || {}).length; } catch (e) {}

    recordBackupEntry({
      type: 'fiscal_years',
      filename: backupName,
      label: `ข้อมูลปีงบประมาณและยอดยกมาแต่ละปี (${yearCount} ปี)`,
      reason,
      actor,
      sizeBytes: Buffer.byteLength(raw, 'utf8')
    });

    return backupName;
  } catch (err) {
    console.error('[BACKUP] Fiscal years backup failed:', err.message);
    return null;
  }
}

/**
 * 2f. สำรองไฟล์ Drug Catalogue ที่ผู้ใช้อัปโหลด
 */
function backupCatalogue(sourcePathOrBuffer, filename, reason = 'อัปโหลด Drug Catalogue', actor = 'system') {
  ensureDir(getBackupDir());
  try {
    const ts = getTimestampStr();
    const safeName = path.basename(filename).replace(/[^a-zA-Z0-9_\u0E00-\u0E7F.-]/g, '_');
    const backupName = `catalogue_${ts}_${safeName}`;
    const targetPath = path.join(getBackupDir(), backupName);

    if (Buffer.isBuffer(sourcePathOrBuffer)) {
      fs.writeFileSync(targetPath, sourcePathOrBuffer);
    } else if (typeof sourcePathOrBuffer === 'string' && fs.existsSync(sourcePathOrBuffer)) {
      fs.copyFileSync(sourcePathOrBuffer, targetPath);
    }

    recordBackupEntry({
      type: 'catalogue',
      filename: backupName,
      label: `ไฟล์แคตตาล็อกยา: ${filename}`,
      reason,
      actor,
      sizeBytes: fs.existsSync(targetPath) ? fs.statSync(targetPath).size : 0
    });

    console.log(`[BACKUP] ✅ สำรองไฟล์ Drug Catalogue เรียบร้อย: backup/${backupName}`);
    return backupName;
  } catch (err) {
    console.error('[BACKUP] Catalogue backup failed:', err.message);
    return null;
  }
}

function isPlainObject(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function readJsonFileSafe(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    const raw = fs.readFileSync(filePath, 'utf8').trim().replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    return parsed === null || parsed === undefined ? fallback : parsed;
  } catch (e) {
    return fallback;
  }
}

const DEFAULT_SAFETY_SETTINGS = {
  customNsaids: [],
  customDiuretics: [],
  customAceiArb: [],
  excludedDrugs: [],
  customConflictPairs: []
};

function readDrugCatalogues() {
  const result = { meta: {}, files: {} };
  if (!fs.existsSync(CATALOGUE_DIR)) return result;
  const metaPath = path.join(CATALOGUE_DIR, '_catalogue_meta.json');
  const parsedMeta = readJsonFileSafe(metaPath, {});
  if (isPlainObject(parsedMeta)) result.meta = parsedMeta;

  try {
    const entries = fs.readdirSync(CATALOGUE_DIR);
    entries.forEach(name => {
      if (name.startsWith('.') || name.startsWith('_catalogue_meta') || !name.endsWith('.json')) return;
      const parsed = readJsonFileSafe(path.join(CATALOGUE_DIR, name), null);
      if (parsed !== null) {
        result.files[name] = parsed;
      }
    });
  } catch (e) {}
  return result;
}

function countSafetySettings(s) {
  if (!isPlainObject(s)) return 0;
  let total = 0;
  ['customNsaids', 'customDiuretics', 'customAceiArb', 'excludedDrugs', 'customConflictPairs'].forEach(k => {
    if (Array.isArray(s[k])) total += s[k].length;
  });
  return total;
}

function readCurrentState() {
  const configPath = CONFIG_FILES.find(p => fs.existsSync(p));
  const rawConfig = configPath ? readJsonFileSafe(configPath, null) : null;
  const stockCountsRaw = readJsonFileSafe(path.join(LOCALDB_DIR, 'stock_counts.json'), {});
  const stockCountsAuditRaw = readJsonFileSafe(path.join(LOCALDB_DIR, 'stock_counts_audit.json'), []);
  const receiptsRaw = readJsonFileSafe(path.join(LOCALDB_DIR, 'receipts.json'), []);
  const substockRaw = readJsonFileSafe(path.join(LOCALDB_DIR, 'substock_transfers.json'), []);
  const adjustmentsRaw = readJsonFileSafe(path.join(LOCALDB_DIR, 'adjustments.json'), []);
  const drugSettingsRaw = readJsonFileSafe(path.join(LOCALDB_DIR, 'drug_settings.json'), {});
  const fiscalYearsRaw = readJsonFileSafe(path.join(LOCALDB_DIR, 'fiscal_years.json'), { activeFy: null, years: {} });
  const mappingsRaw = readJsonFileSafe(MAPPINGS_FILE, []);
  const safetyRaw = readJsonFileSafe(path.join(LOCALDB_DIR, 'safety_settings.json'), { ...DEFAULT_SAFETY_SETTINGS });

  return {
    config: rawConfig ? sanitizeConfigForBackup(rawConfig) : null,
    stockCounts: isPlainObject(stockCountsRaw) ? stockCountsRaw : {},
    stockCountsAudit: Array.isArray(stockCountsAuditRaw) ? stockCountsAuditRaw : [],
    receipts: Array.isArray(receiptsRaw) ? receiptsRaw : [],
    substockTransfers: Array.isArray(substockRaw) ? substockRaw : [],
    adjustments: Array.isArray(adjustmentsRaw) ? adjustmentsRaw : [],
    drugSettings: isPlainObject(drugSettingsRaw) ? drugSettingsRaw : {},
    fiscalYears: isPlainObject(fiscalYearsRaw) ? fiscalYearsRaw : { activeFy: null, years: {} },
    mappings: Array.isArray(mappingsRaw) ? mappingsRaw : [],
    safetySettings: isPlainObject(safetyRaw) ? { ...DEFAULT_SAFETY_SETTINGS, ...safetyRaw } : { ...DEFAULT_SAFETY_SETTINGS },
    drugCatalogues: readDrugCatalogues()
  };
}

function getLiveBackupSummary() {
  ensureDir(getBackupDir());
  const state = readCurrentState();
  return {
    backupDir: getBackupDir(),
    counts: {
      stockCounts: Object.keys(state.stockCounts).length,
      stockCountsAudit: state.stockCountsAudit.length,
      receipts: state.receipts.length,
      receiptItems: state.receipts.reduce((s, r) => s + (Array.isArray(r?.items) ? r.items.length : 0), 0),
      substockTransfers: state.substockTransfers.length,
      adjustments: state.adjustments.length,
      drugSettings: Object.keys(state.drugSettings).length,
      fiscalYears: isPlainObject(state.fiscalYears?.years) ? Object.keys(state.fiscalYears.years).length : 0,
      mappings: state.mappings.length,
      safetySettings: countSafetySettings(state.safetySettings),
      drugCatalogues: Object.keys(state.drugCatalogues.files || {}).length
    }
  };
}

function buildSeparatedFilesMap(snapshot) {
  const entries = [
    { relativePath: 'full_snapshot.json', content: JSON.stringify(snapshot, null, 2) },
    { relativePath: 'stock_counts.json', content: JSON.stringify(snapshot.stockCounts || {}, null, 2) },
    { relativePath: 'stock_counts_audit.json', content: JSON.stringify(snapshot.stockCountsAudit || [], null, 2) },
    { relativePath: 'receipts.json', content: JSON.stringify(snapshot.receipts || [], null, 2) },
    { relativePath: 'substock_transfers.json', content: JSON.stringify(snapshot.substockTransfers || [], null, 2) },
    { relativePath: 'adjustments.json', content: JSON.stringify(snapshot.adjustments || [], null, 2) },
    { relativePath: 'mappings.json', content: JSON.stringify(snapshot.mappings || [], null, 2) },
    { relativePath: 'drug_settings.json', content: JSON.stringify(snapshot.drugSettings || {}, null, 2) },
    { relativePath: 'fiscal_years.json', content: JSON.stringify(snapshot.fiscalYears || { activeFy: null, years: {} }, null, 2) },
    { relativePath: 'safety_settings.json', content: JSON.stringify(snapshot.safetySettings || DEFAULT_SAFETY_SETTINGS, null, 2) },
    { relativePath: 'config.json', content: JSON.stringify(snapshot.config || {}, null, 2) }
  ];

  const catMeta = snapshot.drugCatalogues?.meta || {};
  const catFiles = snapshot.drugCatalogues?.files || {};
  entries.push({
    relativePath: 'drugcatalogue/_catalogue_meta.json',
    content: JSON.stringify(catMeta, null, 2)
  });
  Object.keys(catFiles).forEach(fname => {
    const safeName = path.basename(fname);
    if (!safeName || safeName.startsWith('.') || safeName.startsWith('_catalogue_meta')) return;
    entries.push({
      relativePath: `drugcatalogue/${safeName}`,
      content: JSON.stringify(catFiles[fname], null, 2)
    });
  });

  entries.push({
    relativePath: 'README.txt',
    content: [
      '========================================================================',
      ' ชุดไฟล์สำรองข้อมูลแบบแยกหมวด (JHCIS Drug Store Separated Backup)',
      '========================================================================',
      `เวลาที่สำรอง: ${snapshot.createdAt || ''}`,
      `หมายเหตุ: ${snapshot.reason || ''}`,
      `ผู้สำรอง: ${snapshot.actor || ''}`,
      '',
      'ไฟล์ภายในโฟลเดอร์นี้:',
      '  - full_snapshot.json       : ไฟล์รวมทุกหมวด (ใช้ Restore ครั้งเดียวได้ครบทั้งหมด)',
      '  - stock_counts.json        : สต็อกยกมา / ผลตรวจนับ',
      '  - stock_counts_audit.json  : ประวัติการตรวจนับ',
      '  - receipts.json            : ใบรับยาจาก รพ.แม่ข่าย',
      '  - substock_transfers.json  : ประวัติเบิกยาคลังใน (QR)',
      '  - adjustments.json         : รายการปรับปรุง / ตัดจำหน่าย',
      '  - mappings.json            : การจับคู่ยา (Excel <-> JHCIS)',
      '  - drug_settings.json       : ตั้งค่ายาเฉพาะ / ขวดใช้ร่วม / BUD',
      '  - fiscal_years.json        : ข้อมูลปีงบประมาณและยอดยกมาแต่ละปี',
      '  - safety_settings.json     : ตั้งค่าเฝ้าระวังยา (Triple Whammy / คู่ยา)',
      '  - config.json              : ข้อมูลหน่วยบริการ (ซ่อนรหัสผ่าน DB แล้ว)',
      '  - drugcatalogue/           : ไฟล์ Drug Catalogue และ _catalogue_meta.json',
      '',
      'วิธีกู้คืน (Restore):',
      '  เปิดหน้า ตั้งค่า JHCIS -> กดปุ่ม "กู้คืนข้อมูลจากไฟล์ (Restore)"',
      '  แล้วเลือก full_snapshot.json (ทั้งระบบ) หรือเลือกเฉพาะไฟล์หมวดที่ต้องการได้เลย'
    ].join('\r\n')
  });

  return entries;
}

/**
 * 2g. สร้างภาพรวมสำรองข้อมูลทั้งหมดในจุดเวลาเดียว (Full System Snapshot)
 * รองรับ options: { targetDir, format: 'single' | 'separated', setAsDefault, returnSnapshot }
 */
function createFullSnapshot(reason = 'สำรองข้อมูลทั้งหมด', actor = 'system', options = {}) {
  try {
    const rawTarget = options && options.targetDir !== undefined && options.targetDir !== null
      ? String(options.targetDir).trim()
      : '';

    if (options?.setAsDefault && rawTarget) {
      setBackupDirectory(rawTarget, { copyExisting: false, actor });
    }

    const activeBackupDir = getBackupDir();
    ensureDir(activeBackupDir);

    const state = readCurrentState();
    const snapshot = {
      schemaVersion: 2,
      version: '1.1.0',
      createdAt: new Date().toISOString(),
      reason,
      actor,
      system: {
        nodeVersion: process.version,
        platform: process.platform
      },
      config: state.config,
      mappings: state.mappings,
      drugSettings: state.drugSettings,
      stockCounts: state.stockCounts,
      stockCountsSummary: {
        totalItems: Object.keys(state.stockCounts).length,
        keys: Object.keys(state.stockCounts).slice(0, 100)
      },
      stockCountsAudit: state.stockCountsAudit,
      receipts: state.receipts,
      receiptsSummary: {
        totalReceipts: state.receipts.length,
        totalItems: state.receipts.reduce((s, r) => s + (Array.isArray(r?.items) ? r.items.length : 0), 0)
      },
      substockTransfers: state.substockTransfers,
      substockTransfersCount: state.substockTransfers.length,
      adjustments: state.adjustments,
      fiscalYears: fs.existsSync(path.join(LOCALDB_DIR, 'fiscal_years.json')) ? state.fiscalYears : null,
      safetySettings: state.safetySettings,
      drugCatalogues: state.drugCatalogues
    };

    const summary = {
      stockCounts: Object.keys(snapshot.stockCounts).length,
      stockCountsAudit: snapshot.stockCountsAudit.length,
      receipts: snapshot.receipts.length,
      receiptItems: snapshot.receiptsSummary.totalItems,
      substockTransfers: snapshot.substockTransfers.length,
      adjustments: snapshot.adjustments.length,
      drugSettings: Object.keys(snapshot.drugSettings).length,
      fiscalYears: isPlainObject(snapshot.fiscalYears?.years) ? Object.keys(snapshot.fiscalYears.years).length : 0,
      mappings: snapshot.mappings.length,
      safetySettings: countSafetySettings(snapshot.safetySettings),
      drugCatalogues: Object.keys(snapshot.drugCatalogues.files || {}).length
    };

    const ts = getTimestampStr(new Date(snapshot.createdAt));
    const backupName = `full_snapshot_${ts}.json`;
    const targetPath = path.join(activeBackupDir, backupName);
    const latestPath = path.join(activeBackupDir, 'full_snapshot_latest.json');

    let resolvedTargetDir = null;
    let customSavedPath = null;
    if (rawTarget) {
      if (rawTarget.includes('\0') || !path.isAbsolute(rawTarget)) {
        const err = new Error('กรุณาระบุโฟลเดอร์ปลายทางแบบ Absolute Path ที่ถูกต้อง (เช่น D:\\Backup_DrugStore)');
        err.status = 400;
        throw err;
      }
      resolvedTargetDir = path.resolve(rawTarget);
      ensureDir(resolvedTargetDir);
      customSavedPath = path.join(resolvedTargetDir, backupName);
    }

    const jsonStr = JSON.stringify(snapshot, null, 2);
    const sizeBytes = Buffer.byteLength(jsonStr, 'utf8');
    fs.writeFileSync(targetPath, jsonStr, 'utf8');
    fs.writeFileSync(latestPath, jsonStr, 'utf8');

    if (customSavedPath && path.resolve(customSavedPath) !== path.resolve(targetPath)) {
      fs.writeFileSync(customSavedPath, jsonStr, 'utf8');
    }

    let bundleFolderName = null;
    let bundleFolderPath = null;
    let separatedFileCount = 0;
    if (options?.format === 'separated') {
      const bundleBaseDir = resolvedTargetDir || activeBackupDir;
      bundleFolderName = `Backup_${ts}`;
      bundleFolderPath = path.join(bundleBaseDir, bundleFolderName);
      ensureDir(bundleFolderPath);
      const separatedEntries = buildSeparatedFilesMap(snapshot);
      separatedEntries.forEach(entry => {
        const outPath = path.join(bundleFolderPath, entry.relativePath);
        ensureDir(path.dirname(outPath));
        fs.writeFileSync(outPath, entry.content, 'utf8');
        separatedFileCount += 1;
      });
    }

    recordBackupEntry({
      type: 'full_snapshot',
      filename: backupName,
      label: bundleFolderName
        ? `ภาพรวมครบวงจร + แยกไฟล์ (${bundleFolderName})`
        : 'ภาพรวมข้อมูลระบบครบวงจร (Full Snapshot)',
      reason: bundleFolderPath
        ? `${reason} (แยกไฟล์ไว้ที่: ${bundleFolderPath})`
        : (customSavedPath ? `${reason} (สำเนาที่: ${customSavedPath})` : reason),
      actor,
      sizeBytes
    });

    console.log(`[BACKUP] 🌟 สร้าง Full System Snapshot เรียบร้อย: ${targetPath}${bundleFolderPath ? ` + separated(${bundleFolderPath})` : ''}`);
    return {
      success: true,
      filename: backupName,
      path: targetPath,
      backupDir: activeBackupDir,
      customSavedPath: customSavedPath || (resolvedTargetDir ? path.join(resolvedTargetDir, backupName) : null),
      bundleFolderName,
      bundleFolderPath,
      separatedFileCount,
      sizeBytes,
      createdAt: snapshot.createdAt,
      summary,
      ...(options && options.returnSnapshot ? { snapshot } : {})
    };
  } catch (err) {
    console.error('[BACKUP] Full snapshot failed:', err.message);
    throw err;
  }
}

/**
 * 3. รายการไฟล์สำรองข้อมูลทั้งหมด
 */
function listBackups() {
  const activeBackupDir = getBackupDir();
  ensureDir(activeBackupDir);
  const index = getBackupIndex();
  const indexMap = new Map(index.map(i => [i.filename, i]));

  const files = fs.readdirSync(activeBackupDir)
    .filter(f => (f.endsWith('.json') || f.endsWith('.xlsx') || f.endsWith('.xls')) && f !== 'backup_index.json')
    .map(filename => {
      const fullPath = path.join(activeBackupDir, filename);
      const stat = fs.statSync(fullPath);
      const meta = indexMap.get(filename) || {};
      const isLatest = filename.includes('_latest');

      let type = meta.type || 'unknown';
      if (filename.startsWith('config_')) type = 'config';
      else if (filename.startsWith('mappings_')) type = 'mappings';
      else if (filename.startsWith('drug_settings_')) type = 'drug_settings';
      else if (filename.startsWith('stock_counts_')) type = 'stock_counts';
      else if (filename.startsWith('receipts_')) type = 'receipts';
      else if (filename.startsWith('substock_transfers_')) type = 'substock_transfers';
      else if (filename.startsWith('fiscal_years_')) type = 'fiscal_years';
      else if (filename.startsWith('catalogue_')) type = 'catalogue';
      else if (filename.startsWith('full_snapshot_')) type = 'full_snapshot';

      return {
        filename,
        fullPath,
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        isLatest,
        type,
        label: meta.label || filename,
        reason: meta.reason || (isLatest ? 'ไฟล์สำรองล่าสุด' : 'สำรองอัตโนมัติ'),
        actor: meta.actor || 'system'
      };
    })
    .sort((a, b) => new Date(b.modifiedAt) - new Date(a.modifiedAt));

  return {
    backupDir: activeBackupDir,
    defaultBackupDir: DEFAULT_BACKUP_DIR,
    isCustomBackupDir: path.resolve(activeBackupDir) !== path.resolve(DEFAULT_BACKUP_DIR),
    totalFiles: files.length,
    files
  };
}

function writeJsonSafe(filePath, data) {
  ensureDir(path.dirname(filePath));
  const jsonStr = JSON.stringify(data, null, 2);
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, jsonStr, 'utf8');
  try {
    fs.renameSync(tmp, filePath);
  } catch (err) {
    if (err.code === 'EPERM' || err.code === 'EBUSY') {
      fs.copyFileSync(tmp, filePath);
      try { fs.unlinkSync(tmp); } catch (e) {}
    } else {
      throw err;
    }
  }
}

const VALID_RESTORE_MODES = ['new_only', 'merge_overwrite', 'replace_all'];

const SECTION_META = {
  stockCounts: { label: 'สต็อกยกมา / ผลตรวจนับ', unit: 'รายการ' },
  stockCountsAudit: { label: 'ประวัติการตรวจนับ', unit: 'รายการ' },
  receipts: { label: 'ใบรับยาจาก รพ.แม่ข่าย', unit: 'ใบ' },
  substockTransfers: { label: 'ประวัติเบิกคลังใน (QR)', unit: 'รายการ' },
  adjustments: { label: 'รายการปรับปรุง/ตัดจำหน่าย', unit: 'รายการ' },
  drugSettings: { label: 'ตั้งค่ายาเฉพาะ/ขวดใช้ร่วม', unit: 'รายการ' },
  fiscalYears: { label: 'ข้อมูลปีงบประมาณ', unit: 'ปี' },
  mappings: { label: 'การจับคู่ยา (Mappings)', unit: 'รายการ' },
  safetySettings: { label: 'ตั้งค่าเฝ้าระวังยา (Safety)', unit: 'รายการ' },
  drugCatalogues: { label: 'ไฟล์ Drug Catalogue', unit: 'ไฟล์' }
};

const RECOGNIZED_KEYS = Object.keys(SECTION_META);

function getReceiptKey(r) {
  return String(r?.receiveno || '').trim() || `${r?.receivedate || ''}|${r?.supplier || ''}|${r?.createdAt || ''}`;
}

function getSubstockKey(t) {
  return String(t?.id || t?.transferNo || '').trim() || `${t?.date || ''}|${t?.drugcode || ''}|${t?.lotno || ''}|${t?.amount || ''}|${t?.createdAt || ''}`;
}

function getAdjustmentKey(a) {
  return String(a?.id || '').trim() || `${a?.date || ''}|${a?.drugcode || ''}|${a?.category || ''}|${a?.quantity || ''}|${a?.createdAt || ''}`;
}

function getMappingKey(m) {
  const pcu = String(m?.pcucode || '').trim();
  const hos = String(m?.hosdrugcode || '').trim().toLowerCase();
  const name = String(m?.hospitalDrugName || m?.drugname || '').trim().toLowerCase();
  if (hos || name) return `${pcu}|${hos}|${name}`;
  return String(m?.id || JSON.stringify(m));
}

function getCountAuditKey(a) {
  return `${a?.ts || ''}|${a?.drugcode || ''}|${a?.action || ''}|${a?.totalAmount ?? ''}`;
}

function getSafetyPairKey(p) {
  const a = String(p?.drugcode_a || '').trim().toLowerCase();
  const b = String(p?.drugcode_b || '').trim().toLowerCase();
  return `pair:${[a, b].sort().join('|')}`;
}

function diffKeySets(existingKeys, incomingKeys) {
  const existingSet = new Set(existingKeys);
  const incomingSet = new Set(incomingKeys);
  let newItems = 0;
  let conflicts = 0;
  let existingOnly = 0;
  incomingSet.forEach(k => {
    if (existingSet.has(k)) conflicts += 1;
    else newItems += 1;
  });
  existingSet.forEach(k => {
    if (!incomingSet.has(k)) existingOnly += 1;
  });
  return {
    existing: existingSet.size,
    incoming: incomingSet.size,
    newItems,
    conflicts,
    existingOnly
  };
}

function mergeObjectSection(existingObj, incomingObj, mode) {
  const cur = isPlainObject(existingObj) ? existingObj : {};
  const inc = isPlainObject(incomingObj) ? incomingObj : {};
  const curKeys = Object.keys(cur);
  const incKeys = Object.keys(inc);
  const diff = diffKeySets(curKeys, incKeys);

  if (mode === 'replace_all') {
    return {
      result: { ...inc },
      stats: { added: diff.newItems, overwritten: diff.conflicts, skipped: 0, kept: 0, replacedRemoved: diff.existingOnly }
    };
  }
  const result = { ...cur };
  let added = 0;
  let overwritten = 0;
  let skipped = 0;
  incKeys.forEach(k => {
    if (Object.prototype.hasOwnProperty.call(cur, k)) {
      if (mode === 'merge_overwrite') {
        result[k] = inc[k];
        overwritten += 1;
      } else {
        skipped += 1;
      }
    } else {
      result[k] = inc[k];
      added += 1;
    }
  });
  return {
    result,
    stats: { added, overwritten, skipped, kept: diff.existingOnly, replacedRemoved: 0 }
  };
}

function mergeArraySection(existingArr, incomingArr, keyFn, mode) {
  const cur = Array.isArray(existingArr) ? existingArr : [];
  const inc = Array.isArray(incomingArr) ? incomingArr : [];
  const curKeys = cur.map(keyFn);
  const incKeys = inc.map(keyFn);
  const diff = diffKeySets(curKeys, incKeys);

  if (mode === 'replace_all') {
    return {
      result: [...inc],
      stats: { added: diff.newItems, overwritten: diff.conflicts, skipped: 0, kept: 0, replacedRemoved: diff.existingOnly }
    };
  }

  const indexByKey = new Map();
  const result = [];
  cur.forEach(item => {
    const k = keyFn(item);
    indexByKey.set(k, result.length);
    result.push(item);
  });

  let added = 0;
  let overwritten = 0;
  let skipped = 0;
  const seenIncoming = new Set();
  inc.forEach(item => {
    const k = keyFn(item);
    if (seenIncoming.has(k)) {
      if (mode === 'merge_overwrite') {
        result[indexByKey.get(k)] = item;
      }
      return;
    }
    seenIncoming.add(k);
    if (indexByKey.has(k)) {
      if (mode === 'merge_overwrite') {
        result[indexByKey.get(k)] = item;
        overwritten += 1;
      } else {
        skipped += 1;
      }
    } else {
      indexByKey.set(k, result.length);
      result.push(item);
      added += 1;
    }
  });

  return {
    result,
    stats: { added, overwritten, skipped, kept: diff.existingOnly, replacedRemoved: 0 }
  };
}

function extractSafetyKeys(safetyObj) {
  if (!isPlainObject(safetyObj)) return [];
  const keys = [];
  ['customNsaids', 'customDiuretics', 'customAceiArb', 'excludedDrugs'].forEach(group => {
    if (Array.isArray(safetyObj[group])) {
      safetyObj[group].forEach(code => keys.push(`${group}:${String(code).trim()}`));
    }
  });
  if (Array.isArray(safetyObj.customConflictPairs)) {
    safetyObj.customConflictPairs.forEach(p => keys.push(getSafetyPairKey(p)));
  }
  return keys;
}

function mergeSafetySettings(existingObj, incomingObj, mode) {
  const cur = { ...DEFAULT_SAFETY_SETTINGS, ...(isPlainObject(existingObj) ? existingObj : {}) };
  const inc = { ...DEFAULT_SAFETY_SETTINGS, ...(isPlainObject(incomingObj) ? incomingObj : {}) };
  if (mode === 'replace_all') {
    const diff = diffKeySets(extractSafetyKeys(cur), extractSafetyKeys(inc));
    return {
      result: inc,
      stats: { added: diff.newItems, overwritten: diff.conflicts, skipped: 0, kept: 0, replacedRemoved: diff.existingOnly }
    };
  }
  const result = {};
  let added = 0;
  let overwritten = 0;
  let skipped = 0;
  let kept = 0;

  ['customNsaids', 'customDiuretics', 'customAceiArb', 'excludedDrugs'].forEach(group => {
    const merged = mergeArraySection(cur[group], inc[group], c => String(c).trim(), mode);
    result[group] = merged.result;
    added += merged.stats.added;
    overwritten += merged.stats.overwritten;
    skipped += merged.stats.skipped;
    kept += merged.stats.kept;
  });
  const mergedPairs = mergeArraySection(cur.customConflictPairs, inc.customConflictPairs, getSafetyPairKey, mode);
  result.customConflictPairs = mergedPairs.result;
  added += mergedPairs.stats.added;
  overwritten += mergedPairs.stats.overwritten;
  skipped += mergedPairs.stats.skipped;
  kept += mergedPairs.stats.kept;

  return {
    result,
    stats: { added, overwritten, skipped, kept, replacedRemoved: 0 }
  };
}

function normalizeCatalogueBaseName(filename) {
  return path.basename(String(filename || '')).replace(/\.[^/.]+$/, '');
}

function normalizeUploadedJsonToSnapshot(parsed, sourceFilename = '') {
  if (isPlainObject(parsed) && RECOGNIZED_KEYS.some(k => parsed[k] !== undefined && parsed[k] !== null)) {
    return parsed;
  }
  const base = path.basename(String(sourceFilename || '')).toLowerCase();
  if (base.startsWith('stock_counts_audit') && Array.isArray(parsed)) return { stockCountsAudit: parsed };
  if (base.startsWith('stock_counts') && isPlainObject(parsed)) return { stockCounts: parsed };
  if (base.startsWith('receipts') && Array.isArray(parsed)) return { receipts: parsed };
  if (base.startsWith('substock_transfers') && Array.isArray(parsed)) return { substockTransfers: parsed };
  if (base.startsWith('adjustments') && Array.isArray(parsed)) return { adjustments: parsed };
  if (base.startsWith('mappings') && Array.isArray(parsed)) return { mappings: parsed };
  if (base.startsWith('drug_settings') && isPlainObject(parsed)) return { drugSettings: parsed };
  if (base.startsWith('fiscal_years') && isPlainObject(parsed)) return { fiscalYears: parsed };
  if (base.startsWith('safety_settings') && isPlainObject(parsed)) return { safetySettings: parsed };
  return parsed;
}

function normalizeSingleBackupToSnapshot(filename) {
  const safeFilename = path.basename(String(filename || ''));
  const sourcePath = path.join(getBackupDir(), safeFilename);
  if (!fs.existsSync(sourcePath)) {
    const err = new Error(`ไม่พบไฟล์สำรอง "${safeFilename}" ในโฟลเดอร์ backup`);
    err.status = 404;
    throw err;
  }
  const parsed = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
  if (safeFilename.startsWith('full_snapshot_')) return parsed;
  const wrapped = normalizeUploadedJsonToSnapshot(parsed, safeFilename);
  if (isPlainObject(wrapped) && RECOGNIZED_KEYS.some(k => wrapped[k] !== undefined && wrapped[k] !== null)) {
    return wrapped;
  }
  const err = new Error(`ไม่รองรับการตรวจสอบ/กู้คืนสำหรับไฟล์ประเภทนี้ (${safeFilename})`);
  err.status = 400;
  throw err;
}

/**
 * 3b. ตรวจสอบเปรียบเทียบไฟล์สำรองกับข้อมูลปัจจุบันก่อนกู้คืน (Pre-Restore Diff Preview)
 */
function previewRestoreSnapshot({ snapshot, filename, sourceFilename } = {}) {
  const resolved = snapshot !== undefined && snapshot !== null
    ? normalizeUploadedJsonToSnapshot(snapshot, sourceFilename || filename || '')
    : (filename ? normalizeSingleBackupToSnapshot(filename) : null);

  if (!isPlainObject(resolved)) {
    const err = new Error('กรุณาเลือกไฟล์ Snapshot (.json) หรือไฟล์สำรองข้อมูลที่ถูกต้อง');
    err.status = 400;
    throw err;
  }

  const hasAnySection = RECOGNIZED_KEYS.some(k => resolved[k] !== undefined && resolved[k] !== null);
  if (!hasAnySection) {
    const err = new Error('ไม่พบข้อมูลคลังยา (stockCounts, receipts, mappings ฯลฯ) ในไฟล์สำรองที่เลือก');
    err.status = 400;
    throw err;
  }

  const current = readCurrentState();
  const sections = [];
  const totals = { existing: 0, incoming: 0, newItems: 0, conflicts: 0, existingOnly: 0 };

  const pushSection = (key, diff) => {
    sections.push({
      key,
      label: SECTION_META[key].label,
      unit: SECTION_META[key].unit,
      ...diff,
      includedInBackup: true
    });
    totals.existing += diff.existing;
    totals.incoming += diff.incoming;
    totals.newItems += diff.newItems;
    totals.conflicts += diff.conflicts;
    totals.existingOnly += diff.existingOnly;
  };

  if (isPlainObject(resolved.stockCounts)) {
    pushSection('stockCounts', diffKeySets(Object.keys(current.stockCounts), Object.keys(resolved.stockCounts)));
  }
  if (Array.isArray(resolved.stockCountsAudit)) {
    pushSection('stockCountsAudit', diffKeySets(current.stockCountsAudit.map(getCountAuditKey), resolved.stockCountsAudit.map(getCountAuditKey)));
  }
  if (Array.isArray(resolved.receipts)) {
    pushSection('receipts', diffKeySets(current.receipts.map(getReceiptKey), resolved.receipts.map(getReceiptKey)));
  }
  if (Array.isArray(resolved.substockTransfers)) {
    pushSection('substockTransfers', diffKeySets(current.substockTransfers.map(getSubstockKey), resolved.substockTransfers.map(getSubstockKey)));
  }
  if (Array.isArray(resolved.adjustments)) {
    pushSection('adjustments', diffKeySets(current.adjustments.map(getAdjustmentKey), resolved.adjustments.map(getAdjustmentKey)));
  }
  if (isPlainObject(resolved.drugSettings)) {
    pushSection('drugSettings', diffKeySets(Object.keys(current.drugSettings), Object.keys(resolved.drugSettings)));
  }
  if (isPlainObject(resolved.fiscalYears)) {
    const curYears = isPlainObject(current.fiscalYears?.years) ? Object.keys(current.fiscalYears.years) : [];
    const incYears = isPlainObject(resolved.fiscalYears?.years) ? Object.keys(resolved.fiscalYears.years) : [];
    pushSection('fiscalYears', diffKeySets(curYears, incYears));
  }
  if (Array.isArray(resolved.mappings)) {
    pushSection('mappings', diffKeySets(current.mappings.map(getMappingKey), resolved.mappings.map(getMappingKey)));
  }
  if (isPlainObject(resolved.safetySettings)) {
    pushSection('safetySettings', diffKeySets(extractSafetyKeys(current.safetySettings), extractSafetyKeys(resolved.safetySettings)));
  }
  if (isPlainObject(resolved.drugCatalogues) && isPlainObject(resolved.drugCatalogues.files)) {
    const curCatBases = Object.keys(current.drugCatalogues.files || {}).map(normalizeCatalogueBaseName);
    const incCatBases = Object.keys(resolved.drugCatalogues.files || {}).map(normalizeCatalogueBaseName);
    pushSection('drugCatalogues', diffKeySets(curCatBases, incCatBases));
  }

  return {
    sourceName: filename ? path.basename(filename) : 'ไฟล์สำรองที่เลือกจากเครื่อง',
    backupCreatedAt: resolved.createdAt || null,
    backupReason: resolved.reason || '',
    hasExistingData: totals.existing > 0,
    hasConflicts: totals.conflicts > 0,
    hasSafeConfig: isPlainObject(resolved.config),
    totals,
    sections
  };
}

/**
 * 4a. นำเข้า/กู้คืนข้อมูลทั้งระบบจากไฟล์ Full Snapshot (.json)
 * - รองรับ 3 โหมด: 'new_only' | 'merge_overwrite' | 'replace_all'
 * - ไม่เขียนทับ config การเชื่อมต่อ JHCIS (host/port/user/password/db) และไม่แตะต้อง 2FA (mfa_users.json) / sessions
 * - Reload stores + mappings + safety + config ในหน่วยความจำทันทีโดยไม่ต้องรีสตาร์ทเซิร์ฟเวอร์
 */
function restoreFromSnapshotObject(rawSnapshot, { actor = 'admin', includeConfig = false, mode = 'replace_all', skipPreBackup = false, sourceFilename = '' } = {}) {
  const snapshot = normalizeUploadedJsonToSnapshot(rawSnapshot, sourceFilename);
  if (!isPlainObject(snapshot)) {
    const err = new Error('ไฟล์ Snapshot ไม่ถูกต้อง (ต้องเป็น JSON Object หรือไฟล์แยกหมวดที่รองรับ)');
    err.status = 400;
    throw err;
  }

  const resolvedMode = String(mode || 'replace_all').trim();
  if (!VALID_RESTORE_MODES.includes(resolvedMode)) {
    const err = new Error(`โหมดการกู้คืนไม่ถูกต้อง (${resolvedMode}) — ต้องเป็น: ${VALID_RESTORE_MODES.join(', ')}`);
    err.status = 400;
    throw err;
  }

  const hasAnySection = RECOGNIZED_KEYS.some(k => snapshot[k] !== undefined && snapshot[k] !== null);
  if (!hasAnySection) {
    const err = new Error('ไม่พบข้อมูลคลังยา (stockCounts, receipts, mappings ฯลฯ) ในไฟล์ Snapshot ที่อัปโหลด');
    err.status = 400;
    throw err;
  }

  // สำรองข้อมูลปัจจุบันเก็บไว้ก่อนเขียนทับ (ปลอดภัย สามารถย้อนกลับได้)
  if (!skipPreBackup) {
    try {
      createFullSnapshot(`สำรองข้อมูลอัตโนมัติก่อนกู้คืน (${resolvedMode})`, actor);
    } catch (e) {
      console.warn('[BACKUP] Pre-import snapshot failed (continuing restore):', e.message);
    }
  }

  ensureDir(LOCALDB_DIR);
  const current = readCurrentState();

  const summary = {
    stockCounts: 0,
    stockCountsAudit: 0,
    receipts: 0,
    receiptItems: 0,
    mappings: 0,
    drugSettings: 0,
    substockTransfers: 0,
    adjustments: 0,
    fiscalYears: false,
    safetySettings: 0,
    drugCatalogues: 0
  };
  const details = {
    mode: resolvedMode,
    totalAdded: 0,
    totalOverwritten: 0,
    totalSkipped: 0,
    totalKept: 0,
    bySection: {}
  };

  const track = (key, stats) => {
    details.bySection[key] = stats;
    details.totalAdded += stats.added || 0;
    details.totalOverwritten += stats.overwritten || 0;
    details.totalSkipped += stats.skipped || 0;
    details.totalKept += stats.kept || 0;
  };

  if (isPlainObject(snapshot.stockCounts)) {
    const merged = mergeObjectSection(current.stockCounts, snapshot.stockCounts, resolvedMode);
    writeJsonSafe(path.join(LOCALDB_DIR, 'stock_counts.json'), merged.result);
    summary.stockCounts = Object.keys(merged.result).length;
    track('stockCounts', merged.stats);
  }

  if (Array.isArray(snapshot.stockCountsAudit)) {
    const merged = mergeArraySection(current.stockCountsAudit, snapshot.stockCountsAudit, getCountAuditKey, resolvedMode);
    writeJsonSafe(path.join(LOCALDB_DIR, 'stock_counts_audit.json'), merged.result);
    summary.stockCountsAudit = merged.result.length;
    track('stockCountsAudit', merged.stats);
  }

  if (Array.isArray(snapshot.receipts)) {
    const merged = mergeArraySection(current.receipts, snapshot.receipts, getReceiptKey, resolvedMode);
    writeJsonSafe(path.join(LOCALDB_DIR, 'receipts.json'), merged.result);
    summary.receipts = merged.result.length;
    summary.receiptItems = merged.result.reduce((s, r) => s + (Array.isArray(r?.items) ? r.items.length : 0), 0);
    track('receipts', merged.stats);
  }

  if (isPlainObject(snapshot.drugSettings)) {
    const merged = mergeObjectSection(current.drugSettings, snapshot.drugSettings, resolvedMode);
    writeJsonSafe(path.join(LOCALDB_DIR, 'drug_settings.json'), merged.result);
    summary.drugSettings = Object.keys(merged.result).length;
    track('drugSettings', merged.stats);
  }

  if (Array.isArray(snapshot.substockTransfers)) {
    const merged = mergeArraySection(current.substockTransfers, snapshot.substockTransfers, getSubstockKey, resolvedMode);
    writeJsonSafe(path.join(LOCALDB_DIR, 'substock_transfers.json'), merged.result);
    summary.substockTransfers = merged.result.length;
    track('substockTransfers', merged.stats);
  }

  if (Array.isArray(snapshot.adjustments)) {
    const merged = mergeArraySection(current.adjustments, snapshot.adjustments, getAdjustmentKey, resolvedMode);
    writeJsonSafe(path.join(LOCALDB_DIR, 'adjustments.json'), merged.result);
    summary.adjustments = merged.result.length;
    track('adjustments', merged.stats);
  }

  if (isPlainObject(snapshot.fiscalYears)) {
    const curYears = isPlainObject(current.fiscalYears?.years) ? current.fiscalYears.years : {};
    const incYears = isPlainObject(snapshot.fiscalYears?.years) ? snapshot.fiscalYears.years : {};
    const mergedYears = mergeObjectSection(curYears, incYears, resolvedMode);
    const nextFy = resolvedMode === 'replace_all'
      ? { ...snapshot.fiscalYears }
      : {
          activeFy: resolvedMode === 'merge_overwrite'
            ? (snapshot.fiscalYears.activeFy || current.fiscalYears?.activeFy || null)
            : (current.fiscalYears?.activeFy || snapshot.fiscalYears.activeFy || null),
          years: mergedYears.result
        };
    writeJsonSafe(path.join(LOCALDB_DIR, 'fiscal_years.json'), nextFy);
    summary.fiscalYears = true;
    track('fiscalYears', mergedYears.stats);
  }

  if (Array.isArray(snapshot.mappings)) {
    const merged = mergeArraySection(current.mappings, snapshot.mappings, getMappingKey, resolvedMode);
    writeJsonSafe(MAPPINGS_FILE, merged.result);
    summary.mappings = merged.result.length;
    track('mappings', merged.stats);
  }

  if (isPlainObject(snapshot.safetySettings)) {
    const merged = mergeSafetySettings(current.safetySettings, snapshot.safetySettings, resolvedMode);
    writeJsonSafe(path.join(LOCALDB_DIR, 'safety_settings.json'), merged.result);
    summary.safetySettings = countSafetySettings(merged.result);
    track('safetySettings', merged.stats);
  }

  if (isPlainObject(snapshot.drugCatalogues) && isPlainObject(snapshot.drugCatalogues.files)) {
    ensureDir(CATALOGUE_DIR);
    const curMeta = isPlainObject(current.drugCatalogues.meta) ? current.drugCatalogues.meta : {};
    const incMeta = isPlainObject(snapshot.drugCatalogues.meta) ? snapshot.drugCatalogues.meta : {};
    const curFiles = isPlainObject(current.drugCatalogues.files) ? current.drugCatalogues.files : {};
    const incFiles = snapshot.drugCatalogues.files;

    const curBaseSet = new Set(Object.keys(curFiles).map(normalizeCatalogueBaseName));
    const incBaseKeys = Object.keys(incFiles).map(k => ({ safeName: path.basename(k), base: normalizeCatalogueBaseName(k), data: incFiles[k] }));
    const diff = diffKeySets(Array.from(curBaseSet), incBaseKeys.map(x => x.base));

    let added = 0;
    let overwritten = 0;
    let skipped = 0;
    const nextMeta = resolvedMode === 'replace_all' ? { ...incMeta } : { ...curMeta };

    if (resolvedMode === 'replace_all') {
      fs.readdirSync(CATALOGUE_DIR).forEach(f => {
        if (f === 'README.txt') return;
        if (f.endsWith('.json') || f.endsWith('.xls') || f.endsWith('.xlsx')) {
          try { fs.unlinkSync(path.join(CATALOGUE_DIR, f)); } catch (e) {}
        }
      });
      incBaseKeys.forEach(item => {
        if (!item.safeName || item.safeName.startsWith('.') || item.safeName.startsWith('_catalogue_meta')) return;
        writeJsonSafe(path.join(CATALOGUE_DIR, item.safeName), item.data);
        if (curBaseSet.has(item.base)) overwritten += 1;
        else added += 1;
      });
      writeJsonSafe(path.join(CATALOGUE_DIR, '_catalogue_meta.json'), nextMeta);
      track('drugCatalogues', { added, overwritten, skipped: 0, kept: 0, replacedRemoved: diff.existingOnly });
    } else {
      incBaseKeys.forEach(item => {
        if (!item.safeName || item.safeName.startsWith('.') || item.safeName.startsWith('_catalogue_meta')) return;
        const exists = curBaseSet.has(item.base);
        if (exists) {
          if (resolvedMode === 'merge_overwrite') {
            writeJsonSafe(path.join(CATALOGUE_DIR, item.safeName), item.data);
            if (isPlainObject(incMeta[item.base])) nextMeta[item.base] = incMeta[item.base];
            overwritten += 1;
          } else {
            skipped += 1;
          }
        } else {
          writeJsonSafe(path.join(CATALOGUE_DIR, item.safeName), item.data);
          if (isPlainObject(incMeta[item.base])) nextMeta[item.base] = incMeta[item.base];
          added += 1;
        }
      });
      writeJsonSafe(path.join(CATALOGUE_DIR, '_catalogue_meta.json'), nextMeta);
      track('drugCatalogues', { added, overwritten, skipped, kept: diff.existingOnly, replacedRemoved: 0 });
    }

    summary.drugCatalogues = Object.keys(readDrugCatalogues().files).length;
  }

  // ถ้าเลือกนำเข้าข้อมูลหน่วยบริการด้วย ให้เอาเฉพาะข้อมูลหน่วยบริการ (ห้ามทับ host/port/user/password/database)
  if (includeConfig && isPlainObject(snapshot.config)) {
    const configPath = CONFIG_FILES.find(p => fs.existsSync(p)) || CONFIG_FILES[0];
    if (configPath && fs.existsSync(configPath)) {
      try {
        const currentCfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        const safeFields = ['pcucode', 'pcuname', 'pcuAddress', 'motherHospital', 'receiptSource'];
        for (const f of safeFields) {
          if (snapshot.config[f] !== undefined && snapshot.config[f] !== '') {
            currentCfg[f] = snapshot.config[f];
          }
        }
        writeJsonSafe(configPath, currentCfg);
      } catch (e) {}
    }
  }

  // Reload caches ทันทีเพื่อให้หน้าเว็บเห็นข้อมูลใหม่โดยไม่ต้องรีสตาร์ทเซิร์ฟเวอร์
  try {
    const localStore = require('./localStore');
    if (typeof localStore.reloadAllStores === 'function') localStore.reloadAllStores();
  } catch (e) {}
  try {
    const safetyService = require('./safetyService');
    if (typeof safetyService.reloadSafetyStore === 'function') safetyService.reloadSafetyStore();
  } catch (e) {}
  try {
    const db = require('../config/db');
    if (typeof db.reloadMappings === 'function') db.reloadMappings();
    if (includeConfig && typeof db.reloadConfig === 'function') {
      Promise.resolve(db.reloadConfig()).catch(() => {});
    }
  } catch (e) {}
  try {
    require('./dualDbSyncService').triggerDualDbSync('all', { propagateDeletes: true });
  } catch (e) {}

  const modeLabels = {
    new_only: 'บันทึกเฉพาะข้อมูลใหม่',
    merge_overwrite: 'บันทึกทับข้อมูลเดิมที่ซ้ำ + เพิ่มข้อมูลใหม่',
    replace_all: 'บันทึกทับทั้งหมด'
  };

  console.log(`[BACKUP] ✅ กู้คืนข้อมูลสำเร็จ (${resolvedMode}) โดย ${actor}: added=${details.totalAdded}, overwritten=${details.totalOverwritten}, skipped=${details.totalSkipped}`);
  return {
    success: true,
    type: 'full_snapshot',
    mode: resolvedMode,
    summary,
    details,
    message: `กู้คืนข้อมูลสำเร็จ (${modeLabels[resolvedMode]})! เพิ่มใหม่ ${details.totalAdded} รายการ, ทับข้อมูลเดิม ${details.totalOverwritten} รายการ, ข้ามรายการเดิม ${details.totalSkipped} รายการ — ข้อมูลแสดงผลทันที`
  };
}

/**
 * 4. กู้คืนไฟล์จากสำรอง
 */
function restoreFromBackup(filename, actor = 'admin', options = {}) {
  const safeFilename = path.basename(filename);
  const sourcePath = path.join(getBackupDir(), safeFilename);

  if (!fs.existsSync(sourcePath)) {
    const err = new Error(`ไม่พบไฟล์สำรอง "${safeFilename}" ในโฟลเดอร์ backup`);
    err.status = 404;
    throw err;
  }

  if (safeFilename.startsWith('config_')) {
    const raw = fs.readFileSync(sourcePath, 'utf8');
    const parsed = JSON.parse(raw);
    const { _backupMeta, _passwordRedacted, ...rest } = parsed;
    const configPath = CONFIG_FILES[0];
    let existingPassword = '';
    if (fs.existsSync(configPath)) {
      try {
        existingPassword = JSON.parse(fs.readFileSync(configPath, 'utf8')).password || '';
      } catch (e) {}
    }
    const restoredConfig = { ...rest };
    if ((_passwordRedacted || !restoredConfig.password) && existingPassword) {
      restoredConfig.password = existingPassword;
    }
    fs.writeFileSync(configPath, JSON.stringify(restoredConfig, null, 2), 'utf8');
    try {
      const db = require('../config/db');
      if (typeof db.reloadConfig === 'function') {
        Promise.resolve(db.reloadConfig()).catch(() => {});
      }
    } catch (e) {}
    return { success: true, type: 'config', message: 'กู้คืนการตั้งค่าระบบเรียบร้อยแล้ว' };
  }

  const snapshot = normalizeSingleBackupToSnapshot(safeFilename);
  return restoreFromSnapshotObject(snapshot, {
    actor,
    includeConfig: Boolean(options.includeConfig),
    mode: options.mode || 'replace_all',
    sourceFilename: safeFilename
  });
}

module.exports = {
  PROJECT_ROOT,
  BACKUP_DIR: DEFAULT_BACKUP_DIR,
  DEFAULT_BACKUP_DIR,
  CATALOGUE_DIR,
  getBackupDir,
  setBackupDirectory,
  buildSeparatedFilesMap,
  initAllFolders,
  backupConfig,
  backupMappings,
  backupDrugSettings,
  backupStockCounts,
  backupReceipts,
  backupSubstockTransfers,
  backupFiscalYears,
  backupCatalogue,
  getLiveBackupSummary,
  createFullSnapshot,
  listBackups,
  previewRestoreSnapshot,
  restoreFromBackup,
  restoreFromSnapshotObject
};
