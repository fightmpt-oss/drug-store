// updater-cli.js — ตัวช่วยอัปเดตเมื่อเปิดจากไอคอน Desktop (--on-launch) และรีสตาร์ทเซิร์ฟเวอร์อัตโนมัติ (--restart-server)
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const APP_ROOT = path.resolve(__dirname, '../..');
const { getConfig } = require('./config/db');
const updaterService = require('./services/updaterService');

function parseArg(flag, fallback = '') {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return fallback;
}

function isLocalServerRunning(port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port: Number(port) || 5050, path: '/api/health', timeout: timeoutMs },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
  });
}

function isPidAlive(pid) {
  if (!pid || !Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function handleOnLaunch() {
  if (process.env.JHCIS_SKIP_AUTO_UPDATE === '1') {
    process.exit(0);
  }
  if (fs.existsSync(path.join(APP_ROOT, '.git')) && process.env.JHCIS_FORCE_UPDATE_IN_GIT !== '1') {
    updaterService.appendUpdateLog('SKIP (on-launch): dev git workspace (.git detected)');
    process.exit(0);
  }

  const lockFile = path.join(os.tmpdir(), 'jhcis_drugstore_updater.lock');
  try {
    if (fs.existsSync(lockFile)) {
      const stat = fs.statSync(lockFile);
      if (Date.now() - stat.mtimeMs < 60000) {
        updaterService.appendUpdateLog('SKIP (on-launch): another updater instance already running');
        process.exit(0);
      }
    }
    fs.writeFileSync(lockFile, String(process.pid), 'utf8');
  } catch (e) {}

  try {
    const cfg = getConfig();
    if (cfg.autoUpdateOnLaunch === false) {
      process.exit(0);
    }
    const port = Number(cfg.appPort) || 5050;
    const running = await isLocalServerRunning(port, 800);
    if (running) {
      updaterService.appendUpdateLog(`SKIP (on-launch): server already running on port ${port}`);
      process.exit(0);
    }

    const check = await updaterService.checkForUpdates({ force: true, timeoutMs: 3500 });
    if (!check.success || !check.hasUpdate || !check.release?.zipUrl) {
      process.exit(0);
    }

    updaterService.appendUpdateLog(`AUTO-UPDATE (on-launch): found v${check.latestVersion}, applying...`);
    await updaterService.downloadAndApplyLatest({
      actor: 'desktop-launcher',
      mode: 'on-launch'
    });
  } catch (err) {
    updaterService.appendUpdateLog(`WARNING (on-launch): ${err.message}`);
  } finally {
    try { if (fs.existsSync(lockFile)) fs.unlinkSync(lockFile); } catch (e) {}
  }
  process.exit(0);
}

async function handleRestartServer() {
  const oldPid = parseInt(parseArg('--pid', '0'), 10);
  const port = parseInt(parseArg('--port', '5050'), 10) || 5050;

  try {
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline && isPidAlive(oldPid)) {
      await sleep(250);
    }
    await sleep(300);

    const bundledNode = path.join(APP_ROOT, 'bin', 'node.exe');
    const nodeBin = fs.existsSync(bundledNode) ? bundledNode : process.execPath;
    const serverScript = path.join(APP_ROOT, 'backend', 'src', 'server.js');
    const backendDir = path.join(APP_ROOT, 'backend');

    const child = spawn(nodeBin, [serverScript], {
      cwd: backendDir,
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child.unref();
    updaterService.appendUpdateLog(`RESTARTED: new server spawned (port=${port}, oldPid=${oldPid || 'n/a'})`);
  } catch (err) {
    updaterService.appendUpdateLog(`ERROR (restart-server): ${err.message}`);
  }
  process.exit(0);
}

if (process.argv.includes('--on-launch')) {
  handleOnLaunch();
} else if (process.argv.includes('--restart-server')) {
  handleRestartServer();
} else {
  process.exit(0);
}
