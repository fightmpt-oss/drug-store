// lint_strict.js — ตรวจสอบความถูกต้องเชิงลึกของโค้ดทั้ง Frontend & Backend:
//   1. ตรวจ no-undef / react/jsx-no-undef / syntax correctness ด้วย oxlint (พร้อม Browser & Node globals)
//   2. ตรวจการเรียก api.<method>() ใน frontend/src ให้ตรงกับที่ประกาศใน api.js
//   3. ตรวจ props ของ JSX component ใน App.jsx ให้ตรงกับ signature ของ component ปลายทาง
// รัน: node scripts/lint_strict.js

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OXLINT_BIN = path.join(ROOT, 'frontend', 'node_modules', '.bin', process.platform === 'win32' ? 'oxlint.cmd' : 'oxlint');

let totalErrors = 0;

function runOxlintConfig(label, targetDir, configObj) {
  const tmpFile = path.join(os.tmpdir(), `oxlint_${label}_${Date.now()}.json`);
  fs.writeFileSync(tmpFile, JSON.stringify(configObj, null, 2), 'utf8');
  try {
    console.log(`\n[STRICT LINT] Checking ${label}...`);
    execSync(`"${OXLINT_BIN}" -c "${tmpFile}" --quiet "${targetDir}"`, { stdio: 'inherit' });
    console.log(`✅ ${label}: 0 errors`);
  } catch (err) {
    totalErrors++;
    console.error(`❌ ${label}: lint failed (exit ${err.status || 1})`);
  } finally {
    try { fs.unlinkSync(tmpFile); } catch (e) {}
  }
}

runOxlintConfig('frontend', path.join(ROOT, 'frontend', 'src'), {
  env: { browser: true, es2022: true },
  plugins: ['react', 'import'],
  globals: { BarcodeDetector: 'readonly' },
  rules: {
    'no-undef': 'error',
    'react/jsx-no-undef': 'error',
    'no-const-assign': 'error',
    'no-dupe-keys': 'error',
    'no-unreachable': 'error',
    'no-func-assign': 'error',
    'no-import-assign': 'error',
    'valid-typeof': 'error',
    'no-obj-calls': 'error',
    'no-sparse-arrays': 'error',
    'use-isnan': 'error'
  }
});

runOxlintConfig('backend', path.join(ROOT, 'backend', 'src'), {
  env: { node: true, es2022: true },
  rules: {
    'no-undef': 'error',
    'no-const-assign': 'error',
    'no-dupe-keys': 'error',
    'no-unreachable': 'error',
    'no-func-assign': 'error',
    'no-import-assign': 'error',
    'valid-typeof': 'error',
    'no-obj-calls': 'error',
    'use-isnan': 'error'
  }
});

// Check api.<method>() calls across frontend/src
function walkFiles(dir, extRe) {
  let out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out = out.concat(walkFiles(p, extRe));
    else if (extRe.test(e.name)) out.push(p);
  }
  return out;
}

console.log('\n[API CONTRACT] Checking all api.<method>() calls...');
const apiSrc = fs.readFileSync(path.join(ROOT, 'frontend', 'src', 'services', 'api.js'), 'utf8');
const apiMethods = new Set();
for (const m of apiSrc.matchAll(/^\s+(?:async\s+)?([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(/gm)) {
  if (!['if', 'for', 'while', 'switch', 'catch', 'function'].includes(m[1])) apiMethods.add(m[1]);
}
let missingApiCount = 0;
for (const file of walkFiles(path.join(ROOT, 'frontend', 'src'), /\.(jsx?|tsx?)$/)) {
  if (file.endsWith(`${path.sep}api.js`)) continue;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, idx) => {
    for (const mm of line.matchAll(/\bapi\.([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(/g)) {
      if (!apiMethods.has(mm[1])) {
        missingApiCount++;
        totalErrors++;
        console.error(`❌ Missing api method: ${path.relative(ROOT, file)}:${idx + 1} -> api.${mm[1]}()`);
      }
    }
  });
}
if (missingApiCount === 0) console.log(`✅ All api.* calls match api.js (${apiMethods.size} methods)`);

// Check JSX props in App.jsx vs component signatures
console.log('\n[PROP CONTRACT] Checking JSX props in App.jsx...');
const compDir = path.join(ROOT, 'frontend', 'src', 'components');
const sigMap = {};
for (const f of fs.readdirSync(compDir).filter(x => x.endsWith('.jsx'))) {
  const src = fs.readFileSync(path.join(compDir, f), 'utf8');
  const m = src.match(/export\s+default\s+function\s+(\w+)\s*\(\s*\{([\s\S]*?)\}\s*\)/);
  if (m) {
    const props = m[2]
      .replace(/\/\/[^\n]*/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(',')
      .map(s => s.trim().split('=')[0].trim().split(':')[0].trim())
      .filter(Boolean);
    sigMap[m[1]] = new Set(props);
  }
}
const appSrc = fs.readFileSync(path.join(ROOT, 'frontend', 'src', 'App.jsx'), 'utf8');
let propMismatchCount = 0;
for (const [compName, accepted] of Object.entries(sigMap)) {
  const re = new RegExp(`<${compName}\\b([\\s\\S]*?)(?:\\/>|>)`, 'g');
  for (const m of appSrc.matchAll(re)) {
    for (const pm of m[1].matchAll(/\b([a-zA-Z_][a-zA-Z0-9_]*)\s*=/g)) {
      if (!['key', 'className', 'style'].includes(pm[1]) && !accepted.has(pm[1])) {
        propMismatchCount++;
        totalErrors++;
        console.error(`❌ Prop mismatch in App.jsx: <${compName} ${pm[1]}=... />`);
      }
    }
  }
}
if (propMismatchCount === 0) console.log('✅ All component props in App.jsx match target signatures');

if (totalErrors > 0) {
  console.error(`\n❌ Strict lint failed with ${totalErrors} error(s)`);
  process.exit(1);
}
console.log('\n✅ Strict lint audit passed (0 errors)');
