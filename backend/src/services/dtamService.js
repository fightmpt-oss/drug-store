const fs = require('fs');
const path = require('path');
const https = require('https');
const xlsx = require('xlsx');
const { getPool, isLive, memoryStore } = require('../config/db');

const DTAM_DIR = path.resolve(__dirname, '../../data/dtam');
const REGISTRY_FILE = path.join(DTAM_DIR, 'dtam_registry.json');
const MASTER_XLSX_FILE = path.join(DTAM_DIR, 'dtam_master.xlsx');
const DTAM_PORTAL_URL = 'https://www.dtam.moph.go.th/thai-med-code/';
const REGISTRY_SCHEMA_VERSION = 2;

// In-memory cache for fast lookups (loads once into RAM)
let cachedRegistry = null;
let runtimeIndex = null;
let lastLoadedTime = 0;

/**
 * Clean & normalize strings
 */
function cleanStr(val) {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function cleanCode24(val) {
  if (!val) return '';
  return String(val).trim().replace(/\.0$/, '').replace(/\s+/g, '');
}

function cleanTmt(val) {
  if (!val) return '';
  let str = String(val).trim();
  if (str.includes('.')) str = str.split('.')[0];
  return str.replace(/\D/g, '');
}

/**
 * Extract pack/container sizes (ml / g) from JHCIS drugname or DTAM packSize text.
 * Strips treatment duration notes ([7วัน]), concentration ratios (%w/v), and mg/มิลลิกรัม strengths.
 */
function extractPackSize(text) {
  const rawText = cleanStr(text);
  if (!rawText) return { ml: [], g: [], primary: null, rawText: '' };

  const cleaned = rawText
    .replace(/\[\s*\d+\s*วัน\s*\]/g, ' ')
    .replace(/\(\s*\d+\s*วัน\s*\)/g, ' ')
    .replace(/\d+(?:\.\d+)?\s*%\s*(?:w\/v|v\/w|w\/w|v\/v)/gi, ' ')
    .replace(/\d+(?:\.\d+)?\s*(?:มิลลิกรัม|มก\.?)/gi, ' ')
    .replace(/\d+(?:\.\d+)?\s*mg\.?(?![a-zA-Z])/gi, ' ');

  const ml = [];
  const mlRe = /(\d+(?:\.\d+)?)\s*(?:ml\.?|มล\.?|มิลลิลิตร|cc\.?|ซีซี)/gi;
  let m;
  while ((m = mlRe.exec(cleaned)) !== null) {
    const val = parseFloat(m[1]);
    if (Number.isFinite(val) && val > 0 && !ml.some(x => Math.abs(x - val) < 0.01)) {
      ml.push(val);
    }
  }

  const g = [];
  const gRe = /(?<![a-zA-Z0-9])(\d+(?:\.\d+)?)\s*(?:gm\.?|g\.?(?![a-zA-Z])|กรัม)/gi;
  while ((m = gRe.exec(cleaned)) !== null) {
    const val = parseFloat(m[1]);
    if (Number.isFinite(val) && val > 0 && !g.some(x => Math.abs(x - val) < 0.01)) {
      g.push(val);
    }
  }

  const primary = ml.length > 0
    ? { value: ml[0], unit: 'ml', raw: `${ml[0]} ml` }
    : g.length > 0
    ? { value: g[0], unit: 'g', raw: `${g[0]} g` }
    : null;

  return { ml, g, primary, rawText };
}

/**
 * Compare pack size between JHCIS drugname and DTAM packSize column.
 */
function comparePackSize(jhcisDrugName, dtamPackSize) {
  const jhcisParsed = extractPackSize(jhcisDrugName);
  const dtamParsed = extractPackSize(dtamPackSize);

  if (!dtamParsed.rawText || !dtamParsed.primary) {
    return {
      comparable: false,
      mismatch: false,
      dimension: null,
      jhcisPack: jhcisParsed.primary,
      dtamPack: dtamParsed.primary
    };
  }

  if (jhcisParsed.ml.length > 0 && dtamParsed.ml.length > 0) {
    const matched = jhcisParsed.ml.some(jv => dtamParsed.ml.some(dv => Math.abs(jv - dv) < 0.01));
    return {
      comparable: true,
      mismatch: !matched,
      dimension: 'ml',
      jhcisPack: { value: jhcisParsed.ml[0], unit: 'ml', raw: `${jhcisParsed.ml[0]} ml` },
      dtamPack: { value: dtamParsed.ml[0], unit: 'ml', raw: dtamParsed.rawText }
    };
  }

  if (jhcisParsed.g.length > 0 && dtamParsed.g.length > 0) {
    const matched = jhcisParsed.g.some(jv => dtamParsed.g.some(dv => Math.abs(jv - dv) < 0.01));
    return {
      comparable: true,
      mismatch: !matched,
      dimension: 'g',
      jhcisPack: { value: jhcisParsed.g[0], unit: 'g', raw: `${jhcisParsed.g[0]} g` },
      dtamPack: { value: dtamParsed.g[0], unit: 'g', raw: dtamParsed.rawText }
    };
  }

  return {
    comparable: false,
    mismatch: false,
    dimension: null,
    jhcisPack: jhcisParsed.primary,
    dtamPack: { value: dtamParsed.primary.value, unit: dtamParsed.primary.unit, raw: dtamParsed.rawText }
  };
}

/**
 * Build fast in-memory lookup indexes (supports multi-TTMTID / multi-pack per code24).
 */
function hydrateRegistryIndexes(reg) {
  const activeByCode24 = new Map();
  const revokedByCode24 = new Map();
  const activeByTmt = new Map();
  const revokedByTmt = new Map();
  const allActiveItems = [];

  const pushMap = (map, key, item) => {
    if (!key) return;
    let arr = map.get(key);
    if (!arr) {
      arr = [];
      map.set(key, arr);
    }
    arr.push(item);
  };

  const addActive = (code24, item) => {
    if (!item) return;
    pushMap(activeByCode24, code24, item);
    allActiveItems.push(item);
    const tmt = cleanTmt(item.tmtid);
    if (tmt) pushMap(activeByTmt, tmt, item);
  };

  const addRevoked = (code24, item) => {
    if (!item) return;
    pushMap(revokedByCode24, code24, item);
    const tmt = cleanTmt(item.tmtid);
    if (tmt) pushMap(revokedByTmt, tmt, item);
  };

  for (const [c24, item] of Object.entries(reg.byCode24 || {})) {
    addActive(c24, item);
  }
  for (const [c24, extras] of Object.entries(reg.byCode24Extras || {})) {
    if (Array.isArray(extras)) {
      for (const item of extras) addActive(c24, item);
    }
  }
  for (const [c24, item] of Object.entries(reg.revokedCodes || {})) {
    addRevoked(c24, item);
  }
  for (const [c24, extras] of Object.entries(reg.revokedExtras || {})) {
    if (Array.isArray(extras)) {
      for (const item of extras) addRevoked(c24, item);
    }
  }

  runtimeIndex = {
    activeByCode24,
    revokedByCode24,
    activeByTmt,
    revokedByTmt,
    allActiveItems
  };
  return runtimeIndex;
}

function getRuntimeIndex(reg) {
  if (!runtimeIndex) hydrateRegistryIndexes(reg);
  return runtimeIndex;
}

/**
 * Load or get the in-memory DTAM registry
 */
function getRegistry() {
  if (cachedRegistry && fs.existsSync(REGISTRY_FILE)) {
    const stats = fs.statSync(REGISTRY_FILE);
    if (stats.mtimeMs <= lastLoadedTime && (cachedRegistry.schemaVersion || 0) >= REGISTRY_SCHEMA_VERSION) {
      return cachedRegistry;
    }
  }

  if (!fs.existsSync(REGISTRY_FILE)) {
    if (fs.existsSync(MASTER_XLSX_FILE)) {
      return rebuildRegistryFromXlsx(MASTER_XLSX_FILE);
    }
    const empty = {
      schemaVersion: REGISTRY_SCHEMA_VERSION,
      version: 'None',
      builtAt: null,
      stats: { singleCount: 0, formulaCount: 0, revokedCount: 0, totalActive: 0 },
      byCode24: {},
      byCode24Extras: {},
      byTmt: {},
      revokedCodes: {},
      revokedExtras: {}
    };
    hydrateRegistryIndexes(empty);
    return empty;
  }

  try {
    const raw = fs.readFileSync(REGISTRY_FILE, 'utf8');
    const parsed = JSON.parse(raw);

    // Auto-upgrade legacy registry (v1 without packSize / multi-TTMTID extras) from master xlsx
    if ((!parsed.schemaVersion || parsed.schemaVersion < REGISTRY_SCHEMA_VERSION) && fs.existsSync(MASTER_XLSX_FILE)) {
      console.log(`[DTAM Service] Upgrading registry schema v${parsed.schemaVersion || 1} -> v${REGISTRY_SCHEMA_VERSION} from dtam_master.xlsx...`);
      return rebuildRegistryFromXlsx(MASTER_XLSX_FILE, parsed.version || 'No_01-167');
    }

    cachedRegistry = parsed;
    lastLoadedTime = fs.statSync(REGISTRY_FILE).mtimeMs;
    hydrateRegistryIndexes(parsed);
    return cachedRegistry;
  } catch (err) {
    console.error('[DTAM Service] Error loading registry cache:', err);
    const fallback = {
      schemaVersion: REGISTRY_SCHEMA_VERSION,
      version: 'Error',
      stats: { singleCount: 0, formulaCount: 0, revokedCount: 0, totalActive: 0 },
      byCode24: {},
      byCode24Extras: {},
      byTmt: {},
      revokedCodes: {},
      revokedExtras: {}
    };
    hydrateRegistryIndexes(fallback);
    return fallback;
  }
}

/**
 * Rebuild JSON registry from an Excel file
 */
function rebuildRegistryFromXlsx(xlsxPath, detectedVersion = 'No_01-167') {
  if (!fs.existsSync(DTAM_DIR)) fs.mkdirSync(DTAM_DIR, { recursive: true });

  const wb = xlsx.readFile(xlsxPath);
  const registry = {
    schemaVersion: REGISTRY_SCHEMA_VERSION,
    version: detectedVersion,
    builtAt: new Date().toISOString(),
    stats: {
      singleCount: 0,
      formulaCount: 0,
      revokedCount: 0,
      totalActive: 0
    },
    byCode24: {},
    byCode24Extras: {},
    byTmt: {},
    revokedCodes: {},
    revokedExtras: {}
  };

  function processSheet(sName, type) {
    const sheet = wb.Sheets[sName];
    if (!sheet) return;
    const rows = xlsx.utils.sheet_to_json(sheet, { header: 1 });
    const headerRow = rows[2] || [];
    const code24Idx = headerRow.findIndex(h => String(h).includes('24 หลัก'));
    const tmtIdx = headerRow.findIndex(h => String(h).includes('TTMTID'));
    const packSizeIdx = headerRow.findIndex(h => String(h).includes('ขนาดบรรจุ'));
    const nameIdx = headerRow.findIndex(h => String(h).trim() === 'ชื่อยา');
    const tradeIdx = headerRow.findIndex(h => String(h).includes('ชื่อการค้า'));
    const strengthIdx = headerRow.findIndex(h => String(h).includes('ขนาดความแรง'));
    const formIdx = headerRow.findIndex(h => String(h).includes('รูปแบบยา'));
    const mfgIdx = headerRow.findIndex(h => String(h).includes('ผู้ผลิต') && !String(h).includes('รหัส'));
    const regIdx = headerRow.findIndex(h => String(h).includes('เลขทะเบียนยา'));
    const indIdx = headerRow.findIndex(h => String(h).includes('สรรพคุณยา-ข้อบ่งใช้'));
    const noteIdx = headerRow.findIndex(h => String(h).includes('หมายเหตุ'));

    for (let i = 3; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length === 0) continue;
      const code24 = cleanCode24(r[code24Idx]);
      if (!code24) continue;

      const tmtid = cleanTmt(r[tmtIdx]);
      const packSize = packSizeIdx >= 0 ? cleanStr(r[packSizeIdx]) : '';
      const name = cleanStr(r[nameIdx]);
      const tradeName = cleanStr(r[tradeIdx]);
      const strength = cleanStr(r[strengthIdx]);
      const form = cleanStr(r[formIdx]);
      const manufacturer = cleanStr(r[mfgIdx]);
      const regNo = cleanStr(r[regIdx]);
      const indication = cleanStr(r[indIdx]);
      const note = cleanStr(r[noteIdx]);

      const item = {
        code24,
        tmtid,
        packSize,
        name,
        tradeName,
        strength,
        form,
        manufacturer,
        regNo,
        indication,
        type,
        isRevoked: type === 'ยกเลิก',
        note
      };

      if (type === 'ยกเลิก') {
        if (!registry.revokedCodes[code24]) {
          registry.revokedCodes[code24] = item;
        } else {
          if (!registry.revokedExtras[code24]) registry.revokedExtras[code24] = [];
          registry.revokedExtras[code24].push(item);
        }
        registry.stats.revokedCount++;
      } else {
        if (!registry.byCode24[code24]) {
          registry.byCode24[code24] = item;
        } else {
          if (!registry.byCode24Extras[code24]) registry.byCode24Extras[code24] = [];
          registry.byCode24Extras[code24].push(item);
        }
        if (tmtid) {
          if (!registry.byTmt[tmtid]) registry.byTmt[tmtid] = [];
          if (!registry.byTmt[tmtid].includes(code24)) registry.byTmt[tmtid].push(code24);
        }
        if (type === 'เดี่ยว') registry.stats.singleCount++;
        if (type === 'ตำรับ') registry.stats.formulaCount++;
      }
    }
  }

  for (const sName of wb.SheetNames) {
    if (sName.includes('เดี่ยว')) processSheet(sName, 'เดี่ยว');
    else if (sName.includes('ตำรับ')) processSheet(sName, 'ตำรับ');
    else if (sName.includes('ยกเลิก')) processSheet(sName, 'ยกเลิก');
  }

  registry.stats.totalActive = registry.stats.singleCount + registry.stats.formulaCount;
  fs.writeFileSync(REGISTRY_FILE, JSON.stringify(registry), 'utf8');
  cachedRegistry = registry;
  lastLoadedTime = Date.now();
  hydrateRegistryIndexes(registry);
  return registry;
}

/**
 * Perform HTTPS GET while following 3xx redirects cleanly
 */
function httpsGetFollowRedirects(targetUrl, options = {}, maxRedirects = 3) {
  return new Promise((resolve, reject) => {
    const attempt = (urlStr, redirectsLeft) => {
      const req = https.get(urlStr, options, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, urlStr).toString();
          attempt(nextUrl, redirectsLeft - 1);
          return;
        }
        resolve(res);
      });
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Connection timeout to DTAM server'));
      });
    };
    attempt(targetUrl, maxRedirects);
  });
}

/**
 * Check DTAM online portal for the latest release info
 */
async function fetchOnlineMasterInfo() {
  const checkedAt = new Date().toISOString();
  try {
    const res = await httpsGetFollowRedirects(DTAM_PORTAL_URL, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'th,en-US;q=0.9,en;q=0.8'
      },
      timeout: 10000
    });

    if (res.statusCode !== 200) {
      res.resume();
      return {
        onlineAvailable: false,
        error: `เว็บ DTAM ตอบกลับสถานะ HTTP ${res.statusCode}`,
        version: null,
        downloadUrl: null,
        portalUrl: DTAM_PORTAL_URL,
        checkedAt
      };
    }

    const data = await new Promise((resolve, reject) => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve(body));
      res.on('error', reject);
    });

    // Find No_01-xxx.xlsx link
    const dlMatch = data.match(/href=["'](https?:\/\/www\.dtam\.moph\.go\.th\/dtam-dl\/\d+\/[^"']*)["'][^>]*>\s*No_01-(\d+)\.xlsx/i)
      || data.match(/href=["'](https?:\/\/www\.dtam\.moph\.go\.th\/dtam-dl\/\d+\/[^"']*)["']/i);

    const noMatch = data.match(/No_01-(\d+)\.xlsx/i);
    const versionNum = noMatch ? noMatch[1] : null;
    const versionStr = versionNum ? `No_01-${versionNum}` : 'Unknown';
    const downloadUrl = dlMatch ? dlMatch[1] : null;

    // Try extracting stats
    const singleMatch = data.match(/เดี่ยว\s*\|\s*([\d,]+)/);
    const formulaMatch = data.match(/ตำรับ\s*\|\s*([\d,]+)/);

    return {
      onlineAvailable: true,
      version: versionStr,
      versionNumber: versionNum ? parseInt(versionNum, 10) : 0,
      filename: `No_01-${versionNum || 'latest'}.xlsx`,
      downloadUrl,
      portalUrl: DTAM_PORTAL_URL,
      checkedAt,
      statsPreview: {
        single: singleMatch ? singleMatch[1] : '',
        formula: formulaMatch ? formulaMatch[1] : ''
      }
    };
  } catch (err) {
    return {
      onlineAvailable: false,
      error: err.message,
      version: null,
      downloadUrl: null,
      portalUrl: DTAM_PORTAL_URL,
      checkedAt
    };
  }
}

/**
 * Download latest master Excel and rebuild registry
 */
async function syncFromDtam() {
  const onlineInfo = await fetchOnlineMasterInfo();
  if (!onlineInfo.onlineAvailable || !onlineInfo.downloadUrl) {
    throw new Error(onlineInfo.error || 'ไม่พบลิงก์ดาวน์โหลดไฟล์ยาสมุนไพรล่าสุดจากหน้าเว็บ DTAM');
  }

  const tempFile = path.join(DTAM_DIR, `dtam_download_${Date.now()}.xlsx`);

  const res = await httpsGetFollowRedirects(onlineInfo.downloadUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Referer': DTAM_PORTAL_URL
    },
    timeout: 30000
  });

  if (res.statusCode !== 200) {
    res.resume();
    throw new Error(`DTAM download returned HTTP ${res.statusCode}`);
  }

  await new Promise((resolve, reject) => {
    const file = fs.createWriteStream(tempFile);
    res.pipe(file);
    file.on('finish', () => {
      file.close();
      resolve();
    });
    file.on('error', reject);
    res.on('error', reject);
  });

  // Overwrite master xlsx
  fs.copyFileSync(tempFile, MASTER_XLSX_FILE);
  try { fs.unlinkSync(tempFile); } catch (e) {}

  // Rebuild
  const registry = rebuildRegistryFromXlsx(MASTER_XLSX_FILE, onlineInfo.version);
  return {
    success: true,
    version: registry.version,
    syncedAt: registry.builtAt,
    stats: registry.stats
  };
}

/**
 * Get current system DTAM status (and auto-sync if a newer release is found online)
 */
async function getDtamStatus(checkOnline = false) {
  let reg = getRegistry();
  const res = {
    hasLocalRegistry: !!reg.builtAt,
    currentVersion: reg.version || 'No_01-165',
    builtAt: reg.builtAt,
    stats: reg.stats || {},
    autoSyncEnabled: true,
    autoSynced: false,
    previousVersion: null,
    portalUrl: DTAM_PORTAL_URL,
    checkedAt: null,
    online: null
  };

  if (checkOnline) {
    res.checkedAt = new Date().toISOString();
    try {
      const online = await fetchOnlineMasterInfo();
      res.online = online;
      res.checkedAt = online.checkedAt || res.checkedAt;
      if (online.onlineAvailable && online.version) {
        // Compare versions (e.g. No_01-165 vs No_01-166)
        const curNum = parseInt((res.currentVersion.match(/\d+$/) || ['0'])[0], 10);
        if (online.versionNumber > curNum && online.downloadUrl) {
          // พบไฟล์ Excel งวดใหม่บนเว็บ DTAM -> ดาวน์โหลดและซิงค์เข้าฐานระบบให้อัตโนมัติทันที
          try {
            console.log(`[DTAM Auto-Sync] ตรวจพบงวดใหม่ ${online.version} (เดิม ${res.currentVersion}) กำลังซิงค์อัตโนมัติ...`);
            const prevVer = res.currentVersion;
            const synced = await syncFromDtam();
            reg = getRegistry();
            res.previousVersion = prevVer;
            res.currentVersion = synced.version;
            res.builtAt = synced.syncedAt;
            res.stats = synced.stats || reg.stats || {};
            res.autoSynced = true;
            res.hasUpdate = false;
            console.log(`[DTAM Auto-Sync] ✅ อัปเดตเป็นงวด ${synced.version} สำเร็จ (${res.stats.totalActive} รายการ)`);
          } catch (syncErr) {
            console.warn(`[DTAM Auto-Sync] ⚠️ ซิงค์อัตโนมัติไม่สำเร็จ: ${syncErr.message}`);
            res.hasUpdate = true;
          }
        } else {
          res.hasUpdate = false;
        }
      }
    } catch (e) {
      res.online = { onlineAvailable: false, error: e.message, portalUrl: DTAM_PORTAL_URL, checkedAt: res.checkedAt };
    }
  }

  return res;
}

// ตรวจสอบและซิงค์อัตโนมัติเบื้องหลังเมื่อเปิดเซิร์ฟเวอร์ และทุกๆ 12 ชั่วโมง (ถ้าต่ออินเทอร์เน็ตอยู่)
setTimeout(() => {
  getDtamStatus(true).catch(() => {});
}, 15000);
setInterval(() => {
  getDtamStatus(true).catch(() => {});
}, 12 * 60 * 60 * 1000);

/**
 * Search active items in DTAM registry (supports multi-token queries & multi-TTMTID/packSize rows)
 */
function searchRegistry(query, limit = 25) {
  const reg = getRegistry();
  const idx = getRuntimeIndex(reg);
  if (!query) return [];

  const q = String(query).trim().toLowerCase();
  const isNumeric = /^\d+$/.test(q);

  // Exact 24-digit code lookup (return all active rows/pack sizes sharing that code24)
  if (isNumeric && q.length === 24 && idx.activeByCode24.has(q)) {
    return idx.activeByCode24.get(q).slice(0, limit);
  }

  // Exact TTMTID lookup
  if (isNumeric && idx.activeByTmt.has(q)) {
    return idx.activeByTmt.get(q).slice(0, limit);
  }

  const tokens = q.split(/\s+/).filter(Boolean);
  const numericTokens = tokens.filter(t => /^\d+$/.test(t));
  const preferred = [];
  const others = [];
  for (const item of idx.allActiveItems) {
    const haystack = [
      item.name,
      item.tradeName,
      item.strength,
      item.form,
      item.packSize,
      item.manufacturer,
      item.code24,
      item.tmtid
    ].join(' ').toLowerCase();

    if (tokens.every(tok => haystack.includes(tok))) {
      const packLower = String(item.packSize || '').toLowerCase();
      if (numericTokens.length > 0 && numericTokens.every(nt => packLower.includes(nt))) {
        preferred.push(item);
        if (preferred.length >= limit) break;
      } else if (preferred.length + others.length < limit) {
        others.push(item);
      }
    }
  }

  return [...preferred, ...others].slice(0, limit);
}

/**
 * Audit JHCIS cdrug against DTAM registry
 * @param {Object} options - { onlyActive: boolean } default: true (ดึงเฉพาะยาที่ตั้งค่าว่า "มีใช้" ใน JHCIS)
 */
async function auditJhcisHerbs(options = { onlyActive: true }) {
  const onlyActive = options?.onlyActive !== false;
  const reg = getRegistry();
  let dbHerbs = [];

  if (isLive()) {
    const pool = getPool();
    const activeCondition = onlyActive ? "c.drugflag = '1' AND " : "";
    const [rows] = await pool.query(`
      SELECT 
        c.drugcode, 
        c.drugname, 
        c.druggenericname, 
        c.drugtype, 
        c.tmtcode, 
        c.drugcode24, 
        c.cost, 
        c.sell, 
        c.unitsell, 
        c.drugflag
      FROM cdrug c
      WHERE ${activeCondition}
        (
          c.drugtype = '10'
          OR (c.drugcode24 LIKE '4%' OR (c.drugcode LIKE '4%' AND LENGTH(c.drugcode) >= 10))
          OR (
            c.drugname LIKE '%ฟ้าทะลาย%' 
            OR c.drugname LIKE '%ขมิ้น%' 
            OR c.drugname LIKE '%ไพล%' 
            OR c.drugname LIKE '%ประสะ%' 
            OR c.drugname LIKE '%มะขามป้อม%' 
            OR c.drugname LIKE '%ยาหอม%' 
            OR c.drugname LIKE '%ยาธาตุ%' 
            OR c.drugname LIKE '%เถาวัลย์%' 
            OR c.drugname LIKE '%รางจืด%'
            OR c.drugname LIKE '%ขิง%'
            OR c.drugname LIKE '%บัวบก%'
            OR c.drugname LIKE '%มะระขี้นก%'
            OR c.drugname LIKE '%ชุมเห็ด%'
            OR c.drugname LIKE '%เพชรสังฆาต%'
            OR c.drugname LIKE '%ตรีผลา%'
            OR c.drugname LIKE '%สหัสธารา%'
            OR c.drugname LIKE '%หญ้าหนวดแมว%'
            OR c.drugname LIKE '%หญ้าดอกขาว%'
            OR c.drugname LIKE '%ลูกประคบ%'
            OR c.drugname LIKE '%ดอกคำฝอย%'
            OR c.drugname LIKE '%มะแว้ง%'
          )
        )
        AND c.drugname NOT LIKE 'การ%'
      ORDER BY c.drugname ASC
    `);
    dbHerbs = rows;
  } else {
    // Demo mode: synthesize realistic JHCIS mock herbs
    const allMockHerbs = [
      { drugcode: '410000000047000002011376', drugname: 'ฟ้าทะลายโจรแคปซูล 500 mg [7วัน]', tmtcode: '9094251', drugcode24: '410000000479150020182750', drugflag: '1' },
      { drugcode: '410000000100000020110665', drugname: 'ขมิ้นชันแคปซูล 500 มก. ตราอภัยภูเบศร', tmtcode: '9000883', drugcode24: '410000000100000020110665', drugflag: '1' },
      { drugcode: '410000000109150020182748', drugname: 'ขมิ้นชันแคปซูล 500 mg. [14วัน]*', tmtcode: '9096659', drugcode24: '410000000109150020182742', drugflag: '1' },
      { drugcode: '420000011779404094782758', drugname: 'ยาน้ำแก้ไอผสมมะขามป้อม 120ml [7วัน]*', tmtcode: '9383925', drugcode24: '420000011779404094782758', drugflag: '1' },
      { drugcode: '420000001559402594781053', drugname: 'ยาน้ำแก้ไอมะขามป้อม (ขวด) ตราเคเอ็มพี', tmtcode: '9367496', drugcode24: '420000001559402594781053', drugflag: '1' },
      { drugcode: '4100400000000000000', drugname: 'ยาหอมเทพจิตร (ไม่ได้ใช้)', tmtcode: null, drugcode24: null, drugflag: '2' },
      { drugcode: '4100500000000000000', drugname: 'ยาหอมนวโกฐ (ไม่ได้ใช้)', tmtcode: null, drugcode24: null, drugflag: '2' },
      { drugcode: '4100700000000000000', drugname: 'ยาประสะไพล (ไม่ได้ใช้)', tmtcode: null, drugcode24: null, drugflag: '2' }
    ];

    dbHerbs = onlyActive ? allMockHerbs.filter(d => d.drugflag === '1') : allMockHerbs;
  }

  const idx = getRuntimeIndex(reg);
  const items = [];
  let matched = 0;
  let packMismatch = 0;
  let tmtMismatch = 0;
  let code24Mismatch = 0;
  let revoked = 0;
  let unregistered = 0;

  const pickBestPackMatch = (drugname, list) => {
    for (const cand of list) {
      const cmp = comparePackSize(drugname, cand.packSize);
      if (cmp.comparable && !cmp.mismatch) return cand;
    }
    return null;
  };

  for (const r of dbHerbs) {
    const code24 = cleanCode24(r.drugcode24);
    const tmt = cleanTmt(r.tmtcode);
    const drugcode = cleanStr(r.drugcode);
    const drugname = cleanStr(r.drugname);

    const activeList = code24 ? (idx.activeByCode24.get(code24) || []) : [];
    const revokedList = code24 ? (idx.revokedByCode24.get(code24) || []) : [];
    const tmtActiveList = tmt ? (idx.activeByTmt.get(tmt) || []) : [];
    const tmtRevokedList = tmt ? (idx.revokedByTmt.get(tmt) || []) : [];

    // 1. Check EXPLICITLY REVOKED (exact TTMTID revoked with no active match, OR code24 only in ยกเลิก)
    const isTmtExplicitlyRevoked = Boolean(tmt && tmtRevokedList.length > 0 && tmtActiveList.length === 0);
    const isCode24OnlyRevoked = Boolean(code24 && activeList.length === 0 && revokedList.length > 0);
    if (isTmtExplicitlyRevoked || isCode24OnlyRevoked) {
      revoked++;
      const dtam = isTmtExplicitlyRevoked ? tmtRevokedList[0] : revokedList[0];
      const packInfo = dtam.packSize ? ` ขนาดบรรจุ ${dtam.packSize}` : '';
      const tmtInfo = dtam.tmtid ? ` (TTMTID ${dtam.tmtid})` : '';
      items.push({
        drugcode,
        drugname,
        drugflag: r.drugflag || '1',
        currentCode24: code24,
        currentTmt: tmt,
        status: 'revoked',
        severity: 'danger',
        statusLabel: 'รหัสถูกยกเลิก',
        message: `รหัสยา${tmtInfo}${packInfo} ถูกกรมการแพทย์แผนไทยฯ สั่งยกเลิกแล้ว (ห้ามใช้เบิกชดเชย)`,
        dtamRef: dtam,
        packCheck: comparePackSize(drugname, dtam.packSize),
        suggestedCode24: '',
        suggestedTmt: ''
      });
      continue;
    }

    // 2. Check 24-digit ACTIVE MATCH (supports multi-TTMTID & pack size verification)
    if (activeList.length > 0) {
      const exactMatch = tmt ? activeList.find(x => cleanTmt(x.tmtid) === tmt) : null;

      if (exactMatch || !tmt) {
        const chosen = exactMatch || pickBestPackMatch(drugname, activeList) || activeList[0];
        const dtamTmt = cleanTmt(chosen.tmtid);
        const packCmp = comparePackSize(drugname, chosen.packSize);

        if (packCmp.mismatch) {
          packMismatch++;
          const activeMatchingPack = pickBestPackMatch(drugname, activeList.filter(x => cleanTmt(x.tmtid) !== dtamTmt));
          const revokedMatchingPack = pickBestPackMatch(drugname, revokedList);
          const baseName = drugname.replace(/[\[\(\*].*?[\]\)\*]/g, '').replace(/\d+(?:\.\d+)?\s*(?:ml\.?|มล\.?|g\.?|กรัม)/gi, '').trim().split(/\s+/)[0] || '';
          const searchHint = [baseName, packCmp.jhcisPack?.value].filter(Boolean).join(' ');
          const altCandidates = searchHint ? searchRegistry(searchHint, 5).filter(x => !(x.code24 === chosen.code24 && cleanTmt(x.tmtid) === dtamTmt)) : [];

          let msg;
          if (activeMatchingPack) {
            msg = `รหัส 24 หลักตรง แต่ TTMTID (${tmt || '-'}) มีขนาดบรรจุ "${chosen.packSize}" ไม่ตรงกับยาใน JHCIS (${packCmp.jhcisPack.raw}) — พบ TTMTID ${activeMatchingPack.tmtid} (${activeMatchingPack.packSize}) ที่ยังใช้งานอยู่`;
          } else if (revokedMatchingPack) {
            msg = `TTMTID (${tmt || dtamTmt}) ยังไม่ถูกยกเลิก แต่มีขนาดบรรจุ "${chosen.packSize}" ไม่ตรงกับ JHCIS (${packCmp.jhcisPack.raw}) — ขณะที่รุ่นขนาด "${revokedMatchingPack.packSize}" (TTMTID ${revokedMatchingPack.tmtid}) ของรหัส 24 หลักนี้ถูกยกเลิกแล้ว แสดงว่านำ TTMTID ผิดขนาดมากรอกแทน กรุณาตรวจฉลากยาและค้นหารหัสใหม่ที่ยังไม่ยกเลิก`;
          } else {
            msg = `TTMTID (${tmt || dtamTmt}) มีขนาดบรรจุ "${chosen.packSize}" ไม่ตรงกับชื่อยาใน JHCIS (${packCmp.jhcisPack.raw}) — กรุณาตรวจสอบว่ากรอก TTMTID ผิดขนาดบรรจุหรือไม่`;
          }

          items.push({
            drugcode,
            drugname,
            drugflag: r.drugflag || '1',
            currentCode24: code24,
            currentTmt: tmt || dtamTmt,
            status: 'pack_mismatch',
            severity: 'warning',
            statusLabel: 'ขนาดบรรจุ/TTMTID ไม่ตรง',
            message: msg,
            dtamRef: chosen,
            packCheck: {
              ...packCmp,
              activeMatchingPack: activeMatchingPack || null,
              revokedMatchingPack: revokedMatchingPack || null
            },
            suggestedCandidates: altCandidates,
            suggestedCode24: activeMatchingPack ? activeMatchingPack.code24 : '',
            suggestedTmt: activeMatchingPack ? cleanTmt(activeMatchingPack.tmtid) : ''
          });
        } else {
          matched++;
          items.push({
            drugcode,
            drugname,
            drugflag: r.drugflag || '1',
            currentCode24: code24,
            currentTmt: tmt || dtamTmt,
            status: 'matched',
            severity: 'success',
            statusLabel: 'ตรงกันสมบูรณ์',
            message: 'รหัส 24 หลักและรหัส TMT ถูกต้องตรงตามบัญชี DTAM',
            dtamRef: chosen,
            packCheck: {
              ...packCmp,
              revokedSiblings: revokedList.length > 0 ? revokedList : undefined
            },
            suggestedCode24: code24,
            suggestedTmt: dtamTmt
          });
        }
      } else {
        // tmt present but doesn't match any active row for this code24
        const bestActive = pickBestPackMatch(drugname, activeList) || activeList[0];
        const dtamTmt = cleanTmt(bestActive.tmtid);
        tmtMismatch++;
        items.push({
          drugcode,
          drugname,
          drugflag: r.drugflag || '1',
          currentCode24: code24,
          currentTmt: tmt,
          status: 'tmt_mismatch',
          severity: 'warning',
          statusLabel: 'TMT ไม่ตรง',
          message: `รหัส 24 หลักตรง แต่ TMT ใน JHCIS (${tmt}) ไม่ตรงกับ DTAM (${dtamTmt})`,
          dtamRef: bestActive,
          tmtRefInDtam: tmtActiveList[0] || tmtRevokedList[0] || null,
          packCheck: comparePackSize(drugname, bestActive.packSize),
          suggestedCode24: code24,
          suggestedTmt: dtamTmt
        });
      }
      continue;
    }

    // 3. Check TMT MATCH (when code24 is wrong or missing)
    if (tmtActiveList.length > 0) {
      code24Mismatch++;
      const dtam = pickBestPackMatch(drugname, tmtActiveList) || tmtActiveList[0];
      items.push({
        drugcode,
        drugname,
        drugflag: r.drugflag || '1',
        currentCode24: code24,
        currentTmt: tmt,
        status: 'code24_mismatch',
        severity: 'warning',
        statusLabel: 'รหัส 24 หลักไม่ตรง',
        message: `พบ TMT (${tmt}) ตรงกับ DTAM แต่รหัส 24 หลักใน JHCIS ไม่ตรง`,
        dtamRef: dtam,
        packCheck: comparePackSize(drugname, dtam.packSize),
        suggestedCode24: dtam.code24,
        suggestedTmt: tmt
      });
      continue;
    }

    // 4. Missing or Unregistered: Perform smart name search for suggested options
    unregistered++;
    const suggestions = searchRegistry(drugname, 3);
    items.push({
      drugcode,
      drugname,
      drugflag: r.drugflag || '1',
      currentCode24: code24,
      currentTmt: tmt,
      status: 'unregistered',
      severity: 'neutral',
      statusLabel: 'ยังไม่มีรหัสมาตรฐาน',
      message: 'ไม่พบรหัส 24 หลักหรือ TMT นี้ในบัญชี DTAM (แนะนำให้เลือกรหัสมาตรฐานที่ตรงกับตัวยา)',
      dtamRef: null,
      suggestedCandidates: suggestions,
      suggestedCode24: suggestions[0] ? suggestions[0].code24 : '',
      suggestedTmt: suggestions[0] ? suggestions[0].tmtid : ''
    });
  }

  return {
    version: reg.version,
    builtAt: reg.builtAt,
    onlyActive,
    summary: {
      total: items.length,
      matched,
      packMismatch,
      tmtMismatch,
      code24Mismatch,
      revoked,
      unregistered
    },
    items
  };
}

/**
 * Generate SQL update script for herbs
 */
function generateHerbsUpdateSql(items = []) {
  const timestamp = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);
  const backupTable = `cdrug_dtam_bk_${timestamp}`;

  const lines = [
    `-- ========================================================================`,
    `-- สคริปต์ปรับปรุงรหัสยาสมุนไพร DTAM (รหัส 24 หลัก & TMT ID) ใน JHCIS`,
    `-- สร้างเมื่อ: ${new Date().toLocaleString('th-TH')}`,
    `-- สำรองข้อมูลเดิมไว้ที่ตาราง: ${backupTable}`,
    `-- ========================================================================`,
    ``,
    `-- 1. สำรองข้อมูลตาราง cdrug ปัจจุบันก่อนแก้ไข`,
    `CREATE TABLE IF NOT EXISTS ${backupTable} AS SELECT * FROM cdrug;`,
    ``,
    `-- 2. ดำเนินการอัปเดตรหัสยาที่ตรวจสอบพบความคลาดเคลื่อน`
  ];

  let updateCount = 0;

  for (const item of items) {
    const code24 = cleanCode24(item.suggestedCode24 || item.currentCode24);
    const tmt = cleanTmt(item.suggestedTmt || item.currentTmt);
    const drugcode = cleanStr(item.drugcode);

    if (!drugcode) continue;

    const sets = [];
    if (code24 && code24 !== cleanCode24(item.currentCode24)) {
      sets.push(`drugcode24 = '${code24}'`);
    }
    if (tmt && tmt !== cleanTmt(item.currentTmt)) {
      sets.push(`tmtcode = '${tmt}', tmtcodedateupdate = NOW()`);
    }

    if (sets.length > 0) {
      updateCount++;
      lines.push(`-- [${updateCount}] ${item.drugname} (${drugcode})`);
      lines.push(`UPDATE cdrug SET ${sets.join(', ')} WHERE drugcode = '${drugcode}';`);
    }
  }

  lines.push(``);
  lines.push(`-- ========================================================================`);
  lines.push(`-- สิ้นสุดคำสั่ง SQL (รวมอัปเดต ${updateCount} รายการ)`);
  lines.push(`-- ========================================================================`);

  return {
    backupTable,
    totalUpdates: updateCount,
    sql: lines.join('\n')
  };
}

/**
 * Direct writes to JHCIS cdrug table are disabled (100% Read-Only Policy).
 * Use generateHerbsUpdateSql() instead.
 */
async function applyDirectUpdates() {
  const err = new Error('ระบบยึดนโยบายอ่านฐานข้อมูล JHCIS อย่างเดียว (Read-Only 100%) — กรุณาสร้างไฟล์สคริปต์ .sql ไปรันด้วยตนเอง');
  err.status = 403;
  err.code = 'READ_ONLY_POLICY';
  throw err;
}

module.exports = {
  getRegistry,
  rebuildRegistryFromXlsx,
  fetchOnlineMasterInfo,
  syncFromDtam,
  getDtamStatus,
  searchRegistry,
  auditJhcisHerbs,
  generateHerbsUpdateSql,
  applyDirectUpdates
};
