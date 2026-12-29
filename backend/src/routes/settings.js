const express = require('express');
const router = express.Router();
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { getConfig, saveConfig, testConnection, getSchemaStatus, getMode } = require('../config/db');

router.use(requireAuth);

// GET /api/settings — คืน config (mask รหัสผ่าน) + สถานะ schema/โหมด
router.get('/', (req, res) => {
  const cfg = getConfig();
  const sanitized = {
    ...cfg,
    password: cfg.password ? '••••••••' : ''
  };
  res.json({
    success: true,
    data: sanitized,
    mode: getMode(),
    schema: getSchemaStatus()
  });
});

// POST /api/settings/save
// สิทธิ์แบบแยกส่วน: "ข้อมูลหน่วยบริการ" (ชื่อ/ที่อยู่/รพ.แม่ข่าย/PCU/แหล่งรับเข้า) — เจ้าหน้าที่ทุกคนบันทึกได้
// การเชื่อมต่อฐานข้อมูล/โหมดระบบ/รายชื่อ admin — admin เท่านั้น
const SENSITIVE_KEYS = ['host', 'port', 'user', 'password', 'database', 'charset', 'mode', 'autoFallbackToDemo', 'admins', 'allowedOrigins', 'updateRepo', 'substockLockDaysEnabled', 'substockAllowedDays'];

router.post('/save', async (req, res) => {
  try {
    const current = getConfig();
    const body = req.body || {};

    // ตรวจว่ามีการแก้ "ฟิลด์ที่อ่อนไหว" จริงหรือไม่ (เทียบกับค่าปัจจุบัน — รหัสผ่าน mask ถือว่าไม่แก้)
    const connectionChanged = SENSITIVE_KEYS.some(k => {
      if (!(k in body)) return false;
      if (k === 'password') {
        return body.password !== undefined && body.password !== '••••••••' && body.password !== current.password;
      }
      return JSON.stringify(body[k] ?? null) !== JSON.stringify(current[k] ?? null);
    });

    if (connectionChanged && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN',
        message: `การเปลี่ยนการเชื่อมต่อฐานข้อมูล/โหมดระบบต้องใช้บัญชีผู้ดูแลระบบ (admin) — บัญชี "${req.user.username}" แก้ "ข้อมูลหน่วยบริการ" ได้เท่านั้น (ผู้ดูแลระบบ: แก้รายชื่อ admins ใน backend/config.json)`
      });
    }

    const {
      host, port, user, password, database, charset, mode,
      autoFallbackToDemo, admins, pcucode, pcuname, pcuAddress,
      motherHospital, allowedOrigins, receiptSource,
      autoUpdateOnLaunch, autoCheckUpdates, updateRepo,
      substockLockDaysEnabled, substockAllowedDays
    } = body;

    const cleanRepo = updateRepo !== undefined ? String(updateRepo).trim() : current.updateRepo;
    if (updateRepo !== undefined && cleanRepo && !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(cleanRepo)) {
      return res.status(400).json({
        success: false,
        message: 'รูปแบบ GitHub Repository ไม่ถูกต้อง (ตัวอย่าง: fightmpt-oss/drug-store)'
      });
    }

    const nextLockEnabled = substockLockDaysEnabled !== undefined
      ? Boolean(substockLockDaysEnabled)
      : (current.substockLockDaysEnabled !== false);
    const rawAllowedDays = Array.isArray(substockAllowedDays)
      ? substockAllowedDays
      : (Array.isArray(current.substockAllowedDays) ? current.substockAllowedDays : [1]);
    const cleanAllowedDays = Array.from(new Set(
      rawAllowedDays.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6)
    )).sort((a, b) => a - b);
    if (nextLockEnabled && cleanAllowedDays.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'กรุณาเลือกวันเปิดคลังยาในอย่างน้อย 1 วัน'
      });
    }

    const updated = await saveConfig({
      host: host || current.host,
      port: Number(port) || current.port,
      user: user !== undefined ? user : current.user,
      password: password !== undefined && password !== '••••••••' ? password : current.password,
      database: database || current.database,
      charset: charset || current.charset,
      mode: mode || current.mode,
      autoFallbackToDemo: autoFallbackToDemo !== undefined ? Boolean(autoFallbackToDemo) : current.autoFallbackToDemo,
      admins: Array.isArray(admins) ? admins : current.admins,
      pcucode: pcucode !== undefined ? String(pcucode).trim() : current.pcucode,
      pcuname: pcuname !== undefined ? String(pcuname).trim() : current.pcuname,
      pcuAddress: pcuAddress !== undefined ? String(pcuAddress).trim() : current.pcuAddress,
      motherHospital: motherHospital !== undefined ? String(motherHospital).trim() : current.motherHospital,
      allowedOrigins: Array.isArray(allowedOrigins) ? allowedOrigins : current.allowedOrigins,
      receiptSource: ['local', 'jhcis', 'both'].includes(receiptSource) ? receiptSource : (current.receiptSource || 'local'),
      autoUpdateOnLaunch: autoUpdateOnLaunch !== undefined ? Boolean(autoUpdateOnLaunch) : (current.autoUpdateOnLaunch !== false),
      autoCheckUpdates: autoCheckUpdates !== undefined ? Boolean(autoCheckUpdates) : (current.autoCheckUpdates !== false),
      updateRepo: cleanRepo || current.updateRepo || 'fightmpt-oss/drug-store',
      substockLockDaysEnabled: nextLockEnabled,
      substockAllowedDays: cleanAllowedDays.length > 0 ? cleanAllowedDays : [1]
    });

    const sanitized = { ...updated, password: updated.password ? '••••••••' : '' };
    res.json({
      success: true,
      connectionChanged,
      message: updated.isConnected
        ? 'บันทึกการตั้งค่าและเชื่อมต่อ JHCIS สำเร็จแล้ว!'
        : (updated.mode === 'demo' ? 'บันทึกการตั้งค่าเรียบร้อย (โหมดจำลอง — ข้อมูลจากชุดตัวอย่าง ไม่ใช่ข้อมูลจริง)' : 'บันทึกแล้ว แต่ยังเชื่อมต่อ JHCIS ไม่สำเร็จ (ระบบจะบล็อกการใช้งานจนกว่าจะเชื่อมต่อได้)'),
      data: sanitized,
      schema: getSchemaStatus()
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post('/test', async (req, res) => {
  try {
    const { host, port, user, password, database, charset } = req.body;
    const current = getConfig();

    const testParams = {
      host: host || current.host,
      port: Number(port) || current.port,
      user: user !== undefined ? user : current.user,
      password: password !== undefined && password !== '••••••••' ? password : current.password,
      database: database || current.database,
      charset: charset || current.charset
    };

    const result = await testConnection(testParams);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------------------
// ระบบสำรองและจัดการข้อมูลอัตโนมัติ (Auto-Backup & Data Management)
// -------------------------------------------------------------------------
const backupService = require('../services/backupService');
const fs = require('fs');
const path = require('path');

// GET /api/settings/backups — ดูรายการไฟล์สำรองข้อมูลทั้งหมด
router.get('/backups', (req, res) => {
  try {
    const list = backupService.listBackups();
    res.json({ success: true, ...list });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/settings/backups/summary — สรุปจำนวนข้อมูลทั้งหมดในระบบก่อนสำรองข้อมูล
router.get('/backups/summary', (req, res) => {
  try {
    const summary = backupService.getLiveBackupSummary();
    res.json({ success: true, data: summary });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/settings/backups/directory — ตั้งค่าเปลี่ยนโฟลเดอร์สำรองข้อมูลหลักถาวร (Admin only)
router.post('/backups/directory', requireAdmin, (req, res) => {
  try {
    const { backupDir, copyExisting } = req.body || {};
    const result = backupService.setBackupDirectory(backupDir, {
      copyExisting: Boolean(copyExisting),
      actor: req.user?.username || 'admin'
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  }
});

// POST /api/settings/backups/create — สร้างภาพรวมสำรองข้อมูลทันที (Full Snapshot)
router.post('/backups/create', (req, res) => {
  try {
    const reason = req.body?.reason || 'สำรองข้อมูลด่วนโดยผู้ใช้';
    const actor = req.user?.username || 'user';
    const result = backupService.createFullSnapshot(reason, actor);
    res.json({ success: true, message: 'สร้างไฟล์สำรองข้อมูลครบวงจรสำเร็จ', data: result });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  }
});

// POST /api/settings/backups/export — สร้าง Full Snapshot (ไฟล์รวม หรือโฟลเดอร์แยกหมวด) พร้อมตัวเลือกตั้งเป็นโฟลเดอร์หลัก
router.post('/backups/export', (req, res) => {
  try {
    const reason = req.body?.reason || 'สำรองข้อมูลครบวงจรโดยผู้ใช้';
    const targetDir = req.body?.targetDir ? String(req.body.targetDir).trim() : '';
    const format = req.body?.format === 'separated' ? 'separated' : 'single';
    const setAsDefault = Boolean(req.body?.setAsDefault);
    if ((targetDir || setAsDefault) && req.user?.role !== 'admin') {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN',
        message: 'การระบุโฟลเดอร์ปลายทางหรือเปลี่ยนโฟลเดอร์หลักบนเครื่อง Server ต้องใช้บัญชีผู้ดูแลระบบ (admin) เท่านั้น'
      });
    }
    const actor = req.user?.username || 'user';
    const result = backupService.createFullSnapshot(reason, actor, {
      targetDir: targetDir || undefined,
      format,
      setAsDefault,
      returnSnapshot: true
    });
    res.json({
      success: true,
      message: result.bundleFolderPath
        ? `สำรองข้อมูลแบบแยกไฟล์สำเร็จ (${result.separatedFileCount} ไฟล์) ที่ ${result.bundleFolderPath}`
        : (result.customSavedPath
            ? `สำรองข้อมูลทั้งหมดสำเร็จและบันทึกไว้ที่ ${result.customSavedPath}`
            : 'สร้างไฟล์สำรองข้อมูลครบวงจรสำเร็จ'),
      data: result
    });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  }
});

// POST /api/settings/backups/preview-restore — ตรวจสอบเปรียบเทียบข้อมูลเดิมกับไฟล์สำรองก่อนกู้คืน (Admin only)
router.post('/backups/preview-restore', requireAdmin, (req, res) => {
  try {
    const { snapshot, filename, sourceFilename } = req.body || {};
    const preview = backupService.previewRestoreSnapshot({ snapshot, filename, sourceFilename });
    res.json({ success: true, data: preview });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  }
});

// GET /api/settings/backups/download/:filename — ดาวน์โหลดไฟล์สำรองข้อมูล (Admin only)
router.get('/backups/download/:filename', requireAdmin, (req, res) => {
  try {
    const filename = path.basename(req.params.filename);
    const filePath = path.join(backupService.getBackupDir(), filename);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: 'ไม่พบไฟล์สำรองข้อมูลที่ระบุ' });
    }
    res.download(filePath, filename);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/settings/backups/restore — กู้คืนข้อมูลจากไฟล์สำรอง (Admin only)
router.post('/backups/restore', requireAdmin, (req, res) => {
  try {
    const { filename, mode, includeConfig } = req.body || {};
    if (!filename) return res.status(400).json({ success: false, message: 'กรุณาระบุชื่อไฟล์สำรองที่ต้องการกู้คืน' });
    const result = backupService.restoreFromBackup(filename, req.user?.username, {
      mode: mode || 'replace_all',
      includeConfig: Boolean(includeConfig)
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  }
});

// POST /api/settings/backups/import-snapshot — นำเข้าข้อมูลจากไฟล์ Full Snapshot หรือไฟล์แยกหมวด (.json) (Admin only)
router.post('/backups/import-snapshot', requireAdmin, (req, res) => {
  try {
    const { snapshot, includeConfig, mode, sourceFilename } = req.body || {};
    if (snapshot === undefined || snapshot === null || typeof snapshot !== 'object') {
      return res.status(400).json({ success: false, message: 'กรุณาเลือกไฟล์สำรองข้อมูล (.json) ที่ถูกต้อง' });
    }
    const result = backupService.restoreFromSnapshotObject(snapshot, {
      actor: req.user?.username || 'admin',
      includeConfig: Boolean(includeConfig),
      mode: mode || 'replace_all',
      sourceFilename: String(sourceFilename || '')
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------------------
// ฐานข้อมูลคู่ (SQLite + MySQL `drugstore_data`) & โฟลเดอร์ Auto_Daily / Manual
// -------------------------------------------------------------------------
const dualDbSyncService = require('../services/dualDbSyncService');

// GET /api/settings/dual-db/status — สถานะ SQLite, MySQL drugstore_data และรายการไฟล์สำรอง Auto_Daily/Manual
router.get('/dual-db/status', async (req, res) => {
  try {
    const status = await dualDbSyncService.getDualDbStatus();
    res.json({ success: true, ...status });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/settings/dual-db/sync — ซิงก์ SQLite <-> MySQL drugstore_data ทันที (Admin only)
router.post('/dual-db/sync', requireAdmin, async (req, res) => {
  try {
    const direction = String(req.body?.direction || 'both').trim();
    const overwrite = Boolean(req.body?.overwrite);
    let result;
    if (direction === 'sqlite') {
      result = dualDbSyncService.syncLocalJsonToSqlite(null, { propagateDeletes: false });
    } else if (direction === 'to_mysql') {
      result = await dualDbSyncService.syncSqliteToMysql({ propagateDeletes: false });
    } else if (direction === 'from_mysql') {
      result = await dualDbSyncService.hydrateFromMysql({ overwriteExisting: overwrite });
    } else {
      result = await dualDbSyncService.syncBidirectionalFromMysql();
    }
    const status = await dualDbSyncService.getDualDbStatus();
    res.json({ success: true, direction, ...result, status });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/settings/dual-db/folder-backup — สำรองชุด .db + .sql + FILE_LIST_*.txt ลงโฟลเดอร์ Manual/ (Admin only)
router.post('/dual-db/folder-backup', requireAdmin, async (req, res) => {
  try {
    const actor = req.user?.username || 'admin';
    const result = await dualDbSyncService.createVisibleBackupBundle({ mode: 'manual', actor });
    const status = await dualDbSyncService.getDualDbStatus();
    res.json({ success: true, ...result, status });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/settings/dual-db/folder-file — ดาวน์โหลดไฟล์จากโฟลเดอร์ Auto_Daily หรือ Manual (Admin only)
router.get('/dual-db/folder-file', requireAdmin, (req, res) => {
  try {
    const folder = String(req.query.folder || '').trim();
    const name = String(req.query.name || '').trim();
    const filePath = dualDbSyncService.resolveVisibleBackupFile(folder, name);
    if (!filePath) {
      return res.status(404).json({ success: false, message: 'ไม่พบไฟล์สำรองที่ระบุ' });
    }
    res.download(filePath, path.basename(filePath));
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/settings/dual-db/sqlite-download — ดาวน์โหลดไฟล์ฐานข้อมูล SQLite หลัก (drugstore.db) (Admin only)
router.get('/dual-db/sqlite-download', requireAdmin, (req, res) => {
  try {
    dualDbSyncService.syncLocalJsonToSqlite(null, { propagateDeletes: false });
    const dbPath = dualDbSyncService.getSqliteDbPath();
    if (!fs.existsSync(dbPath)) {
      return res.status(404).json({ success: false, message: 'ไม่พบไฟล์ฐานข้อมูล SQLite (drugstore.db)' });
    }
    res.download(dbPath, 'drugstore.db');
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// -------------------------------------------------------------------------
// ระบบตรวจสอบและอัปเดตเวอร์ชันผ่าน GitHub Releases (Auto-Update)
// -------------------------------------------------------------------------
const updaterService = require('../services/updaterService');

// GET /api/settings/update/status — ตรวจสอบสถานะเวอร์ชัน (ใช้ cache 15 นาที)
router.get('/update/status', async (req, res) => {
  try {
    const cfg = getConfig();
    const info = await updaterService.checkForUpdates({ force: false, timeoutMs: 4000 });
    res.json({
      ...info,
      autoUpdateOnLaunch: cfg.autoUpdateOnLaunch !== false,
      autoCheckUpdates: cfg.autoCheckUpdates !== false,
      isAdmin: req.user?.role === 'admin'
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/settings/update/check — กดตรวจเวอร์ชันใหม่ทันทีจาก GitHub
router.post('/update/check', async (req, res) => {
  try {
    const cfg = getConfig();
    const info = await updaterService.checkForUpdates({ force: true, timeoutMs: 8000 });
    res.json({
      ...info,
      autoUpdateOnLaunch: cfg.autoUpdateOnLaunch !== false,
      autoCheckUpdates: cfg.autoCheckUpdates !== false,
      isAdmin: req.user?.role === 'admin'
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/settings/update/progress — ติดตามเปอร์เซ็นต์และขั้นตอนการอัปเดตแบบเรียลไทม์
router.get('/update/progress', (req, res) => {
  res.json({
    success: true,
    ...updaterService.getUpdateProgress()
  });
});

// POST /api/settings/update/apply — ดาวน์โหลดแพ็กอัปเดตและรีสตาร์ทเซิร์ฟเวอร์อัตโนมัติ (Admin only)
router.post('/update/apply', requireAdmin, async (req, res) => {
  try {
    const actor = req.user?.username || 'admin';
    const force = Boolean(req.body?.force);
    const result = await updaterService.downloadAndApplyLatest({ actor, mode: 'web', force });

    if (result.requiresFullInstaller) {
      return res.json({
        success: false,
        ...result
      });
    }

    if (!result.success) {
      return res.status(result.offline ? 503 : 400).json(result);
    }

    if (result.alreadyLatest) {
      return res.json(result);
    }

    const cfg = getConfig();
    const port = Number(process.env.PORT) || Number(cfg.appPort) || 5050;
    res.on('finish', () => {
      setTimeout(() => {
        updaterService.scheduleServerRestart(port);
        process.exit(0);
      }, 600);
    });

    return res.json({
      success: true,
      restarting: true,
      ...result,
      message: `อัปเดตเป็นเวอร์ชัน v${result.toVersion} สำเร็จแล้ว! กำลังรีสตาร์ทเซิร์ฟเวอร์อัตโนมัติ...`
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
