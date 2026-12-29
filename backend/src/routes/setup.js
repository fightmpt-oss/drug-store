// setup.js — ตัวช่วยตั้งค่าการเชื่อมต่อ JHCIS ครั้งแรก (First-run Setup)
// เงื่อนไขความปลอดภัย (ป้องกันการถูกใช้ช่องโหว่ก่อนยืนยันตัวตน):
//   1. เปิดใช้ได้เฉพาะเมื่อ "โหมด live แต่เชื่อมต่อ DB ไม่ได้" (first run / IP เปลี่ยน)
//      เมื่อเชื่อมต่อได้แล้ว การแก้การเชื่อมต่อต้อง login เป็น admin ที่หน้าตั้งค่าเท่านั้น
//   2. ใช้ได้จากเครื่องเซิร์ฟเวอร์เอง (localhost) เท่านั้น — คนนั่งหน้าเครื่องนี้เข้าถึง
//      ไฟล์ config.json ได้อยู่แล้ว จึงไม่เพิ่มอำนาจใหม่ให้ผู้ไม่หวังดีบน LAN
const express = require('express');
const router = express.Router();
const { getConfig, saveConfig, testConnection, getMode, isLive } = require('../config/db');
const updaterService = require('../services/updaterService');

function sanitizePublicUpdateInfo(info = {}, cfg = {}, req = null) {
  return {
    success: true,
    currentVersion: info.currentVersion || updaterService.getCurrentVersion(),
    currentBuildNumber: info.currentBuildNumber || 0,
    currentGitSha: info.currentGitSha || '',
    hasUpdate: Boolean(info.hasUpdate),
    noReleaseYet: Boolean(info.noReleaseYet),
    offline: Boolean(info.offline),
    latestVersion: info.latestVersion || info.currentVersion || updaterService.getCurrentVersion(),
    latestBuildNumber: info.latestBuildNumber || 0,
    latestGitSha: info.latestGitSha || '',
    publishedAt: info.release?.publishedAt || info.publishedAt || null,
    releaseNotes: info.release?.body || info.releaseNotes || '',
    zipSize: info.release?.zipSize || 0,
    htmlUrl: info.release?.htmlUrl || null,
    exeUrl: info.release?.exeUrl || null,
    repo: info.updateRepo || cfg.updateRepo || updaterService.DEFAULT_REPO,
    installPath: updaterService.APP_ROOT,
    autoUpdateOnLaunch: cfg.autoUpdateOnLaunch !== false,
    isLocal: req ? isLocalRequest(req) : false,
    checkedAt: info.lastCheckedAt || new Date().toISOString(),
    error: info.checkError || info.error || null
  };
}

function isLocalRequest(req) {
  const ip = String(req.ip || req.socket?.remoteAddress || '').replace('::ffff:', '');
  return ip === '127.0.0.1' || ip === '::1' || ip === 'localhost';
}

function guard(req, res) {
  // กฎความปลอดภัย 1: อนุญาตให้ตั้งค่าและทดสอบการเชื่อมต่อเฉพาะจากเครื่องเซิร์ฟเวอร์ (localhost) เท่านั้น
  if (!isLocalRequest(req)) {
    res.status(403).json({
      success: false,
      code: 'LOCAL_ONLY',
      message: `การตั้งค่าเชื่อมต่อฐานข้อมูลทำได้เฉพาะจากเครื่องเซิร์ฟเวอร์ที่ติดตั้งระบบเท่านั้น (เปิด http://localhost:${Number(process.env.PORT) || Number(getConfig().appPort) || 5050} บนเครื่องเซิร์ฟเวอร์)`
    });
    return false;
  }
  // กฎความปลอดภัย 2: เมื่อเชื่อมต่อฐานข้อมูล JHCIS ได้แล้ว การแก้ไขต้อง login เป็น admin ในหน้าตั้งค่าเท่านั้น
  if (isLive()) {
    res.status(403).json({
      success: false,
      code: 'ALREADY_CONNECTED',
      message: 'ระบบเชื่อมต่อฐานข้อมูล JHCIS อยู่แล้ว — กรุณาเข้าสู่ระบบด้วยบัญชีผู้ดูแลระบบ (admin) เพื่อแก้ไขการเชื่อมต่อในหน้าตั้งค่า'
    });
    return false;
  }
  return true;
}

// สถานะการเชื่อมต่อฐานข้อมูล
router.get('/status', (req, res) => {
  const mode = getMode();
  const current = getConfig();
  const local = isLocalRequest(req);
  const connected = isLive();
  res.json({
    success: true,
    mode,
    isLive: connected,
    isConnected: connected,
    setupNeeded: !connected,
    isLocal: local,
    pcucode: current.pcucode || '',
    pcuname: current.pcuname || '',
    config: {
      host: current.host || 'localhost',
      port: current.port || 3333,
      user: current.user || 'root',
      database: current.database || 'jhcisdb',
      charset: current.charset || 'tis620'
    }
  });
});

// ทดสอบการเชื่อมต่อ (ใช้ค่าจากฟอร์ม ไม่แตะ config จริง)
router.post('/test', async (req, res) => {
  if (!guard(req, res)) return;
  try {
    const { host, port, user, password, database, charset } = req.body || {};
    const current = getConfig();
    const result = await testConnection({
      host: host || current.host,
      port: Number(port) || current.port,
      user: user !== undefined ? user : current.user,
      password: password !== undefined && password !== '••••••••' ? password : current.password,
      database: database || current.database,
      charset: charset || current.charset
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// บันทึก + เชื่อมต่อ (บันทึกเฉพาะฟิลด์การเชื่อมต่อ DB — แตะอย่างอื่นไม่ได้)
router.post('/complete', async (req, res) => {
  if (!guard(req, res)) return;
  try {
    const { host, port, user, password, database, charset } = req.body || {};
    const current = getConfig();
    if (!host && !database && password === undefined) {
      return res.status(400).json({ success: false, message: 'กรุณากรอกข้อมูลการเชื่อมต่ออย่างน้อย 1 รายการ' });
    }

    const isNewServer = (host && host !== current.host) || (port && Number(port) !== Number(current.port)) || (database && database !== current.database);
    const updated = await saveConfig({
      host: host || current.host,
      port: Number(port) || current.port,
      user: user !== undefined ? user : current.user,
      password: password !== undefined ? password : current.password,
      database: database || current.database,
      charset: charset || current.charset,
      ...(isNewServer ? { pcucode: '', pcuname: '', pcuAddress: '' } : {}),
      mode: 'live'
    });

    if (!updated.isConnected) {
      return res.status(502).json({
        success: false,
        message: `บันทึกแล้ว แต่ยังเชื่อมต่อไม่สำเร็จ: ตรวจสอบว่า JHCIS เปิดใช้งาน/อนุญาตการเชื่อมต่อจากเครื่องนี้ (ผู้ใช้ MySQL ต้องมีสิทธิ์เข้าถึง) — สามารถแก้ค่าแล้วกดบันทึกใหม่ได้`
      });
    }

    res.json({
      success: true,
      message: `เชื่อมต่อ JHCIS สำเร็จ (หน่วยบริการ: ${updated.pcucode || 'ไม่พบรหัส'}) — กรุณาเข้าสู่ระบบด้วยบัญชีผู้ใช้ JHCIS ของท่าน`,
      data: { isConnected: true, pcucode: updated.pcucode, pcuname: updated.pcuname }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// สถานะอัปเดตเวอร์ชันก่อนเข้าสู่ระบบ (Read-Only — เปิดเผยเฉพาะเลขเวอร์ชันและหมายเหตุรีลีส)
router.get('/update-status', async (req, res) => {
  const cfg = getConfig();
  try {
    const info = await updaterService.checkForUpdates({ force: false, timeoutMs: 3500 });
    return res.json(sanitizePublicUpdateInfo(info, cfg, req));
  } catch (err) {
    return res.json(sanitizePublicUpdateInfo({ error: err.message }, cfg, req));
  }
});

router.post('/update-check', async (req, res) => {
  const cfg = getConfig();
  try {
    const info = await updaterService.checkForUpdates({ force: true, timeoutMs: 7000 });
    return res.json(sanitizePublicUpdateInfo(info, cfg, req));
  } catch (err) {
    return res.json(sanitizePublicUpdateInfo({ error: err.message }, cfg, req));
  }
});

// ความคืบหน้าการอัปเดตแบบเรียลไทม์ก่อนเข้าสู่ระบบ (non-sensitive %)
router.get('/update-progress', (req, res) => {
  return res.json({
    success: true,
    ...updaterService.getUpdateProgress()
  });
});

// สั่งอัปเดต/ติดตั้งทับเวอร์ชันล่าสุดได้จากหน้า Login เฉพาะเครื่อง Server (localhost) เท่านั้น
router.post('/update-apply', async (req, res) => {
  if (!isLocalRequest(req)) {
    return res.status(403).json({
      success: false,
      code: 'LOCAL_ONLY',
      message: 'การกดอัปเดตจากหน้าเข้าสู่ระบบทำได้เฉพาะจากเครื่องเซิร์ฟเวอร์ (localhost) เท่านั้น — เครื่องอื่นกรุณาเข้าสู่ระบบด้วยบัญชี Admin'
    });
  }
  try {
    const force = Boolean(req.body?.force);
    const result = await updaterService.downloadAndApplyLatest({
      actor: 'localhost-prelogin',
      mode: 'web',
      force
    });

    if (result.requiresFullInstaller) {
      return res.json({ success: false, ...result });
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
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ตั้งค่า autoUpdateOnLaunch และ updateRepo จากหน้า Login (localhost only)
router.post('/update-config', async (req, res) => {
  if (!isLocalRequest(req)) {
    return res.status(403).json({
      success: false,
      code: 'LOCAL_ONLY',
      message: 'การแก้ไขแหล่งอัปเดตทำได้เฉพาะจากเครื่องเซิร์ฟเวอร์ (localhost) เท่านั้น'
    });
  }
  try {
    const patch = {};
    if (req.body?.autoUpdateOnLaunch !== undefined) {
      patch.autoUpdateOnLaunch = Boolean(req.body.autoUpdateOnLaunch);
    }
    if (req.body?.updateRepo !== undefined) {
      let rawRepo = String(req.body.updateRepo || '').trim();
      const ghMatch = rawRepo.match(/github\.com\/([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)/i);
      if (ghMatch && ghMatch[1]) {
        rawRepo = ghMatch[1].replace(/\.git$/i, '');
      }
      if (!updaterService.REPO_RE.test(rawRepo)) {
        return res.status(400).json({
          success: false,
          message: 'รูปแบบ GitHub Repo ไม่ถูกต้อง (ตัวอย่าง: fightmpt-oss/drug-store)'
        });
      }
      patch.updateRepo = rawRepo;
    }
    if (Object.keys(patch).length === 0) {
      return res.status(400).json({ success: false, message: 'ไม่มีข้อมูลที่ต้องการบันทึก' });
    }
    const updated = await saveConfig(patch, 'localhost-prelogin');
    return res.json({
      success: true,
      autoUpdateOnLaunch: updated.autoUpdateOnLaunch !== false,
      repo: updated.updateRepo || updaterService.DEFAULT_REPO,
      message: 'บันทึกการตั้งค่าอัปเดตเรียบร้อยแล้ว'
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
