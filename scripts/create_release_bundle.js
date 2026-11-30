/**
 * create_release_bundle.js
 * สร้างแพ็กอัปเดตเวอร์ชันขนาดเล็ก (~2 MB) สำหรับอัปโหลดขึ้น GitHub Releases
 * เพื่อให้ทุก รพ.สต. / หน่วยบริการอัปเดตอัตโนมัติโดยไม่ทับ config.json, localdb และ mappings.json
 *
 * Usage:
 *   node scripts/create_release_bundle.js [--include-dtam] [--include-deps] [--build-number <N>] [--output-name <zipName>]
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync, execFileSync } = require('child_process');
const { getDependenciesHash, isProtectedPath } = require('../backend/src/services/updaterService');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const STAGING_DIR = path.join(PROJECT_ROOT, 'build-package', 'update_staging');
const RELEASE_DIR = path.join(PROJECT_ROOT, 'build-package', 'release');

function getArgValue(flag, fallback = '') {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return fallback;
}

const includeDtam = process.argv.includes('--include-dtam');
const includeDeps = process.argv.includes('--include-deps');
const buildNumber = Number(getArgValue('--build-number', process.env.GITHUB_RUN_NUMBER || '0')) || 0;
const customOutputName = getArgValue('--output-name', '');

function copyDirSafe(src, dest, relBase) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (
      entry.name.startsWith('inspect_') ||
      entry.name.startsWith('test_') ||
      entry.name.startsWith('check_')
    ) {
      continue;
    }
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    const relPath = path.posix.join(relBase, entry.name);

    if (isProtectedPath(relPath, { allowNodeModules: includeDeps })) {
      continue;
    }

    if (entry.isDirectory()) {
      copyDirSafe(srcPath, destPath, relPath);
    } else if (entry.isFile()) {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function main() {
  const pkg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'));
  const version = String(pkg.version || '1.0.0').trim();
  const depsHash = getDependenciesHash(PROJECT_ROOT);

  let gitSha = 'local';
  try {
    gitSha = execSync('git rev-parse --short HEAD', { cwd: PROJECT_ROOT, encoding: 'utf8' }).trim();
  } catch (e) {}

  console.log('========================================================================');
  console.log(` 📦 Building GitHub Release Update Bundle v${version} (Build #${buildNumber}, ${gitSha})`);
  console.log(`    Include DTAM master: ${includeDtam} | Include node_modules: ${includeDeps}`);
  console.log('========================================================================');

  // 1. Fresh frontend production build
  console.log('\n[1/4] Building latest frontend dist...');
  execSync('npm run build', { cwd: path.join(PROJECT_ROOT, 'frontend'), stdio: 'inherit' });

  // 2. Clean staging & prepare release output
  console.log('[2/4] Staging safe application files (zero PCU data)...');
  if (fs.existsSync(STAGING_DIR)) {
    fs.rmSync(STAGING_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(STAGING_DIR, { recursive: true });
  fs.mkdirSync(RELEASE_DIR, { recursive: true });

  const rootFiles = [
    'package.json',
    'START_SILENT.vbs',
    'CREATE_SHORTCUTS.vbs',
    '1-START.bat',
    '2-STOP.bat',
    '3-CREATE-DESKTOP-SHORTCUT.bat',
    '4-FIX-FIREWALL-LAN.bat',
    'fix_firewall_lan.ps1',
    'drug-store.ico',
    'README.md'
  ];
  for (const rf of rootFiles) {
    const src = path.join(PROJECT_ROOT, rf);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(STAGING_DIR, rf));
    }
  }

  const exampleCfg = path.join(PROJECT_ROOT, 'backend', 'config.example.json');
  if (fs.existsSync(exampleCfg)) {
    fs.mkdirSync(path.join(STAGING_DIR, 'backend'), { recursive: true });
    fs.copyFileSync(exampleCfg, path.join(STAGING_DIR, 'backend', 'config.example.json'));
  }

  // Copy backend/src (protected paths like localdb, mappings.json are skipped by isProtectedPath)
  copyDirSafe(
    path.join(PROJECT_ROOT, 'backend', 'src'),
    path.join(STAGING_DIR, 'backend', 'src'),
    'backend/src'
  );

  // Copy frontend/dist
  copyDirSafe(
    path.join(PROJECT_ROOT, 'frontend', 'dist'),
    path.join(STAGING_DIR, 'frontend', 'dist'),
    'frontend/dist'
  );

  if (includeDtam && fs.existsSync(path.join(PROJECT_ROOT, 'backend', 'data', 'dtam'))) {
    copyDirSafe(
      path.join(PROJECT_ROOT, 'backend', 'data', 'dtam'),
      path.join(STAGING_DIR, 'backend', 'data', 'dtam'),
      'backend/data/dtam'
    );
  }

  if (includeDeps && fs.existsSync(path.join(PROJECT_ROOT, 'node_modules'))) {
    copyDirSafe(
      path.join(PROJECT_ROOT, 'node_modules'),
      path.join(STAGING_DIR, 'node_modules'),
      'node_modules'
    );
  }

  const builtAt = new Date().toISOString();
  const buildInfo = {
    version,
    buildNumber,
    gitSha,
    builtAt,
    dependenciesHash: depsHash
  };
  const manifest = {
    ...buildInfo,
    includesDtam: includeDtam,
    includesNodeModules: includeDeps
  };
  fs.writeFileSync(path.join(STAGING_DIR, 'update-manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  fs.writeFileSync(path.join(STAGING_DIR, 'build-info.json'), JSON.stringify(buildInfo, null, 2), 'utf8');

  // 3. Compress (Windows: .NET ZipFile | Linux/macOS CI: zip -qr)
  console.log('[3/4] Creating update zip archive...');
  const rawName = customOutputName ? path.basename(customOutputName) : `drugstore-update-v${version}.zip`;
  const zipName = rawName.toLowerCase().endsWith('.zip') ? rawName : `${rawName}.zip`;
  const shaName = zipName.replace(/\.zip$/i, '.sha256');
  const zipPath = path.join(RELEASE_DIR, zipName);
  const shaPath = path.join(RELEASE_DIR, shaName);

  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  if (fs.existsSync(shaPath)) fs.unlinkSync(shaPath);

  if (process.platform === 'win32') {
    const esc = s => String(s).replace(/'/g, "''");
    const psScript = `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${esc(STAGING_DIR)}', '${esc(zipPath)}', [System.IO.Compression.CompressionLevel]::Optimal, $false)`;
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', psScript],
      { windowsHide: true, stdio: 'inherit' }
    );
  } else {
    execFileSync('zip', ['-qr', zipPath, '.'], { cwd: STAGING_DIR, stdio: 'inherit' });
  }

  // 4. Write SHA-256 checksum, release-meta.json & cleanup
  console.log('[4/4] Computing SHA-256 & cleaning staging...');
  const zipBuf = fs.readFileSync(zipPath);
  const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');
  fs.writeFileSync(shaPath, `${sha256}  ${zipName}\n`, 'utf8');

  const releaseMeta = {
    ...buildInfo,
    zipName,
    shaName,
    sha256,
    sizeBytes: zipBuf.length
  };
  fs.writeFileSync(path.join(RELEASE_DIR, 'release-meta.json'), JSON.stringify(releaseMeta, null, 2), 'utf8');

  fs.rmSync(STAGING_DIR, { recursive: true, force: true });

  const sizeMb = (zipBuf.length / (1024 * 1024)).toFixed(2);
  console.log('\n========================================================================');
  console.log(` ✅ Update Bundle Ready: ${zipPath} (${sizeMb} MB)`);
  console.log(` 🔐 SHA-256 (${shaName}): ${sha256}`);
  console.log(' 📤 GitHub Release Upload URL:');
  console.log(`    https://github.com/fightmpt-oss/drug-store/releases/new?tag=v${version}`);
  console.log(' 📎 Attach these files to the Release:');
  console.log(`    1. ${zipName}`);
  console.log(`    2. ${shaName}`);
  console.log(`    3. Setup_JHCIS_DrugStore.exe (from npm run build:installer)`);
  console.log('========================================================================\n');
}

main();
