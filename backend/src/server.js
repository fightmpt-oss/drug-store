const express = require('express');
const path = require('path');
const { initPool, getConfig, getSchemaStatus, getMode } = require('./config/db');
const { securityHeaders, rateLimit, corsRestrict } = require('./middleware/security');
const { getLanAddresses } = require('./services/mobileTunnelService');
const { initAllFolders, BACKUP_DIR, CATALOGUE_DIR } = require('./services/backupService');
const { getCurrentVersion, checkForUpdates } = require('./services/updaterService');
const dualDbSyncService = require('./services/dualDbSyncService');

const authRouter = require('./routes/auth');
const stockRouter = require('./routes/stock');
const excelRouter = require('./routes/excel');
const mappingRouter = require('./routes/mapping');
const settingsRouter = require('./routes/settings');
const catalogueRouter = require('./routes/catalogue');
const setupRouter = require('./routes/setup');
const safetyRouter = require('./routes/safety');

const app = express();
const PORT = Number(process.env.PORT) || Number(getConfig().appPort) || 5050;

app.disable('x-powered-by');
app.use(securityHeaders);
app.use(corsRestrict(getConfig));
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));
app.use(rateLimit({ windowMs: 60000, max: 600 })); // 600 req/นาที/IP พอสำหรับใช้งานจริง แต่กัน abuse

// API Routes (แต่ละ router บังคับ requireAuth ภายใน — ยกเว้น /api/auth และ /api/setup ซึ่งมีเงื่อนไขของตัวเอง)
app.use('/api/auth', authRouter);
app.use('/api/setup', setupRouter);
app.use('/api/stock', stockRouter);
app.use('/api/safety', safetyRouter);
app.use('/api/excel', excelRouter);
app.use('/api/mappings', mappingRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/catalogue', catalogueRouter);

// Serve frontend build if exists
const frontendDist = path.join(__dirname, '../../frontend/dist');
app.use(express.static(frontendDist));

app.get('/api/health', (req, res) => {
  const cfg = getConfig();
  const schema = getSchemaStatus();
  res.json({
    status: 'ok',
    system: 'JHCIS Drug Stock & Stock Card Engine',
    version: getCurrentVersion(),
    port: PORT,
    mode: getMode(), // 'live' | 'live_unavailable' | 'demo'
    configuredMode: cfg.mode,
    isConnected: cfg.isConnected,
    pcucode: cfg.pcucode || null,
    schemaRequiredMissing: schema.requiredMissing || [],
    schemaOptionalMissing: schema.optionalMissing || [],
    authRequired: true,
    timestamp: new Date().toISOString()
  });
});

// API 404 → JSON (ไม่ตกไปหน้า React)
app.use('/api', (req, res) => {
  res.status(404).json({ success: false, message: `ไม่พบ endpoint: ${req.method} ${req.originalUrl}` });
});

// API error handler — ตอบ JSON เสมอ (กัน HTML error ปนกับ client)
app.use('/api', (err, req, res, next) => {
  console.error('[API ERROR]', err.message);
  const status = err.status || (err.type === 'entity.too.large' ? 413 : 500);
  res.status(status).json({ success: false, message: err.message || 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์' });
});

// Fallback to React index.html for client-side routing
app.use((req, res) => {
  const indexHtml = path.join(frontendDist, 'index.html');
  if (require('fs').existsSync(indexHtml)) {
    res.sendFile(indexHtml);
  } else {
    res.json({
      message: 'JHCIS Drug Stock Backend API is running on port ' + PORT,
      frontendUrl: 'http://localhost:3000'
    });
  }
});

// เปิดหน้าต่างแอปแบบ Chrome / Edge (--app=...) ไร้แถบ URL (หรือแท็บเบราว์เซอร์ปกติเมื่อส่ง --browser-tab)
// ป้องกันการเปิดซ้ำ 2 หน้าต่างติดกันด้วย debounce 8 วินาที
const SHOULD_OPEN_BROWSER = process.argv.includes('--open');
const FORCE_BROWSER_TAB = process.argv.includes('--browser-tab');

function findAppBrowser() {
  if (process.platform !== 'win32') return null;
  const fs = require('fs');
  const pf = process.env.PROGRAMFILES || 'C:\\Program Files';
  const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
  const localApp = process.env.LOCALAPPDATA || '';
  const candidates = [
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    localApp ? path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    localApp ? path.join(localApp, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : ''
  ];
  for (const exe of candidates) {
    if (exe && fs.existsSync(exe)) return exe;
  }
  return null;
}

function openBrowser(url) {
  try {
    const fs = require('fs');
    const os = require('os');
    const debounceFile = path.join(os.tmpdir(), 'jhcis_drugstore_last_open.txt');
    const now = Date.now();
    try {
      if (fs.existsSync(debounceFile)) {
        const prev = Number(fs.readFileSync(debounceFile, 'utf8').trim()) || 0;
        if (now - prev < 8000) {
          return;
        }
      }
      fs.writeFileSync(debounceFile, String(now), 'utf8');
    } catch (e) {}

    const { spawn } = require('child_process');
    if (process.platform === 'win32') {
      const appBrowser = FORCE_BROWSER_TAB ? null : findAppBrowser();
      if (appBrowser) {
        spawn(
          appBrowser,
          [`--app=${url}`, '--start-maximized', '--disable-features=WebContentsForceDark'],
          { detached: true, stdio: 'ignore', windowsHide: false }
        ).unref();
      } else {
        spawn('cmd.exe', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      }
    } else {
      spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch (e) {
    console.error('[OPEN BROWSER] ไม่สามารถเปิดเบราว์เซอร์อัตโนมัติ:', e.message);
  }
}

// Start server
async function start() {
  // สร้างโฟลเดอร์สำหรับเก็บไฟล์ข้อมูลและ backup อัตโนมัติ (รองรับการติดตั้งที่หน่วยบริการอื่น)
  const folderPaths = initAllFolders();

  await initPool();
  if (process.env.NODE_ENV === 'test') {
    try {
      dualDbSyncService.ensureVisibleBackupStructure();
      dualDbSyncService.syncLocalJsonToSqlite(null, { propagateDeletes: false });
    } catch (e) {}
  } else {
    try {
      await dualDbSyncService.startupSyncAndHydrate();
    } catch (e) {
      console.warn('[DualDB] startup sync skipped:', e.message);
    }
  }

  const server = app.listen(PORT, () => {
    if (SHOULD_OPEN_BROWSER) openBrowser(`http://localhost:${PORT}/dashboard`);
    const cfg = getConfig();
    const lanAddrs = getLanAddresses(PORT);
    console.log(`=======================================================`);
    console.log(` 🏥 JHCIS Drug Stock & Stock Card Server`);
    console.log(` 🌐 Local PC: http://localhost:${PORT}`);
    if (lanAddrs.length > 0) {
      lanAddrs.forEach(a => {
        console.log(` 📱 LAN Wi-Fi (${a.interfaceName}): ${a.url}`);
      });
    }
    console.log(` 🔒 ทุก API ต้องเข้าสู่ระบบ (session) — jhcisdb อ่านอย่างเดียว`);
    console.log(` 🗄️  ฐานข้อมูลคู่: SQLite (${dualDbSyncService.getSqliteDbPath()}) + MySQL \`${dualDbSyncService.MYSQL_DB_NAME}\``);
    console.log(` 💾 โฟลเดอร์สำรองข้อมูล (Backup): ${folderPaths.backupDir}`);
    console.log(` 📁 โฟลเดอร์ Drug Catalogue: ${folderPaths.catalogueDir}`);
    console.log(` 📡 โหมด: ${getMode()} | หน่วยบริการ: ${cfg.pcucode || 'ยังไม่ระบุ'} ${cfg.pcuname || ''}`);
    console.log(` 📦 เวอร์ชัน: v${getCurrentVersion()} | GitHub Repo: ${cfg.updateRepo || 'fightmpt-oss/drug-store'}`);
    console.log(`=======================================================`);

    // ซิงก์ฐานข้อมูลคู่ 2 ทิศทางทุก 60 วินาที (รองรับหลายเครื่อง Client) + สำรอง Auto_Daily วันละครั้ง
    if (process.env.NODE_ENV !== 'test') {
      setTimeout(() => {
        dualDbSyncService.runDailyBackupIfNeeded().catch(() => {});
      }, 10000).unref();
      setInterval(() => {
        dualDbSyncService.syncBidirectionalFromMysql().catch(() => {});
      }, dualDbSyncService.AUTO_SYNC_INTERVAL_SEC * 1000).unref();
      setInterval(() => {
        dualDbSyncService.runDailyBackupIfNeeded().catch(() => {});
      }, 600000).unref();
    }

    // ตรวจสอบอัปเดตเวอร์ชันใหม่บน GitHub แบบเบื้องหลัง (เหมาะสำหรับเครื่อง Server ที่เปิดทิ้งไว้ 24 ชม.)
    if (cfg.autoCheckUpdates !== false && process.env.NODE_ENV !== 'test') {
      setTimeout(() => {
        checkForUpdates({ force: false, timeoutMs: 4000 }).catch(() => {});
      }, 15000).unref();
      setInterval(() => {
        if (getConfig().autoCheckUpdates !== false) {
          checkForUpdates({ force: true, timeoutMs: 4000 }).catch(() => {});
        }
      }, 6 * 60 * 60 * 1000).unref();
    }
  });

  // ถ้าพอร์ตถูกใช้อยู่แล้ว (เช่น เปิดระบบซ้ำ) — ถ้าเป็นระบบคลังยาเดิม ให้เปิดเบราว์เซอร์ไปหน้าเดิมแล้วจบ
  server.on('error', (err) => {
    if (err.code !== 'EADDRINUSE') {
      console.error('[SERVER ERROR]', err.message);
      process.exit(1);
    }
    const http = require('http');
    const req = http.get({ host: '127.0.0.1', port: PORT, path: '/api/health', timeout: 2000 }, (res) => {
      let body = '';
      res.on('data', c => { body += c; });
      res.on('end', () => {
        if (res.statusCode === 200 && body.includes('JHCIS Drug Stock')) {
          console.log(` ℹ️  ระบบคลังยาทำงานอยู่แล้วที่พอร์ต ${PORT} — เปิดหน้าเว็บเดิม`);
          if (SHOULD_OPEN_BROWSER) openBrowser(`http://localhost:${PORT}/dashboard`);
          setTimeout(() => process.exit(0), 1500);
        } else {
          console.error(` ❌ พอร์ต ${PORT} ถูกใช้งานโดยโปรแกรมอื่น — กรุณาปิดโปรแกรมนั้น หรือกำหนด PORT ใหม่`);
          process.exit(1);
        }
      });
    });
    req.on('error', () => {
      console.error(` ❌ พอร์ต ${PORT} ถูกใช้งานโดยโปรแกรมอื่น — กรุณาปิดโปรแกรมนั้น หรือกำหนด PORT ใหม่`);
      process.exit(1);
    });
    req.on('timeout', () => req.destroy());
  });
}

start();
