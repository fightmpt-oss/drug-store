// updaterService.js — ระบบตรวจสอบและอัปเดตเวอร์ชันอัตโนมัติผ่าน GitHub Releases
// ปลอดภัยสำหรับทุก รพ.สต. / หน่วยบริการ:
//   - ไม่ต้องติดตั้ง Git หรือ Node.js และไม่ต้องใช้ GitHub Token (ดึงจาก Public Release)
//   - ตรวจสอบ SHA-256 ก่อนแตกไฟล์, สำรองข้อมูลอัตโนมัติ (Full Snapshot) และ Rollback อัตโนมัติหากผิดพลาด
//   - ห้ามเขียนทับไฟล์ตั้งค่าและข้อมูลเฉพาะหน่วยบริการ (config.json, localdb, mappings.json, backup, received_documents, drugcatalogue)

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const https = require('https');
const http = require('http');
const { URL } = require('url');
const { execFileSync, spawn } = require('child_process');

const APP_ROOT = path.resolve(__dirname, '../../..');
const DEFAULT_REPO = 'fightmpt-oss/drug-store';
const REPO_RE = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
const CHECK_CACHE_TTL_MS = 15 * 60 * 1000; // 15 นาที

const PROTECTED_EXACT = new Set([
  'backend/config.json',
  'config.json',
  'backend/src/data/mappings.json',
  'backend/src/data/initial_stock.json'
]);

const PROTECTED_DIR_PREFIXES = [
  'backend/src/data/localdb',
  'backend/uploads',
  'backup',
  'drugcatalogue',
  'received_documents',
  'logs',
  'bin',
  '.git'
];

let cachedCheck = null;
let cachedAt = 0;
let cachedRepo = '';
let updateInProgress = false;

const INITIAL_PROGRESS = {
  state: 'idle',
  step: 0,
  totalSteps: 7,
  percent: 0,
  label: 'พร้อมตรวจสอบอัปเดต',
  detail: '',
  downloadedMb: 0,
  totalMb: 0,
  targetVersion: '',
  error: null,
  updatedAt: null
};

let updateProgress = { ...INITIAL_PROGRESS };

function setUpdateProgress(patch = {}) {
  const next = { ...updateProgress, ...patch };
  const rawPct = Number(next.percent);
  next.percent = Number.isFinite(rawPct) ? Math.max(0, Math.min(100, Math.round(rawPct))) : 0;
  next.updatedAt = new Date().toISOString();
  updateProgress = next;
  return updateProgress;
}

function getUpdateProgress() {
  return { ...updateProgress, inProgress: updateInProgress };
}

function normalizeRelPath(relPath) {
  let norm = String(relPath || '')
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/^\/+/, '');
  return norm;
}

function isProtectedPath(relPath, { allowNodeModules = false } = {}) {
  const norm = normalizeRelPath(relPath);
  if (!norm) return true;
  // ป้องกัน path traversal (..) และ Windows drive prefix
  const parts = norm.split('/');
  if (parts.some(p => p === '..' || p === '') || /^[a-zA-Z]:/.test(norm)) {
    return true;
  }
  const lower = norm.toLowerCase();
  if (PROTECTED_EXACT.has(lower)) return true;

  for (const dir of PROTECTED_DIR_PREFIXES) {
    if (lower === dir || lower.startsWith(`${dir}/`)) {
      return true;
    }
  }

  if (!allowNodeModules && (lower === 'node_modules' || lower.startsWith('node_modules/'))) {
    return true;
  }
  if (lower === 'frontend/node_modules' || lower.startsWith('frontend/node_modules/')) {
    return true;
  }
  return false;
}

function getCurrentVersion(rootDir = APP_ROOT) {
  try {
    const pkgPath = path.join(rootDir, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (pkg && pkg.version) return String(pkg.version).trim();
    }
  } catch (e) {}
  return '1.0.0';
}

function getLocalBuildInfo(rootDir = APP_ROOT) {
  const version = getCurrentVersion(rootDir);
  try {
    const buildPath = path.join(rootDir, 'build-info.json');
    if (fs.existsSync(buildPath)) {
      const info = JSON.parse(fs.readFileSync(buildPath, 'utf8'));
      if (info && typeof info === 'object') {
        return {
          version: info.version ? String(info.version).trim() : version,
          buildNumber: Number(info.buildNumber) || 0,
          gitSha: info.gitSha ? String(info.gitSha).trim() : '',
          builtAt: info.builtAt ? String(info.builtAt).trim() : ''
        };
      }
    }
  } catch (e) {}
  return { version, buildNumber: 0, gitSha: '', builtAt: '' };
}

function parseReleaseMeta(body, tagName, publishedAt = null) {
  const rawBody = String(body || '');
  const cleanTagVer = String(tagName || '').trim().replace(/^v/i, '');
  let meta = null;

  const m = rawBody.match(/<!--\s*drugstore-meta:(\{[\s\S]*?\})\s*-->/);
  if (m && m[1]) {
    try {
      meta = JSON.parse(m[1]);
    } catch (e) {}
  }

  const version = meta?.version
    ? String(meta.version).trim().replace(/^v/i, '')
    : (/^\d+\.\d+\.\d+/.test(cleanTagVer) ? cleanTagVer : '');

  return {
    version: version || '0.0.0',
    buildNumber: Number(meta?.buildNumber) || 0,
    gitSha: meta?.gitSha ? String(meta.gitSha).trim() : '',
    builtAt: meta?.builtAt ? String(meta.builtAt).trim() : (publishedAt ? String(publishedAt).trim() : ''),
    dependenciesHash: meta?.dependenciesHash ? String(meta.dependenciesHash).trim() : '',
    cleanBody: rawBody.replace(/<!--\s*drugstore-meta:[\s\S]*?-->/g, '').trim()
  };
}

function isRemoteNewer(localInfo, remoteInfo) {
  if (!remoteInfo || !remoteInfo.version) return false;
  const localVer = localInfo?.version || '1.0.0';
  const cmp = compareSemver(remoteInfo.version, localVer);
  if (cmp > 0) return true;
  if (cmp < 0) return false;

  // เวอร์ชัน semver เท่ากัน: เปรียบเทียบ buildNumber / gitSha สำหรับ Auto-Release
  const localSha = localInfo?.gitSha ? String(localInfo.gitSha).trim() : '';
  const remoteSha = remoteInfo?.gitSha ? String(remoteInfo.gitSha).trim() : '';
  if (localSha && remoteSha && localSha === remoteSha) {
    return false;
  }

  const localBuild = Number(localInfo?.buildNumber) || 0;
  const remoteBuild = Number(remoteInfo?.buildNumber) || 0;
  if (remoteBuild > localBuild) {
    return true;
  }

  if (localSha && remoteSha && localSha !== remoteSha) {
    if (remoteInfo.builtAt && localInfo.builtAt) {
      return new Date(remoteInfo.builtAt).getTime() > new Date(localInfo.builtAt).getTime();
    }
    if (!localInfo.builtAt) return true;
  }

  return false;
}

function getDependenciesHash(rootDir = APP_ROOT) {
  try {
    const pkgPath = path.join(rootDir, 'package.json');
    if (!fs.existsSync(pkgPath)) return '';
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const deps = pkg && pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {};
    const canonical = {};
    for (const k of Object.keys(deps).sort()) {
      canonical[k] = deps[k];
    }
    return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  } catch (e) {
    return '';
  }
}

function parseSemver(ver) {
  const cleaned = String(ver || '').trim().replace(/^v/i, '');
  const [core, pre] = cleaned.split('-', 2);
  const segs = core.split('.').map(s => {
    const n = parseInt(s, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
  return {
    major: segs[0] || 0,
    minor: segs[1] || 0,
    patch: segs[2] || 0,
    hasPre: Boolean(pre && pre.trim()),
    pre: pre ? pre.trim() : ''
  };
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  if (pa.hasPre !== pb.hasPre) return pa.hasPre ? -1 : 1; // clean release > prerelease
  if (pa.pre !== pb.pre) return pa.pre > pb.pre ? 1 : -1;
  return 0;
}

function appendUpdateLog(message, rootDir = APP_ROOT) {
  try {
    const logDir = path.join(rootDir, 'logs');
    if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
    const line = `[${new Date().toISOString()}] ${message}\n`;
    fs.appendFileSync(path.join(logDir, 'updater.log'), line, 'utf8');
  } catch (e) {}
}

function getUpdateStatusPath(rootDir = APP_ROOT) {
  return path.join(rootDir, 'backend', 'src', 'data', 'localdb', 'update_status.json');
}

function readUpdateNotice(rootDir = APP_ROOT) {
  try {
    const p = getUpdateStatusPath(rootDir);
    if (!fs.existsSync(p)) return null;
    const raw = fs.readFileSync(p, 'utf8');
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

function writeUpdateNotice(payload, rootDir = APP_ROOT) {
  try {
    const p = getUpdateStatusPath(rootDir);
    const dir = path.dirname(p);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${p}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmp, p);
  } catch (e) {
    appendUpdateLog(`WARNING: failed writing update_status.json: ${e.message}`, rootDir);
  }
}

function getTargetRepo(overrideRepo) {
  let repo = overrideRepo;
  if (!repo) {
    try {
      const { getConfig } = require('../config/db');
      repo = getConfig().updateRepo;
    } catch (e) {
      // Fallback สำหรับสภาพแวดล้อม CI หรือสคริปต์ที่ไม่ต้องโหลด db.js/mysql2
      try {
        const cfgPath = path.join(APP_ROOT, 'backend', 'config.json');
        if (fs.existsSync(cfgPath)) {
          repo = JSON.parse(fs.readFileSync(cfgPath, 'utf8')).updateRepo;
        }
      } catch (e2) {}
    }
  }
  if (repo && REPO_RE.test(String(repo).trim())) {
    return String(repo).trim();
  }
  return DEFAULT_REPO;
}

function httpRequestWithRedirects(urlStr, { timeoutMs = 4000, maxRedirects = 5, headers = {}, binary = false, onProgress = null } = {}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch (err) {
      return reject(new Error(`URL ไม่ถูกต้อง: ${urlStr}`));
    }
    const client = parsed.protocol === 'http:' ? http : https;
    const ver = getCurrentVersion();
    const req = client.request(
      parsed,
      {
        method: 'GET',
        timeout: timeoutMs,
        headers: {
          'User-Agent': `JHCIS-Drug-Store-Updater/${ver}`,
          ...headers
        }
      },
      (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          if (maxRedirects <= 0) {
            return reject(new Error('HTTP redirect มากเกินกำหนด'));
          }
          const nextUrl = new URL(res.headers.location, parsed).toString();
          return httpRequestWithRedirects(nextUrl, {
            timeoutMs,
            maxRedirects: maxRedirects - 1,
            headers,
            binary,
            onProgress
          }).then(resolve, reject);
        }

        const totalBytes = Number(res.headers['content-length']) || 0;
        let receivedBytes = 0;
        let lastEmit = 0;
        const chunks = [];
        res.on('data', chunk => {
          chunks.push(chunk);
          receivedBytes += chunk.length;
          if (typeof onProgress === 'function') {
            const now = Date.now();
            if (now - lastEmit >= 100 || (totalBytes > 0 && receivedBytes >= totalBytes)) {
              lastEmit = now;
              onProgress({ receivedBytes, totalBytes });
            }
          }
        });
        res.on('end', () => {
          if (typeof onProgress === 'function') {
            onProgress({ receivedBytes, totalBytes });
          }
          const buf = Buffer.concat(chunks);
          resolve({ status, headers: res.headers, body: binary ? buf : buf.toString('utf8') });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`เชื่อมต่อหมดเวลา (${timeoutMs} ms)`));
    });
    req.on('error', (err) => reject(err));
    req.end();
  });
}

async function httpGetJson(url, timeoutMs = 4000) {
  const res = await httpRequestWithRedirects(url, {
    timeoutMs,
    headers: { Accept: 'application/vnd.github+json' },
    binary: false
  });
  let data = null;
  try {
    data = res.body ? JSON.parse(res.body) : null;
  } catch (e) {}
  return { status: res.status, headers: res.headers, data, rawBody: res.body };
}

async function downloadFile(url, destPath, timeoutMs = 30000, onProgress = null) {
  const res = await httpRequestWithRedirects(url, {
    timeoutMs,
    headers: { Accept: 'application/octet-stream' },
    binary: true,
    onProgress
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`ดาวน์โหลดไม่สำเร็จ (HTTP ${res.status})`);
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, res.body);
  return destPath;
}

function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function extractZipWindows(zipPath, destDir) {
  if (!fs.existsSync(zipPath)) {
    throw new Error(`ไม่พบไฟล์ zip: ${zipPath}`);
  }
  fs.mkdirSync(destDir, { recursive: true });
  const esc = s => String(s).replace(/'/g, "''");
  const psScript = `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${esc(zipPath)}', '${esc(destDir)}')`;
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', psScript],
    { windowsHide: true, stdio: 'pipe' }
  );
}

function findExtractedRoot(stageDir) {
  const directMarkers = ['update-manifest.json', 'package.json', 'backend', 'frontend'];
  if (directMarkers.some(m => fs.existsSync(path.join(stageDir, m)))) {
    return stageDir;
  }
  const entries = fs.readdirSync(stageDir, { withFileTypes: true }).filter(e => e.isDirectory());
  if (entries.length === 1) {
    return path.join(stageDir, entries[0].name);
  }
  return stageDir;
}

function collectFilesRecursively(baseDir, currentDir = baseDir) {
  let results = [];
  if (!fs.existsSync(currentDir)) return results;
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);
    const relPath = normalizeRelPath(path.relative(baseDir, fullPath));
    if (entry.isDirectory()) {
      results = results.concat(collectFilesRecursively(baseDir, fullPath));
    } else if (entry.isFile()) {
      results.push({ fullPath, relPath });
    }
  }
  return results;
}

async function checkForUpdates({ force = false, timeoutMs = 4000, repoOverride = '' } = {}) {
  const repo = getTargetRepo(repoOverride);
  const localInfo = getLocalBuildInfo();
  const currentVersion = localInfo.version;
  const lastUpdateNotice = readUpdateNotice();

  const now = Date.now();
  if (!force && cachedCheck && cachedRepo === repo && (now - cachedAt) < CHECK_CACHE_TTL_MS) {
    const remoteMeta = {
      version: cachedCheck.latestVersion || currentVersion,
      buildNumber: cachedCheck.latestBuildNumber || 0,
      gitSha: cachedCheck.latestGitSha || '',
      builtAt: cachedCheck.release?.publishedAt || ''
    };
    return {
      ...cachedCheck,
      currentVersion,
      currentBuildNumber: localInfo.buildNumber,
      currentGitSha: localInfo.gitSha,
      hasUpdate: cachedCheck.latestVersion ? isRemoteNewer(localInfo, remoteMeta) : false,
      lastUpdateNotice
    };
  }

  const lastCheckedAt = new Date().toISOString();
  const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;

  try {
    const res = await httpGetJson(apiUrl, timeoutMs);

    if (res.status === 404) {
      const result = {
        success: true,
        currentVersion,
        currentBuildNumber: localInfo.buildNumber,
        currentGitSha: localInfo.gitSha,
        latestVersion: currentVersion,
        latestBuildNumber: localInfo.buildNumber,
        latestGitSha: localInfo.gitSha,
        hasUpdate: false,
        noReleaseYet: true,
        updateRepo: repo,
        release: null,
        lastCheckedAt,
        lastUpdateNotice
      };
      cachedCheck = result;
      cachedAt = now;
      cachedRepo = repo;
      return result;
    }

    if (res.status === 403 || res.status === 429) {
      const msg = res.data?.message || `GitHub API rate-limit (${res.status})`;
      return {
        success: false,
        offline: true,
        checkError: `ไม่สามารถตรวจสอบได้ชั่วคราว: ${msg}`,
        currentVersion,
        currentBuildNumber: localInfo.buildNumber,
        currentGitSha: localInfo.gitSha,
        hasUpdate: false,
        updateRepo: repo,
        release: null,
        lastCheckedAt,
        lastUpdateNotice
      };
    }

    if (res.status < 200 || res.status >= 300 || !res.data) {
      return {
        success: false,
        offline: true,
        checkError: `GitHub ตอบกลับ HTTP ${res.status}`,
        currentVersion,
        currentBuildNumber: localInfo.buildNumber,
        currentGitSha: localInfo.gitSha,
        hasUpdate: false,
        updateRepo: repo,
        release: null,
        lastCheckedAt,
        lastUpdateNotice
      };
    }

    const rel = res.data;
    const tagName = String(rel.tag_name || rel.name || '').trim();
    const parsedMeta = parseReleaseMeta(rel.body, tagName, rel.published_at || null);
    const latestVersion = parsedMeta.version && parsedMeta.version !== '0.0.0'
      ? parsedMeta.version
      : (tagName.replace(/^v/i, '') || currentVersion);
    const assets = Array.isArray(rel.assets) ? rel.assets : [];

    const zipAsset =
      assets.find(a => /^drugstore-update.*\.zip$/i.test(a.name || '')) ||
      assets.find(a => /\.zip$/i.test(a.name || '')) ||
      null;

    const shaAsset =
      assets.find(a => /^drugstore-update.*\.sha256$/i.test(a.name || '')) ||
      assets.find(a => /\.sha256$/i.test(a.name || '')) ||
      null;

    const exeAsset =
      assets.find(a => /^Setup_JHCIS_DrugStore\.exe$/i.test(a.name || '')) ||
      assets.find(a => /\.exe$/i.test(a.name || '')) ||
      null;

    const hasUpdate = isRemoteNewer(localInfo, {
      version: latestVersion,
      buildNumber: parsedMeta.buildNumber,
      gitSha: parsedMeta.gitSha,
      builtAt: parsedMeta.builtAt
    });
    const result = {
      success: true,
      currentVersion,
      currentBuildNumber: localInfo.buildNumber,
      currentGitSha: localInfo.gitSha,
      latestVersion,
      latestBuildNumber: parsedMeta.buildNumber,
      latestGitSha: parsedMeta.gitSha,
      hasUpdate,
      noReleaseYet: false,
      updateRepo: repo,
      release: {
        tagName,
        name: rel.name || tagName,
        body: parsedMeta.cleanBody,
        publishedAt: rel.published_at || null,
        htmlUrl: rel.html_url || `https://github.com/${repo}/releases`,
        zipUrl: zipAsset ? zipAsset.browser_download_url : null,
        zipName: zipAsset ? zipAsset.name : null,
        zipSize: zipAsset ? zipAsset.size : 0,
        shaUrl: shaAsset ? shaAsset.browser_download_url : null,
        exeUrl: exeAsset ? exeAsset.browser_download_url : null,
        exeName: exeAsset ? exeAsset.name : null,
        exeSize: exeAsset ? exeAsset.size : 0
      },
      lastCheckedAt,
      lastUpdateNotice
    };

    cachedCheck = result;
    cachedAt = now;
    cachedRepo = repo;
    return result;
  } catch (err) {
    return {
      success: false,
      offline: true,
      checkError: err.message,
      currentVersion,
      currentBuildNumber: localInfo.buildNumber,
      currentGitSha: localInfo.gitSha,
      hasUpdate: false,
      updateRepo: repo,
      release: null,
      lastCheckedAt,
      lastUpdateNotice
    };
  }
}

async function applyUpdateFromZip({
  zipPath,
  expectedSha256 = '',
  rootDir = APP_ROOT,
  actor = 'admin',
  mode = 'web',
  releaseNotes = '',
  skipBackup = false,
  reportProgress = false
}) {
  if (!zipPath || !fs.existsSync(zipPath)) {
    throw new Error('ไม่พบไฟล์แพ็กอัปเดต (.zip)');
  }

  // 1. ตรวจสอบ SHA-256 ก่อนแตกไฟล์เสมอ
  if (reportProgress) {
    setUpdateProgress({
      state: 'verifying',
      step: 3,
      totalSteps: 7,
      percent: 70,
      label: 'กำลังตรวจสอบความสมบูรณ์ไฟล์ (SHA-256)...',
      detail: path.basename(zipPath)
    });
  }
  if (expectedSha256) {
    const cleanExpected = String(expectedSha256).trim().toLowerCase();
    const actual = (await computeFileSha256(zipPath)).toLowerCase();
    if (actual !== cleanExpected) {
      appendUpdateLog(`ERROR: SHA-256 mismatch (expected=${cleanExpected}, actual=${actual})`, rootDir);
      throw new Error(`ตรวจสอบความสมบูรณ์ไฟล์ (SHA-256) ไม่ผ่าน — ยกเลิกการอัปเดตเพื่อความปลอดภัย`);
    }
  }

  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const stageDir = path.join(os.tmpdir(), `drugstore-update-stage-${stamp}`);
  const rollbackDir = path.join(os.tmpdir(), `drugstore-rollback-${stamp}`);
  const copiedTargets = [];
  const newlyCreatedTargets = [];

  try {
    // 2. แตกไฟล์เข้า temp staging
    if (reportProgress) {
      setUpdateProgress({
        state: 'extracting',
        step: 4,
        totalSteps: 7,
        percent: 78,
        label: 'กำลังแตกไฟล์แพ็กอัปเดต...',
        detail: path.basename(zipPath)
      });
    }
    extractZipWindows(zipPath, stageDir);
    const extractedRoot = findExtractedRoot(stageDir);

    // 3. อ่าน manifest และ package.json เป้าหมาย
    let manifest = null;
    const manifestPath = path.join(extractedRoot, 'update-manifest.json');
    if (fs.existsSync(manifestPath)) {
      try {
        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      } catch (e) {}
    }

    const fromVersion = getCurrentVersion(rootDir);
    let toVersion = manifest?.version ? String(manifest.version).trim() : '';
    const stagedPkgPath = path.join(extractedRoot, 'package.json');
    if (!toVersion && fs.existsSync(stagedPkgPath)) {
      try {
        const sp = JSON.parse(fs.readFileSync(stagedPkgPath, 'utf8'));
        if (sp?.version) toVersion = String(sp.version).trim();
      } catch (e) {}
    }
    if (!toVersion) toVersion = fromVersion;

    // 4. เช็ก dependenciesHash (ถ้าเปลี่ยนไลบรารีและแพ็กไม่ได้รวม node_modules ต้องใช้ตัวติดตั้งเต็ม .exe)
    const currentDepsHash = getDependenciesHash(rootDir);
    const allowNodeModules = Boolean(manifest?.includesNodeModules);
    if (manifest?.dependenciesHash && currentDepsHash && manifest.dependenciesHash !== currentDepsHash && !allowNodeModules) {
      appendUpdateLog(`NOTICE: v${toVersion} requires full installer due to dependency changes`, rootDir);
      return {
        success: false,
        requiresFullInstaller: true,
        fromVersion,
        toVersion,
        message: 'เวอร์ชันนี้มีการเพิ่มไลบรารีใหม่ กรุณาดาวน์โหลดตัวติดตั้งเต็ม Setup_JHCIS_DrugStore.exe เพื่ออัปเกรด (ข้อมูลเดิมจะไม่หาย)'
      };
    }

    // 5. สำรองข้อมูลทั้งระบบก่อนเริ่มเขียนไฟล์
    if (reportProgress) {
      setUpdateProgress({
        state: 'backing_up',
        step: 5,
        totalSteps: 7,
        percent: 85,
        label: 'กำลังสำรองข้อมูลคลังยาอัตโนมัติ (Full Snapshot)...',
        detail: `ก่อนอัปเดต v${fromVersion} → v${toVersion}`
      });
    }
    if (!skipBackup && path.resolve(rootDir) === path.resolve(APP_ROOT)) {
      try {
        const backupService = require('./backupService');
        backupService.createFullSnapshot(`สำรองข้อมูลอัตโนมัติก่อนอัปเดตเวอร์ชัน v${fromVersion} -> v${toVersion}`, actor);
      } catch (bkErr) {
        appendUpdateLog(`WARNING: pre-update backup failed: ${bkErr.message}`, rootDir);
      }
    }

    // 6. รวบรวมเฉพาะไฟล์ที่ปลอดภัย (ข้ามไฟล์ตั้งค่า/ข้อมูลหน่วยบริการทุกตัวเด็ดขาด)
    const allStagedFiles = collectFilesRecursively(extractedRoot);
    const safeFiles = allStagedFiles.filter(({ relPath }) => {
      if (relPath.toLowerCase() === 'update-manifest.json') return false;
      return !isProtectedPath(relPath, { allowNodeModules });
    });

    if (safeFiles.length === 0) {
      throw new Error('ไม่พบไฟล์โปรแกรมที่สามารถอัปเดตได้ในแพ็กอัปเดต');
    }

    // 7. คัดลอกไฟล์ใหม่พร้อมเก็บไฟล์เดิมลง rollbackDir
    if (reportProgress) {
      setUpdateProgress({
        state: 'installing',
        step: 6,
        totalSteps: 7,
        percent: 88,
        label: 'กำลังคัดลอกไฟล์โปรแกรมเวอร์ชันใหม่...',
        detail: `คัดลอกแล้ว 0 / ${safeFiles.length} ไฟล์`
      });
    }
    fs.mkdirSync(rollbackDir, { recursive: true });
    for (let i = 0; i < safeFiles.length; i += 1) {
      const { fullPath, relPath } = safeFiles[i];
      const targetPath = path.join(rootDir, relPath);
      const rollbackPath = path.join(rollbackDir, relPath);

      if (fs.existsSync(targetPath)) {
        fs.mkdirSync(path.dirname(rollbackPath), { recursive: true });
        fs.copyFileSync(targetPath, rollbackPath);
        copiedTargets.push({ targetPath, rollbackPath });
      } else {
        newlyCreatedTargets.push(targetPath);
      }

      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.copyFileSync(fullPath, targetPath);

      if (reportProgress && ((i + 1) % 5 === 0 || i === safeFiles.length - 1)) {
        const done = i + 1;
        const pct = 88 + (done / safeFiles.length) * 8;
        setUpdateProgress({
          state: 'installing',
          step: 6,
          totalSteps: 7,
          percent: pct,
          label: 'กำลังคัดลอกไฟล์โปรแกรมเวอร์ชันใหม่...',
          detail: `คัดลอกแล้ว ${done} / ${safeFiles.length} ไฟล์`
        });
      }
    }

    // 8. เขียน build-info.json เพื่อให้รอบถัดไปรู้จักเลข Build/Commit ล่าสุดที่ติดตั้งแล้ว
    const targetBuildNumber = Number(manifest?.buildNumber) || 0;
    const targetGitSha = manifest?.gitSha ? String(manifest.gitSha).trim() : '';
    const buildInfoTarget = path.join(rootDir, 'build-info.json');
    if (manifest && (manifest.buildNumber || manifest.gitSha) && !fs.existsSync(buildInfoTarget)) {
      try {
        fs.writeFileSync(
          buildInfoTarget,
          JSON.stringify({
            version: toVersion,
            buildNumber: targetBuildNumber,
            gitSha: targetGitSha,
            builtAt: manifest.builtAt || new Date().toISOString()
          }, null, 2),
          'utf8'
        );
      } catch (e) {}
    }

    // 9. บันทึกสถานะอัปเดตสำเร็จลง localdb และ logs/updater.log
    writeUpdateNotice({
      fromVersion,
      toVersion,
      buildNumber: targetBuildNumber,
      gitSha: targetGitSha,
      updatedAt: new Date().toISOString(),
      mode,
      actor,
      releaseNotes: releaseNotes || '',
      filesUpdated: safeFiles.length
    }, rootDir);

    if (reportProgress) {
      setUpdateProgress({
        state: 'restarting',
        step: 7,
        totalSteps: 7,
        percent: 100,
        label: 'อัปเดตเสร็จสมบูรณ์ กำลังรีสตาร์ทเซิร์ฟเวอร์...',
        detail: `อัปเดตแล้ว ${safeFiles.length} ไฟล์ (v${fromVersion} → v${toVersion})`
      });
    }

    appendUpdateLog(`SUCCESS (${mode}): updated v${fromVersion} -> v${toVersion}${targetBuildNumber ? ` (Build #${targetBuildNumber})` : ''} (${safeFiles.length} files) by ${actor}`, rootDir);
    return {
      success: true,
      fromVersion,
      toVersion,
      buildNumber: targetBuildNumber,
      gitSha: targetGitSha,
      filesUpdated: safeFiles.length
    };
  } catch (err) {
    // Rollback อัตโนมัติเมื่อเกิดข้อผิดพลาดระหว่างเขียนไฟล์
    if (copiedTargets.length > 0 || newlyCreatedTargets.length > 0) {
      appendUpdateLog(`ROLLBACK: reverting ${copiedTargets.length} modified and ${newlyCreatedTargets.length} new files due to error: ${err.message}`, rootDir);
      for (const p of newlyCreatedTargets) {
        try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (e) {}
      }
      for (const { targetPath, rollbackPath } of copiedTargets) {
        try {
          if (fs.existsSync(rollbackPath)) {
            fs.mkdirSync(path.dirname(targetPath), { recursive: true });
            fs.copyFileSync(rollbackPath, targetPath);
          }
        } catch (e) {}
      }
    }
    throw err;
  } finally {
    try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch (e) {}
    try { fs.rmSync(rollbackDir, { recursive: true, force: true }); } catch (e) {}
  }
}

async function downloadAndApplyLatest({ actor = 'admin', mode = 'web', force = false } = {}) {
  if (updateInProgress) {
    return { success: false, message: 'ระบบกำลังดำเนินการอัปเดตอยู่ กรุณารอสักครู่' };
  }
  updateInProgress = true;
  const tempWorkDir = path.join(os.tmpdir(), `drugstore-dl-${Date.now()}`);

  try {
    setUpdateProgress({
      ...INITIAL_PROGRESS,
      state: 'checking',
      step: 1,
      totalSteps: 7,
      percent: 5,
      label: 'กำลังตรวจสอบแพ็กอัปเดตล่าสุดจาก GitHub...',
      detail: ''
    });

    const check = await checkForUpdates({ force: true, timeoutMs: 8000 });
    if (!check.success) {
      const msg = check.checkError || 'ไม่สามารถเชื่อมต่อ GitHub เพื่อตรวจสอบเวอร์ชันใหม่ได้';
      setUpdateProgress({
        state: 'error',
        label: 'ตรวจสอบอัปเดตไม่สำเร็จ',
        detail: msg,
        error: msg
      });
      return {
        success: false,
        offline: check.offline,
        message: msg
      };
    }
    if (!check.hasUpdate && !force) {
      setUpdateProgress({
        state: 'done',
        step: 7,
        totalSteps: 7,
        percent: 100,
        label: 'ระบบเป็นเวอร์ชันล่าสุดอยู่แล้ว',
        detail: `v${check.currentVersion}`
      });
      return {
        success: true,
        alreadyLatest: true,
        currentVersion: check.currentVersion,
        latestVersion: check.latestVersion,
        message: `ระบบเป็นเวอร์ชันล่าสุดอยู่แล้ว (v${check.currentVersion})`
      };
    }
    if (!check.release?.zipUrl) {
      const msg = 'ไม่พบไฟล์แพ็กอัปเดต (.zip) ใน Release นี้ กรุณาใช้ตัวติดตั้งเต็ม Setup_JHCIS_DrugStore.exe';
      setUpdateProgress({
        state: 'error',
        label: 'ไม่พบไฟล์แพ็กอัปเดต (.zip)',
        detail: msg,
        error: msg
      });
      return {
        success: false,
        requiresFullInstaller: Boolean(check.release?.exeUrl),
        exeUrl: check.release?.exeUrl || null,
        htmlUrl: check.release?.htmlUrl || null,
        message: msg
      };
    }

    const targetVersion = `${check.release.version || check.latestVersion}${check.latestBuildNumber ? ` (Build #${check.latestBuildNumber})` : ''}`;
    const expectedZipSize = Number(check.release.zipSize) || 0;
    const expectedTotalMb = expectedZipSize ? Number((expectedZipSize / 1048576).toFixed(2)) : 0;

    setUpdateProgress({
      state: 'downloading',
      step: 2,
      totalSteps: 7,
      percent: 10,
      targetVersion,
      downloadedMb: 0,
      totalMb: expectedTotalMb,
      label: 'กำลังดาวน์โหลดแพ็กอัปเดตจาก GitHub...',
      detail: check.release.zipName || 'update.zip',
      error: null
    });

    fs.mkdirSync(tempWorkDir, { recursive: true });
    const zipDest = path.join(tempWorkDir, check.release.zipName || 'update.zip');
    appendUpdateLog(`DOWNLOADING (${mode}): ${check.release.zipUrl}`);
    await downloadFile(check.release.zipUrl, zipDest, 60000, ({ receivedBytes, totalBytes }) => {
      const effectiveTotal = totalBytes || expectedZipSize;
      const dlMb = Number((receivedBytes / 1048576).toFixed(2));
      const totMb = effectiveTotal ? Number((effectiveTotal / 1048576).toFixed(2)) : 0;
      const pct = effectiveTotal > 0
        ? 10 + Math.min(1, receivedBytes / effectiveTotal) * 55
        : Math.min(60, 10 + dlMb * 4);
      setUpdateProgress({
        state: 'downloading',
        step: 2,
        totalSteps: 7,
        percent: pct,
        targetVersion,
        downloadedMb: dlMb,
        totalMb: totMb,
        label: 'กำลังดาวน์โหลดแพ็กอัปเดตจาก GitHub...',
        detail: totMb > 0 ? `${dlMb.toFixed(2)} / ${totMb.toFixed(2)} MB` : `${dlMb.toFixed(2)} MB`
      });
    });

    let expectedSha = '';
    if (check.release.shaUrl) {
      const shaDest = path.join(tempWorkDir, 'update.sha256');
      await downloadFile(check.release.shaUrl, shaDest, 15000);
      const shaText = fs.readFileSync(shaDest, 'utf8').trim();
      const match = shaText.match(/[a-fA-F0-9]{64}/);
      if (match) expectedSha = match[0].toLowerCase();
    }

    const applied = await applyUpdateFromZip({
      zipPath: zipDest,
      expectedSha256: expectedSha,
      rootDir: APP_ROOT,
      actor,
      mode,
      releaseNotes: check.release.body || '',
      reportProgress: true
    });

    if (applied.requiresFullInstaller) {
      setUpdateProgress({
        state: 'error',
        label: 'ต้องใช้ตัวติดตั้งเต็ม (.exe)',
        detail: applied.message,
        error: applied.message
      });
    }

    // รีเซ็ต cache เพื่อให้การเช็กครั้งถัดไปเห็นเวอร์ชันใหม่ทันที
    cachedCheck = null;
    cachedAt = 0;

    return {
      ...applied,
      exeUrl: check.release?.exeUrl || null,
      htmlUrl: check.release?.htmlUrl || null
    };
  } catch (err) {
    setUpdateProgress({
      state: 'error',
      label: 'อัปเดตไม่สำเร็จ',
      detail: err.message,
      error: err.message
    });
    throw err;
  } finally {
    updateInProgress = false;
    try { fs.rmSync(tempWorkDir, { recursive: true, force: true }); } catch (e) {}
  }
}

function scheduleServerRestart(port) {
  try {
    const cliPath = path.join(APP_ROOT, 'backend', 'src', 'updater-cli.js');
    const backendDir = path.join(APP_ROOT, 'backend');
    const child = spawn(
      process.execPath,
      [cliPath, '--restart-server', '--pid', String(process.pid), '--port', String(port || 5050)],
      {
        cwd: backendDir,
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      }
    );
    child.unref();
    appendUpdateLog(`RESTART SCHEDULED: oldPid=${process.pid}, port=${port || 5050}`);
  } catch (err) {
    appendUpdateLog(`ERROR: failed scheduling server restart: ${err.message}`);
  }
}

module.exports = {
  APP_ROOT,
  DEFAULT_REPO,
  REPO_RE,
  getCurrentVersion,
  getLocalBuildInfo,
  getDependenciesHash,
  compareSemver,
  parseReleaseMeta,
  isRemoteNewer,
  isProtectedPath,
  checkForUpdates,
  getUpdateProgress,
  applyUpdateFromZip,
  downloadAndApplyLatest,
  scheduleServerRestart,
  readUpdateNotice,
  appendUpdateLog
};
