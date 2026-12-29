// test_system.js — สคริปต์ทดสอบระบบอัตโนมัติ (รัน: node scripts/test_system.js)
// ทดสอบบนพอร์ตแยก + โฟลเดอร์ข้อมูลแยก (data_test) เพื่อไม่แตะข้อมูลจริง
// เคสหลัก: auth, persistence ใบรับยา (รีสตาร์ทแล้วต้องไม่หาย), dedupe, ยอดยกมาตามงวด,
//          ปรับปรุงยอด, PDPA mask/reveal, สิทธิ์ admin/staff, ปีงบประมาณอัตโนมัติ

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const PORT = 5099;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = path.join(__dirname, '../backend/src/data/localdb_test_run');
const SERVER = path.join(__dirname, '../backend/src/server.js');
// ไฟล์ config แยกสำหรับทดสอบ — ห้ามให้การทดสอบเขียน config จริงของหน่วยงานเด็ดขาด
const CONFIG_TEST = path.join(DATA_DIR, 'config.json');
function prepareTestConfig() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const realCfg = JSON.parse(fs.readFileSync(path.join(__dirname, '../backend/config.json'), 'utf8'));
  fs.writeFileSync(CONFIG_TEST, JSON.stringify({ ...realCfg, mode: 'demo', admins: ['admin'], substockLockDaysEnabled: false }, null, 2), 'utf8');
}

const results = [];
let serverProc = null;
let TOKEN = null;
let STAFF_TOKEN = null;

function log(name, pass, detail = '') {
  results.push({ name, pass, detail });
  console.log(`${pass ? '✅ PASS' : '❌ FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function api(method, urlPath, body, token) {
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  let data = {};
  try { data = await res.json(); } catch (e) {}
  return { status: res.status, data };
}

function startServer() {
  return new Promise((resolve, reject) => {
    serverProc = spawn(process.execPath, [SERVER], {
      env: {
        ...process.env,
        PORT: String(PORT),
        JHCIS_MODE: 'demo',
        JHCIS_DATA_DIR: DATA_DIR,
        JHCIS_CONFIG_FILE: CONFIG_TEST,
        JHCIS_CATALOGUE_DIR: path.join(DATA_DIR, 'drugcatalogue')
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    serverProc.stdout.on('data', d => { out += d.toString(); });
    serverProc.stderr.on('data', d => { out += d.toString(); });
    const started = Date.now();
    const poll = async () => {
      while (Date.now() - started < 15000) {
        try {
          const r = await fetch(`${BASE}/api/health`);
          if (r.ok) return resolve();
        } catch (e) {}
        await new Promise(r2 => setTimeout(r2, 300));
      }
      console.error('SERVER OUTPUT:\n', out);
      reject(new Error('server did not start in 15s'));
    };
    poll();
  });
}

function stopServer() {
  return new Promise(resolve => {
    if (!serverProc) return resolve();
    serverProc.on('exit', resolve);
    serverProc.kill();
    setTimeout(resolve, 3000);
  });
}

async function run() {
  // เริ่มจากข้อมูลทดสอบสะอาด
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  prepareTestConfig();
  await startServer();

  const today = new Date().toISOString().slice(0, 10);

  // ---------- 1. Health ----------
  const health = await api('GET', '/api/health');
  log('health endpoint ตอบ ok', health.status === 200 && health.data.status === 'ok');
  log('health รายงานโหมด demo', health.data.mode === 'demo', `mode=${health.data.mode}`);

  // ---------- 2. ปีงบประมาณคำนวณจากวันจริง ----------
  const now = new Date();
  const y = now.getFullYear();
  const expectedFY = (now.getMonth() + 1) >= 10 ? `${y}-10-01` : `${y - 1}-10-01`;
  const { currentFiscalYear } = require('../backend/src/services/stockCardService');
  log('ปีงบประมาณคำนวณอัตโนมัติ', currentFiscalYear().startDate === expectedFY, `expect ${expectedFY}, got ${currentFiscalYear().startDate}`);

  // ---------- 3. Auth ----------
  const noAuth = await api('GET', '/api/stock/overview');
  log('API ไม่แนบ token → 401', noAuth.status === 401, `status=${noAuth.status}`);

  const badLogin = await api('POST', '/api/auth/login', { username: 'admin', password: 'wrong' });
  log('login รหัสผ่านผิด → 401', badLogin.status === 401);

  const adminLogin = await api('POST', '/api/auth/login', { username: 'admin', password: 'admin' });
  TOKEN = adminLogin.data.token;
  log('login admin (demo) ได้ token', adminLogin.status === 200 && !!TOKEN);
  log('admin มี role = admin', adminLogin.data.user?.systemRole === 'admin');

  const staffLogin = await api('POST', '/api/auth/login', { username: 'pharmacy', password: '123456' });
  STAFF_TOKEN = staffLogin.data.token;
  log('login staff (pharmacy) ได้ token', staffLogin.status === 200 && !!STAFF_TOKEN, `role=${staffLogin.data.user?.systemRole}`);

  const me = await api('GET', '/api/auth/me', null, TOKEN);
  log('/auth/me ตรวจ session ได้', me.status === 200 && me.data.user?.username === 'admin');

  // ---------- 3c. 2FA MFA: Google Authenticator & Dropdown Users ----------
  const usersListRes = await api('GET', '/api/auth/users');
  log('2FA: ดึงรายชื่อผู้ใช้สำหรับ Dropdown → 200', usersListRes.status === 200 && Array.isArray(usersListRes.data.users));

  const step1Res = await api('POST', '/api/auth/login-step1', { username: 'admin', password: 'admin' });
  log('2FA: ขั้นตอนที่ 1 (ตรวจรหัสผ่าน + ออก QR Code) → 200', step1Res.status === 200 && step1Res.data.mfaRequired === true && !!step1Res.data.qrCode);

  const otplib = require('otplib');
  const validOtp = otplib.generateSync({ secret: step1Res.data.secret });
  const verifyOtpRes = await api('POST', '/api/auth/verify-otp', { tempToken: step1Res.data.tempToken, otp: validOtp });
  log('2FA: ขั้นตอนที่ 2 (ยืนยัน OTP 6 หลัก Google Authenticator) → token', verifyOtpRes.status === 200 && !!verifyOtpRes.data.token);

  // ทดสอบล็อกอินครั้งที่ 2 (ลงทะเบียนแล้ว) + รหัสกู้คืนฉุกเฉิน
  const step1Enrolled = await api('POST', '/api/auth/login-step1', { username: 'admin', password: 'admin' });
  log('2FA: ตรวจจับสถานะว่าลงทะเบียนแล้ว (isFirstTime=false)', step1Enrolled.data.isFirstTime === false);

  const recoveryCodeToTest = step1Res.data.recoveryCodes[0];
  const recRes = await api('POST', '/api/auth/verify-recovery', { tempToken: step1Enrolled.data.tempToken, recoveryCode: recoveryCodeToTest });
  log('2FA: กู้คืนบัญชีด้วย Recovery Code สำเร็จ', recRes.status === 200 && recRes.data.recoveryUsed === true);

  // รหัสกู้คืนเดิมต้องใช้ซ้ำไม่ได้ (Burn code)
  const step1Enrolled2 = await api('POST', '/api/auth/login-step1', { username: 'admin', password: 'admin' });
  const recRes2 = await api('POST', '/api/auth/verify-recovery', { tempToken: step1Enrolled2.data.tempToken, recoveryCode: recoveryCodeToTest });
  log('2FA: ป้องกันการใช้ Recovery Code ซ้ำ → 400', recRes2.status === 400);


  // ---------- 4. Overview ----------
  const overview = await api('GET', '/api/stock/overview', null, TOKEN);
  log('stock overview ทำงาน (demo)', overview.status === 200 && overview.data.success, `items=${overview.data.data?.items?.length}`);

  // ---------- 5. บันทึกใบรับยา + dedupe ----------
  const import1 = await api('POST', '/api/excel/import', {
    receiveno: 'TEST-REC-001',
    receivedate: today,
    supplier: 'โรงพยาบาลทดสอบ',
    items: [
      { drugcode: '0001', drugname: 'Paracetamol 500 mg tablet', lotno: 'L2601', dateexpire: '2028-06-30', amount: 1000, costprice: 0.35 },
      { drugcode: '0001', drugname: 'Paracetamol 500 mg tablet', lotno: 'L2602', dateexpire: '2027-12-31', amount: 500, costprice: 0.35 },
      { drugcode: '0002', drugname: 'Amoxicillin 500 mg capsule', lotno: 'L2603', dateexpire: '', amount: 200, costprice: 1.2 }
    ]
  }, TOKEN);
  log('บันทึกใบรับยา 3 รายการ', import1.status === 200 && import1.data.success, `receiveno=${import1.data.receiveno}`);
  log('ไม่สมมุติวันหมดอายุ — แจ้ง missingExpiryItems', import1.data.missingExpiryItems === 1);

  const dup = await api('POST', '/api/excel/import', {
    receiveno: 'TEST-REC-001',
    receivedate: today,
    items: [{ drugcode: '0001', amount: 999, lotno: 'X', dateexpire: '2030-01-01' }]
  }, TOKEN);
  log('import ซ้ำ (receiveno เดิม) → 409 บล็อก', dup.status === 409, `status=${dup.status}`);

  // ---------- 6. ตรวจนับสต็อก (BF) ----------
  const saveCount = await api('POST', '/api/stock/initial-count', {
    drugcode: '0001',
    drugname: 'Paracetamol 500 mg tablet',
    lots: [
      { lotno: 'L9001', dateexpire: '2027-06-30', amount: 400, costprice: 0.35 },
      { lotno: 'L9002', dateexpire: '2028-01-31', amount: 600, costprice: 0.35 }
    ],
    countDate: today,
    countedBy: 'tester'
  }, STAFF_TOKEN);
  log('บันทึกยอดนับ 2 lot (staff)', saveCount.status === 200 && saveCount.data.data?.totalAmount === 1000, `total=${saveCount.data.data?.totalAmount}`);

  // ---------- 7. Stock Card: BF + รับเข้า + FEFO ----------
  const card = await api('GET', `/api/stock/card/0001?startDate=${today}&endDate=${today}`, null, TOKEN);
  const cardData = card.data.data;
  const bfRow = cardData?.transactions?.find(t => t.type === 'BROUGHT_FORWARD');
  const recRows = cardData?.transactions?.filter(t => t.type === 'RECEIVE') || [];
  log('Stock Card มีแถวยอดยกมา (นับจริง 2 lot)', bfRow && cardData.transactions.filter(t => t.type === 'BROUGHT_FORWARD').length === 2);
  log('Stock Card มีรายการรับเข้าจากใบรับของระบบ', recRows.length >= 2, `receive rows=${recRows.length}`);
  const lots = cardData?.lotsSummary || [];

  // ---------- 7b. FEFO กับการจ่ายจริงในช่วง (demo: ยา 0002 จ่ายรวม 1100 หน่วย มิ.ย.-ก.ย. 2026) ----------
  // นับ 0002 ณ 2026-05-01: lot LC (หมดอายุ 2027-06-30) 1400, lot LD (หมดอายุ 2028-06-30) 1600
  const saveFefo = await api('POST', '/api/stock/initial-count', {
    drugcode: '0002', drugname: 'Amoxicillin 500 mg capsule',
    lots: [
      { lotno: 'LC-FEFO', dateexpire: '2027-06-30', amount: 1400, costprice: 1.2 },
      { lotno: 'LD-KEEP', dateexpire: '2028-06-30', amount: 1600, costprice: 1.2 }
    ],
    countDate: '2026-05-01', countedBy: 'tester'
  }, STAFF_TOKEN);
  if (!saveFefo.data.success) console.log('DEBUG saveFefo:', saveFefo.status, JSON.stringify(saveFefo.data));
  const cardFefo = await api('GET', '/api/stock/card/0002?startDate=2026-05-01&endDate=2026-12-31&mode=total_pcu', null, TOKEN);
  const fefoLots = cardFefo.data.data?.lotsSummary || [];
  const lc = fefoLots.find(l => l.lotno === 'LC-FEFO');
  const ld = fefoLots.find(l => l.lotno === 'LD-KEEP');
  log('FEFO: lot หมดอายุก่อน (LC) ถูกตัดก่อน (1400 − 1100 = 300)', lc && lc.remaining === 300, `LC remain=${lc?.remaining}`);
  log('FEFO: lot หมดอายุหลัง (LD) ยังไม่ถูกตัด (1600)', ld && ld.remaining === 1600, `LD remain=${ld?.remaining}`);
  log('FEFO: ยอดคงเหลือรวมถูกต้อง (3000 + 200 รับเข้า − 1100 = 2100)', cardFefo.data.data?.currentBalance === 2100, `balance=${cardFefo.data.data?.currentBalance}`);
  log('lot ไม่ระบุวันหมดอายุถูก mark (L2603 ของยา 0002)', (cardFefo.data.data?.lotsSummary || []).some(l => l.lotno === 'L2603' && l.dateexpire === 'ไม่ระบุ'));

  // ---------- 8. ปรับปรุงยอด (ตัดจำหน่าย) ----------
  const adj = await api('POST', '/api/stock/adjustments', {
    drugcode: '0001',
    category: 'DESTROY_EXPIRED',
    quantity: 50,
    lotno: 'L9001',
    reason: 'ทดสอบตัดยาหมดอายุ'
  }, STAFF_TOKEN);
  log('บันทึกตัดจำหน่ายยาหมดอายุ 50 หน่วย', adj.status === 200 && adj.data.success);

  const card2 = await api('GET', `/api/stock/card/0001?startDate=${today}&endDate=${today}`, null, TOKEN);
  const adjRows = card2.data.data?.transactions?.filter(t => t.type === 'ADJUSTMENT') || [];
  log('Stock Card แสดงรายการปรับปรุง', adjRows.length === 1 && adjRows[0].out === 50);
  const lot9001 = (card2.data.data?.lotsSummary || []).find(l => l.lotno === 'L9001');
  log('ปรับปรุงระบุ lot ตัดถูก lot (L9001)', lot9001 && lot9001.remaining === 350, `remain=${lot9001?.remaining}`);

  // ---------- 9. PDPA ----------
  const disp = await api('GET', `/api/stock/dispensing/0001?startDate=2026-06-01&endDate=2026-12-31`, null, TOKEN);
  const item0 = disp.data.data?.items?.[0];
  log('ประวัติจ่ายยา (demo) พร้อมข้อมูล', disp.status === 200 && (disp.data.data?.items?.length || 0) > 0);
  log('PDPA: ชื่อถูก mask ฝั่ง server', item0 && item0.patientName.includes('*'), `name=${item0?.patientName}`);
  log('PDPA: PID ถูก mask (••••)', item0 && String(item0.pid).includes('••••'), `pid=${item0?.pid}`);

  const reveal = await api('GET', `/api/stock/dispensing/0001?startDate=2026-06-01&endDate=2026-12-31&reveal=1&reason=ทดสอบระบบ`, null, TOKEN);
  log('PDPA: reveal=1 + reason → ชื่อเต็ม', reveal.status === 200 && !(reveal.data.data?.items?.[0]?.patientName || '').includes('*'));

  const revealNoReason = await api('GET', `/api/stock/dispensing/0001?startDate=2026-06-01&endDate=2026-12-31&reveal=1`, null, TOKEN);
  log('PDPA: reveal ไม่ระบุ reason → 400', revealNoReason.status === 400);

  // ---------- 10. ความถูกต้องงวด (period-aware BF) ----------
  const pastCard = await api('GET', '/api/stock/card/0001?startDate=2026-06-01&endDate=2026-06-30', null, TOKEN);
  const pastWarnings = pastCard.data.data?.warnings || [];
  log('Stock Card งวดก่อนวันนับ มี warning คำนวณย้อนกลับ',
    pastWarnings.some(w => w.code === 'BALANCE_DERIVED_FROM_FUTURE_COUNT' || w.code === 'OPENING_BALANCE_DERIVED'),
    `warnings=${pastWarnings.map(w => w.code).join(',')}`);

  // ---------- 11. รายงานความคลาดเคลื่อน ----------
  // 0001: นับ 1000 + รับเข้า 1500 (ใบรับของระบบ) − ตัดจำหน่าย 50 = 2450
  const variance = await api('GET', '/api/stock/variance', null, TOKEN);
  const vItem = (variance.data.data?.items || []).find(i => i.drugcode === '0001');
  log('รายงาน variance ตรงกับเครื่องยนต์ Stock Card',
    variance.status === 200 && vItem && vItem.counted === 1000 && vItem.computedBalance === 2450,
    `counted=${vItem?.counted}, computed=${vItem?.computedBalance} (1000 + 1500 − 50 = 2450)`);

  // ---------- 12. สิทธิ์ (role) ----------
  const staffReset = await api('POST', '/api/stock/initial-count/reset-all', {}, STAFF_TOKEN);
  log('staff เรียก reset-all → 403', staffReset.status === 403);

  const adminReset = await api('POST', '/api/stock/initial-count/reset-all', {}, TOKEN);
  log('admin เรียก reset-all → 200', adminReset.status === 200);

  // กู้คืนข้อมูลทดสอบที่โดนรีเซ็ต (บันทึกใหม่เพื่อทดสอบ persistence)
  const resave = await api('POST', '/api/stock/initial-count', {
    drugcode: '0001', drugname: 'Paracetamol 500 mg tablet',
    lots: [{ lotno: 'L9001', dateexpire: '2027-06-30', amount: 400, costprice: 0.35 }],
    countDate: today, countedBy: 'tester'
  }, STAFF_TOKEN);
  if (!resave.data.success) console.log('DEBUG resave:', resave.status, JSON.stringify(resave.data));

  const staffSettings = await api('POST', '/api/settings/save', { host: '10.9.9.9' }, STAFF_TOKEN);
  log('staff แก้ DB connection → 403', staffSettings.status === 403);

  const staffUnitInfo = await api('POST', '/api/settings/save', { motherHospital: 'รพ.แม่ข่าย (staff)', pcuname: 'ทดสอบ' }, STAFF_TOKEN);
  log('staff บันทึกข้อมูลหน่วยบริการ → 200', staffUnitInfo.status === 200, `status=${staffUnitInfo.status}`);

  // ---------- 12b. Drug Safety: ระบบเตือนภัย Triple Whammy (AKI) ----------
  const safetyLive = await api('GET', '/api/safety/live', null, TOKEN);
  log('เฝ้าระวังยา: GET /api/safety/live ตอบ 200 พร้อมผลตรวจจับ',
    safetyLive.status === 200 && safetyLive.data.success === true && Array.isArray(safetyLive.data.data?.alerts),
    `tripleCount=${safetyLive.data.data?.tripleCount}, doubleCount=${safetyLive.data.data?.doubleCount}`);

  // ตรวจสอบการบังคับใช้ PDPA masking
  const liveSample = safetyLive.data.data?.alerts?.[0];
  log('เฝ้าระวังยา: ข้อมูลคนไข้ผ่านการ Mask ตาม PDPA',
    !liveSample || (liveSample.cidMasked && liveSample.cidMasked.includes('X') && !liveSample.idcard),
    `cidMasked=${liveSample?.cidMasked}, pidMasked=${liveSample?.pidMasked}`);

  const safetyHistory = await api('GET', `/api/safety/history?startDate=2026-01-01&endDate=${today}`, null, TOKEN);
  log('เฝ้าระวังยา: GET /api/safety/history ตอบ 200',
    safetyHistory.status === 200 && safetyHistory.data.success === true && safetyHistory.data.data?.totalVisitsScanned >= 0,
    `totalAlerts=${safetyHistory.data.data?.totalAlerts}`);

  const safetyDrugs = await api('GET', '/api/safety/drugs', null, TOKEN);
  log('เฝ้าระวังยา: GET /api/safety/drugs ทะเบียนยาเสี่ยง ตอบ 200',
    safetyDrugs.status === 200 && safetyDrugs.data.success === true && Array.isArray(safetyDrugs.data.data),
    `totalClassified=${safetyDrugs.data.data?.length}`);

  const safetySettingsStaff = await api('POST', '/api/safety/settings', { overrides: { 'TEST': { category: 'nsaid' } } }, STAFF_TOKEN);
  log('เฝ้าระวังยา: staff ปรับแต่ง override ทะเบียนยา → 403 (admin only)', safetySettingsStaff.status === 403);

  const safetySettingsAdmin = await api('POST', '/api/safety/settings', { overrides: { '9999': { category: 'nsaid', note: 'test' } } }, TOKEN);
  log('เฝ้าระวังยา: admin ปรับแต่ง override ทะเบียนยา → 200', safetySettingsAdmin.status === 200 && safetySettingsAdmin.data.success === true);

  const safetyConflicts = await api('GET', '/api/safety/conflicts', null, TOKEN);
  log('เฝ้าระวังยา: GET /api/safety/conflicts รายการคู่ยาที่ไม่ควรจ่ายร่วมกัน (JHCIS + เกณฑ์มาตรฐาน) → 200',
    safetyConflicts.status === 200 && safetyConflicts.data.success === true && Array.isArray(safetyConflicts.data.data?.jhcisPairs),
    `totalPairs=${safetyConflicts.data.data?.totalPairs}, clinicalRules=${safetyConflicts.data.data?.clinicalRules?.length}`);

  const addConflictStaff = await api('POST', '/api/safety/conflicts', { drugcode_a: '0001', drugcode_b: '0023' }, STAFF_TOKEN);
  log('เฝ้าระวังยา: staff เพิ่มคู่ยาห้ามจ่ายร่วม → 403 (admin only)', addConflictStaff.status === 403);

  const addConflictAdmin = await api('POST', '/api/safety/conflicts', { drugcode_a: '0001', drugcode_b: '0023', reason: 'ทดสอบ' }, TOKEN);
  log('เฝ้าระวังยา: admin เพิ่มคู่ยาห้ามจ่ายร่วม → 200', addConflictAdmin.status === 200 && addConflictAdmin.data.success === true);

  const delConflictAdmin = await api('DELETE', '/api/safety/conflicts', { drugcode_a: '0001', drugcode_b: '0023' }, TOKEN);
  log('เฝ้าระวังยา: admin ลบคู่ยาห้ามจ่ายร่วม → 200', delConflictAdmin.status === 200 && delConflictAdmin.data.success === true);

  // ---------- 12.5 DTAM HERBAL REGISTRY & AUDIT ----------
  const dtamStatus = await api('GET', '/api/catalogue/dtam/status', null, TOKEN);
  log('DTAM: GET /api/catalogue/dtam/status ตอบ 200 พร้อมข้อมูลทะเบียน',
    dtamStatus.status === 200 && dtamStatus.data.success === true && dtamStatus.data.data?.hasLocalRegistry === true,
    `version=${dtamStatus.data.data?.currentVersion}, totalActive=${dtamStatus.data.data?.stats?.totalActive}`);

  const dtamAudit = await api('GET', '/api/catalogue/dtam/audit', null, TOKEN);
  const dtamItems = dtamAudit.data.data?.items || [];
  const makham = dtamItems.find(x => x.currentCode24 === '420000011779404094782758');
  const turmeric = dtamItems.find(x => x.drugcode === '410000000109150020182748');
  log('DTAM: GET /api/catalogue/dtam/audit ตรวจสอบยาสมุนไพรใน JHCIS → 200',
    dtamAudit.status === 200 && dtamAudit.data.success === true && Array.isArray(dtamItems),
    `totalHerbs=${dtamAudit.data.data?.summary?.total}, matched=${dtamAudit.data.data?.summary?.matched}, packMismatch=${dtamAudit.data.data?.summary?.packMismatch}`);

  log('DTAM PACK SIZE: จับผิดมะขามป้อม 120ml (TTMTID 9383925 = 60 ml) → pack_mismatch และพบรุ่น 120 ml ที่ถูกยกเลิก (9434684)',
    Boolean(makham) &&
    makham.status === 'pack_mismatch' &&
    String(makham.dtamRef?.packSize || '').includes('60') &&
    makham.packCheck?.jhcisPack?.value === 120 &&
    makham.packCheck?.dtamPack?.value === 60 &&
    makham.packCheck?.revokedMatchingPack?.tmtid === '9434684' &&
    String(makham.packCheck?.revokedMatchingPack?.packSize || '').includes('120'),
    `status=${makham?.status}, dtamPack=${makham?.dtamRef?.packSize}, revokedTmt=${makham?.packCheck?.revokedMatchingPack?.tmtid}`);

  log('DTAM MULTI-TTMTID: ขมิ้นชัน (410000000109150020182742, TTMTID 9096659) ไม่โดนเตือน false tmt_mismatch → matched',
    Boolean(turmeric) && turmeric.status === 'matched',
    `status=${turmeric?.status}, tmt=${turmeric?.currentTmt}`);

  const dtamSearch = await api('GET', '/api/catalogue/dtam/search?q=' + encodeURIComponent('มะขามป้อม 120'), null, TOKEN);
  log('DTAM: GET /api/catalogue/dtam/search ค้นหาหลายคำ (มะขามป้อม 120) พร้อม packSize → 200',
    dtamSearch.status === 200 && dtamSearch.data.success === true && dtamSearch.data.items?.length > 0 && dtamSearch.data.items.some(x => String(x.packSize || '').includes('120')),
    `found=${dtamSearch.data.items?.length}, samplePack=${dtamSearch.data.items?.[0]?.packSize}`);

  const dtamSqlStaff = await api('POST', '/api/catalogue/dtam/generate-sql', { items: [] }, STAFF_TOKEN);
  log('DTAM: staff เรียก generate-sql → 403 (admin only)', dtamSqlStaff.status === 403);

  const dtamSql = await api('POST', '/api/catalogue/dtam/generate-sql', {
    items: [
      { drugcode: '410000000047000002011376', drugname: 'ฟ้าทะลายโจร', currentCode24: '410000000047000002011376', suggestedCode24: '410000000479150020182750', currentTmt: '', suggestedTmt: '9094251' }
    ]
  }, TOKEN);
  log('DTAM: admin สร้างสคริปต์ SQL ปรับปรุงรหัสสมุนไพร → 200',
    dtamSql.status === 200 && dtamSql.data.success === true && dtamSql.data.data?.sql?.includes('UPDATE cdrug'),
    `totalUpdates=${dtamSql.data.data?.totalUpdates}, backup=${dtamSql.data.data?.backupTable}`);

  const dtamApplyStaff = await api('POST', '/api/catalogue/dtam/apply-updates', { updates: [] }, STAFF_TOKEN);
  log('DTAM: staff เรียก apply-updates → 403 (admin only)', dtamApplyStaff.status === 403);

  const dtamApply = await api('POST', '/api/catalogue/dtam/apply-updates', {
    updates: [
      { drugcode: '410000000047000002011376', code24: '410000000479150020182750', tmt: '9094251' }
    ]
  }, TOKEN);
  log('DTAM: ปิดการเขียนตรง cdrug (apply-updates) → 403 Read-Only Policy',
    dtamApply.status === 403 && dtamApply.data?.code === 'READ_ONLY_POLICY',
    `status=${dtamApply.status}, code=${dtamApply.data?.code}`);

  // ---------- 12.6 Security Regression Guards (A3 Substock DELETE + Backup Download) ----------
  const substockDelUnauth = await api('DELETE', '/api/stock/substock/transfer/nonexistent');
  log('SECURITY: DELETE /api/stock/substock/transfer/* ไม่แนบ token → 401',
    substockDelUnauth.status === 401 && substockDelUnauth.data?.code === 'UNAUTHENTICATED',
    `status=${substockDelUnauth.status}, code=${substockDelUnauth.data?.code}`);

  const staffBackupDl = await api('GET', '/api/settings/backups/download/config_latest.json', null, STAFF_TOKEN);
  log('SECURITY: staff ดาวน์โหลดไฟล์ backup → 403 (admin only)',
    staffBackupDl.status === 403 && staffBackupDl.data?.code === 'FORBIDDEN',
    `status=${staffBackupDl.status}, code=${staffBackupDl.data?.code}`);

  const savedFilesRes = await api('GET', '/api/excel/files', null, TOKEN);
  const hasTxtFile = (savedFilesRes.data?.files || []).some(f => String(f.filename || '').toLowerCase().endsWith('.txt'));
  log('EXCEL FILES: กรอง README.txt และไฟล์ .txt ออกจากรายการเอกสาร',
    savedFilesRes.status === 200 && savedFilesRes.data?.success === true && !hasTxtFile,
    `files=${(savedFilesRes.data?.files || []).length}`);

  const delFileStaff = await api('DELETE', '/api/excel/files/excel/README.txt', null, STAFF_TOKEN);
  log('SECURITY: staff ลบไฟล์เอกสารต้นฉบับ → 403 (admin only)', delFileStaff.status === 403, `status=${delFileStaff.status}`);

  const delFileTxtAdmin = await api('DELETE', '/api/excel/files/excel/README.txt', null, TOKEN);
  log('EXCEL FILES: admin ลบ README.txt → 400 บล็อกนามสกุลที่ไม่อนุญาต', delFileTxtAdmin.status === 400, `status=${delFileTxtAdmin.status}`);

  // ---------- 12.7 Dual-Unit Bulk Jar Receipt Import -> Auto Drug Settings & Stock Card ----------
  const dualImport = await api('POST', '/api/excel/import', {
    receiveno: 'TEST-DUAL-001',
    receivedate: today,
    supplier: 'รพ.แม่ข่าย',
    items: [
      {
        drugcode: '0011',
        matchedDrugCode: '0011',
        hospitalDrugName: 'Clotrimazole 1% cream 500g',
        drugname: 'Clotrimazole 1% cream 500g',
        lotno: 'LOT-DUAL-500G',
        dateexpire: '2029-06-30',
        amount: 2,
        unitType: 'dispense',
        countByPack: true,
        costprice: 120,
        repackInfo: {
          isDualUnit: true,
          repackRatio: 50,
          mainStoreUnit: 'กระปุก',
          substockUnit: 'ตลับ',
          description: 'ยาครีมกระปุก 500 g แบ่งใส่ตลับ 10 g (1 กระปุก = 50 ตลับ)'
        }
      }
    ]
  }, TOKEN);
  log('DUAL-UNIT: นำเข้าใบรับยาบันทึก drug_settings (50 ตลับ/กระปุก) อัตโนมัติ',
    dualImport.status === 200 && dualImport.data?.success === true && dualImport.data?.dualUnitsConfigured === 1,
    `dualUnitsConfigured=${dualImport.data?.dualUnitsConfigured}`);

  const dualSetting = await api('GET', '/api/stock/drug-settings/0011', null, TOKEN);
  log('DUAL-UNIT: drug_settings[0011] มี conversionFactor=50, mainStoreUnit=กระปุก, counterUnit=ตลับ',
    dualSetting.status === 200 && dualSetting.data?.data?.conversionFactor === 50 && dualSetting.data?.data?.mainStoreUnit === 'กระปุก' && dualSetting.data?.data?.counterUnit === 'ตลับ',
    `factor=${dualSetting.data?.data?.conversionFactor}`);

  const dualCard = await api('GET', `/api/stock/card/0011?startDate=${today}&endDate=${today}&mode=total_pcu`, null, TOKEN);
  const dualMain = dualCard.data?.data?.hybridSummary?.mainStoreBalance;
  const dualTotal = dualCard.data?.data?.hybridSummary?.totalPcuBalance;
  log('DUAL-UNIT: Stock Card คิดยอดคลังยาใน 2 กระปุก และรวมหน้าเคาน์เตอร์ 100 ตลับ',
    dualCard.status === 200 && dualMain === 2 && dualTotal === 100,
    `main=${dualMain} กระปุก, total=${dualTotal} ตลับ`);

  // ---------- 12.8 2-Tier Counter Separation + Count Records by Date + Substock Lot Tracing ----------
  const countSumRes = await api('GET', '/api/stock/initial-count', null, TOKEN);
  const recToday = (countSumRes.data?.data?.countRecordsByDate || []).find(r => r.countDate === today);
  log('COUNT RECORDS: ส่งคืน countRecordsByDate แยกตามวันที่พร้อมรายการ/Lot/Exp',
    countSumRes.status === 200 && Boolean(recToday) && recToday.items?.some(i => i.drugcode === '0001' && i.totalAmount === 400),
    `dates=${(countSumRes.data?.data?.countRecordsByDate || []).length}, todayItems=${recToday?.itemCount}`);

  // ตั้งยอดยกมา 0002 ณ 2026-06-01 = 1000 และเช็คก่อนเบิกคลังใน (ยอดจ่าย JHCIS 1100 ต้องไม่หักคลังใน 1000!)
  await api('POST', '/api/stock/initial-count', {
    drugcode: '0002', drugname: 'Amoxicillin 500 mg capsule',
    lots: [{ lotno: 'LC-FEFO', dateexpire: '2027-06-30', amount: 1000, costprice: 1.2 }],
    countDate: '2026-06-01', countedBy: 'tester'
  }, STAFF_TOKEN);

  const ovBefore = await api('GET', '/api/stock/overview?search=0002&startDate=2026-06-01&endDate=2026-09-30&drugTypeFilter=all', null, TOKEN);
  const item0002Pre = (ovBefore.data?.data?.items || []).find(i => i.drugcode === '0002');
  log('2-TIER STOCK: ก่อนเบิกคลังใน ยอดจ่าย JHCIS (1100) ไม่หักคลังยาใน (คงเหลือ 1000, เคาน์เตอร์ 0)',
    Boolean(item0002Pre) && item0002Pre.mainStoreBalance === 1000 && item0002Pre.counterBalance === 0 && item0002Pre.dispensedBeforeTransfer === 1100,
    `main=${item0002Pre?.mainStoreBalance}, counter=${item0002Pre?.counterBalance}, beforeTx=${item0002Pre?.dispensedBeforeTransfer}`);

  const dispPre = await api('GET', '/api/stock/dispensing/0002?startDate=2026-06-01&endDate=2026-09-30', null, TOKEN);
  log('LOT TRACE: ก่อนเบิกคลังใน ระบุทุก Visit เป็นยาเก่าหน้าเคาน์เตอร์ (PRE_TRANSFER_COUNTER)',
    dispPre.status === 200 && dispPre.data?.data?.substockSummary?.hasTransfers === false && (dispPre.data?.data?.items || []).every(i => i.lotSource === 'PRE_TRANSFER_COUNTER'),
    `visits=${dispPre.data?.data?.items?.length}`);

  // เบิกคลังใน Lot LC-FEFO จำนวน 500 วันที่ 2026-07-01
  const subTx = await api('POST', '/api/stock/substock/transfer', {
    drugcode: '0002', drugname: 'Amoxicillin 500 mg capsule',
    lotno: 'LC-FEFO', dateexpire: '2027-06-30', amount: 500, date: '2026-07-01', note: 'ทดสอบเบิก Lot'
  }, STAFF_TOKEN);
  log('SUBSTOCK: บันทึกเบิกยาคลังใน 500 หน่วย (2026-07-01)', subTx.status === 200 && subTx.data?.success === true);

  const dispPost = await api('GET', '/api/stock/dispensing/0002?startDate=2026-06-01&endDate=2026-09-30', null, TOKEN);
  const postItems = dispPost.data?.data?.items || [];
  const junVisit = postItems.find(i => i.dispensedate === '2026-06-15');
  const julVisit = postItems.find(i => i.dispensedate === '2026-07-10');
  const augVisit = postItems.find(i => i.dispensedate === '2026-08-12');
  log('LOT TRACE: Visit ก่อนเบิก (มิ.ย.) = ยาเก่าเคาน์เตอร์, Visit หลังเบิก (ก.ค.) = Lot LC-FEFO, เกินเบิก (ส.ค.) = OVER_TRANSFERRED',
    junVisit?.lotSource === 'PRE_TRANSFER_COUNTER' &&
    julVisit?.lotSource === 'SUBSTOCK_LOT' && julVisit?.tracedLotNo === 'LC-FEFO' &&
    augVisit?.lotSource === 'OVER_TRANSFERRED' && augVisit?.tracedLotNo === 'LC-FEFO',
    `jun=${junVisit?.lotSource}, jul=${julVisit?.lotSource}:${julVisit?.tracedLotNo}, aug=${augVisit?.lotSource}:${augVisit?.tracedLotNo}`);

  const ovAfter = await api('GET', '/api/stock/overview?search=0002&startDate=2026-06-01&endDate=2026-09-30&drugTypeFilter=all', null, TOKEN);
  const item0002Post = (ovAfter.data?.data?.items || []).find(i => i.drugcode === '0002');
  log('2-TIER STOCK: หลังเบิกคลังใน 500 คงเหลือคลังใน=500, จ่ายจากยาเก่าเคาน์เตอร์=200, จ่ายหลังเบิก=900',
    Boolean(item0002Post) && item0002Post.mainStoreBalance === 500 && item0002Post.dispensedBeforeTransfer === 200 && item0002Post.dispensedFromCounter === 900 && item0002Post.counterBalance === -400,
    `main=${item0002Post?.mainStoreBalance}, counter=${item0002Post?.counterBalance}, before=${item0002Post?.dispensedBeforeTransfer}, fromCounter=${item0002Post?.dispensedFromCounter}`);

  // ---------- 12.8b Duplicate Lot Number with Different Expiry Dates ----------
  await api('POST', '/api/stock/initial-count', {
    drugcode: '0003', drugname: 'Same-Lot Multi-Exp Test Drug',
    lots: [
      { lotno: 'DUP-01', dateexpire: '2027-06-30', amount: 100, costprice: 1 },
      { lotno: 'DUP-01', dateexpire: '2027-07-31', amount: 100, costprice: 1 }
    ],
    countDate: '2026-10-01', countedBy: 'tester'
  }, STAFF_TOKEN);
  const subDup = await api('POST', '/api/stock/substock/transfer', {
    drugcode: '0003', drugname: 'Same-Lot Multi-Exp Test Drug',
    lotno: 'DUP-01', dateexpire: '2027-07-31', amount: 40, date: '2026-10-05', note: 'เลือกเบิก Exp หลัง'
  }, STAFF_TOKEN);
  const dupLots = subDup.data?.data?.mainStoreLots || [];
  const lotJun = dupLots.find(l => l.dateexpire === '2027-06-30');
  const lotJul = dupLots.find(l => l.dateexpire === '2027-07-31');
  log('DUPLICATE LOT EXPIRY: เลือกเบิก DUP-01 (2027-07-31) 40 หน่วย ตัดถูกวันหมดอายุ (มิ.ย. เหลือ 100, ก.ค. เหลือ 60)',
    subDup.status === 200 && lotJun?.remaining === 100 && lotJul?.remaining === 60,
    `jun=${lotJun?.remaining}, jul=${lotJul?.remaining}`);

  // ---------- 12.8c Over-Withdrawal Block (ห้ามเบิกเกินยอดคงเหลือในคลังยาใน / Lot) ----------
  const overLotRes = await api('POST', '/api/stock/substock/transfer', {
    drugcode: '0003', drugname: 'Same-Lot Multi-Exp Test Drug',
    lotno: 'DUP-01', dateexpire: '2027-07-31', amount: 500, date: '2026-10-06', note: 'ทดสอบเบิกเกิน'
  }, STAFF_TOKEN);
  log('SUBSTOCK GUARD: เบิก 500 จาก Lot ที่เหลือ 60 → บล็อก HTTP 400 (INSUFFICIENT_MAIN_STOCK)',
    overLotRes.status === 400 && overLotRes.data?.code === 'INSUFFICIENT_MAIN_STOCK',
    `status=${overLotRes.status}, code=${overLotRes.data?.code}`);

  const exactDrainRes = await api('POST', '/api/stock/substock/transfer', {
    drugcode: '0003', drugname: 'Same-Lot Multi-Exp Test Drug',
    lotno: 'DUP-01', dateexpire: '2027-07-31', amount: 60, date: '2026-10-06', note: 'เบิกหมด Lot 60'
  }, STAFF_TOKEN);
  const zeroLotRes = await api('POST', '/api/stock/substock/transfer', {
    drugcode: '0003', drugname: 'Same-Lot Multi-Exp Test Drug',
    lotno: 'DUP-01', dateexpire: '2027-07-31', amount: 1, date: '2026-10-06', note: 'เบิกซ้ำ Lot ที่เหลือ 0'
  }, STAFF_TOKEN);
  log('SUBSTOCK GUARD: เบิกหมด Lot (60) สำเร็จ แต่เบิกซ้ำ Lot ที่เหลือ 0 → บล็อก HTTP 400',
    exactDrainRes.status === 200 && zeroLotRes.status === 400 && zeroLotRes.data?.code === 'INSUFFICIENT_MAIN_STOCK',
    `drain=${exactDrainRes.status}, zero=${zeroLotRes.status}`);

  await api('POST', '/api/stock/initial-count', {
    drugcode: '0004', drugname: 'Pre-Count Withdrawal Guard Drug',
    lots: [{ lotno: 'LOT-AUTO', dateexpire: '', amount: 23, costprice: 1 }],
    countDate: '2026-11-15', countedBy: 'tester'
  }, STAFF_TOKEN);
  const preCountRes = await api('POST', '/api/stock/substock/transfer', {
    drugcode: '0004', drugname: 'Pre-Count Withdrawal Guard Drug',
    lotno: 'LOT-AUTO', dateexpire: '', amount: 4, date: '2026-10-19', note: 'ทดสอบเบิกก่อนวันนับ'
  }, STAFF_TOKEN);
  const postCountRes = await api('POST', '/api/stock/substock/transfer', {
    drugcode: '0004', drugname: 'Pre-Count Withdrawal Guard Drug',
    lotno: 'LOT-AUTO', dateexpire: '', amount: 4, date: '2026-11-16', note: 'เบิกหลังวันนับ'
  }, STAFF_TOKEN);
  log('SUBSTOCK GUARD: เบิกย้อนหลังก่อนวันนับสต็อก (2026-10-19 < 2026-11-15) → บล็อก HTTP 400 (DATE_BEFORE_COUNT_DATE), หลังวันนับตัดเหลือ 19',
    preCountRes.status === 400 &&
    preCountRes.data?.code === 'DATE_BEFORE_COUNT_DATE' &&
    postCountRes.status === 200 &&
    postCountRes.data?.data?.hybridSummary?.mainStoreBalance === 19,
    `pre=${preCountRes.status}:${preCountRes.data?.code}, remain=${postCountRes.data?.data?.hybridSummary?.mainStoreBalance}`);

  // ---------- 12.9 Fiscal Year Management & Carry-Forward Rollover (30 ก.ย. -> 1 ต.ค.) ----------
  // ตั้งยอดนับ 0002 ต้นปีงบ 2570 (2026-10-01) = 1000, บวกใบรับ +200 (today=2026-11-25), เบิกคลังใน 2026-10-15 = -300 -> คงเหลือ 30 ก.ย. 2570 = 900
  await api('POST', '/api/stock/initial-count', {
    drugcode: '0002', drugname: 'Amoxicillin 500 mg capsule',
    lots: [{ lotno: 'LC-FEFO', dateexpire: '2027-06-30', amount: 1000, costprice: 1.2 }],
    countDate: '2026-10-01', countedBy: 'tester'
  }, STAFF_TOKEN);
  await api('POST', '/api/stock/substock/transfer', {
    drugcode: '0002', drugname: 'Amoxicillin 500 mg capsule',
    lotno: 'LC-FEFO', dateexpire: '2027-06-30', amount: 300, date: '2026-10-15', note: 'ทดสอบเบิกปีงบ 2570'
  }, STAFF_TOKEN);

  const fyListRes = await api('GET', '/api/stock/fiscal-years', null, TOKEN);
  log('FISCAL YEAR: ดึงรายการปีงบประมาณได้ (200)',
    fyListRes.status === 200 && Array.isArray(fyListRes.data?.data?.years) && fyListRes.data.data.years.length >= 3,
    `activeFy=${fyListRes.data?.data?.activeFy}, count=${fyListRes.data?.data?.years?.length}`);

  const fyPrevRes = await api('GET', '/api/stock/fiscal-years/rollover-preview?targetFy=2571', null, TOKEN);
  const prev0002 = (fyPrevRes.data?.data?.items || []).find(i => i.drugcode === '0002');
  log('FISCAL YEAR: พรีวิวยอดยกข้ามปี 2571 (คงเหลือ 0002 ณ 30 ก.ย. 2570 = 900)',
    fyPrevRes.status === 200 && Boolean(prev0002) && prev0002.totalAmount === 900 && fyPrevRes.data?.data?.newStartDate === '2027-10-01',
    `items=${fyPrevRes.data?.data?.summary?.drugCount}, 0002=${prev0002?.totalAmount}`);

  const staffRollover = await api('POST', '/api/stock/fiscal-years/rollover', { targetFy: 2571 }, STAFF_TOKEN);
  log('FISCAL YEAR: staff เรียก rollover → 403 (admin only)', staffRollover.status === 403, `status=${staffRollover.status}`);

  const adminRollover = await api('POST', '/api/stock/fiscal-years/rollover', { targetFy: 2571, excludeExpired: false, note: 'ทดสอบขึ้นปีงบ 2571' }, TOKEN);
  log('FISCAL YEAR: admin ยืนยันเริ่มต้นปีงบประมาณ 2571 สำเร็จ + สำรอง snapshot อัตโนมัติ',
    adminRollover.status === 200 && adminRollover.data?.success === true && Boolean(adminRollover.data?.snapshotFile) && adminRollover.data?.targetFy === 2571,
    `snapshot=${adminRollover.data?.snapshotFile}, drugs=${adminRollover.data?.summary?.drugCount}`);

  // ตรวจสอบว่าปีงบ 2571 เริ่มจาก 2027-10-01 ด้วยยอด 900 และปีย้อนหลัง 2570 (2026-10-01..2027-09-30) ยังดูยอดเดิม 900 ได้
  const fy2571Overview = await api('GET', '/api/stock/overview?search=0002&startDate=2027-10-01&endDate=2028-09-30&drugTypeFilter=all&drugFlagFilter=all', null, TOKEN);
  const item0002NewFy = (fy2571Overview.data?.data?.items || []).find(i => i.drugcode === '0002');
  const fy2570ArchivedOv = await api('GET', '/api/stock/overview?search=0002&startDate=2026-10-01&endDate=2027-09-30&drugTypeFilter=all&drugFlagFilter=all', null, TOKEN);
  const item0002OldFy = (fy2570ArchivedOv.data?.data?.items || []).find(i => i.drugcode === '0002');
  log('FISCAL YEAR: ปีงบใหม่ 2571 รับยอดยกมา 900 และปีงบเดิม 2570 ยังคำนวณย้อนหลังถูกต้อง',
    Boolean(item0002NewFy) && item0002NewFy.broughtForward === 900 && item0002NewFy.mainStoreBalance === 900 &&
    Boolean(item0002OldFy) && item0002OldFy.mainStoreBalance === 900,
    `fy2571BF=${item0002NewFy?.broughtForward}, fy2570Main=${item0002OldFy?.mainStoreBalance}`);

  // รีเซ็ตยอดนับ 0001 กลับมาเป็น 400 เพื่อให้เทส PERSISTENCE (ข้อ 13) เดิมทำงานครบสมบูรณ์
  await api('POST', '/api/stock/initial-count', {
    drugcode: '0001',
    drugname: 'Paracetamol 500 mg tablet',
    lots: [{ lotno: 'L9001', dateexpire: '2027-06-30', amount: 400, costprice: 0.35 }],
    countDate: today,
    countedBy: 'tester'
  }, STAFF_TOKEN);

  // ---------- 13. PERSISTENCE: รีสตาร์ทแล้วข้อมูลต้องอยู่ ----------
  await stopServer();
  await startServer();

  const relogin = await api('POST', '/api/auth/login', { username: 'admin', password: 'admin' });
  TOKEN = relogin.data.token;

  const receiptsAfter = await api('GET', '/api/excel/receipts?limit=50', null, TOKEN);
  const found = (receiptsAfter.data.data || []).find(r => r.receiveno === 'TEST-REC-001');
  log('PERSISTENCE: ใบรับยาอยู่ครบหลังรีสตาร์ท (เดิมหาย!)', !!found && found.items.length === 3,
    `receipts=${receiptsAfter.data.data?.length}, items=${found?.items?.length}`);

  const countAfter = await api('GET', '/api/stock/initial-count', null, TOKEN);
  if (!countAfter.data.data?.countsMap?.['0001']) console.log('DEBUG countAfter:', countAfter.status, JSON.stringify(countAfter.data).slice(0, 300));
  const c0001 = countAfter.data.data?.countsMap?.['0001'];
  log('PERSISTENCE: ยอดนับอยู่ครบหลังรีสตาร์ท', !!c0001 && c0001.totalAmount === 400, `total=${c0001?.totalAmount}`);

  const adjAfter = await api('GET', '/api/stock/adjustments?drugcode=0001', null, TOKEN);
  log('PERSISTENCE: รายการปรับปรุงอยู่ครบหลังรีสตาร์ท', (adjAfter.data.data || []).length === 1);

  // ---------- 14. GITHUB AUTO-UPDATER (ป้องกันข้อมูล รพ.สต. + ตรวจ SHA-256 + สิทธิ์ Admin) ----------
  const updater = require('../backend/src/services/updaterService');
  const os = require('os');
  const crypto = require('crypto');
  const { execFileSync } = require('child_process');

  // 14.1 Semver & Protected Paths
  log('UPDATER: compareSemver เปรียบเทียบเวอร์ชันถูกต้อง',
    updater.compareSemver('v1.2.0', '1.1.0') === 1 &&
    updater.compareSemver('1.1.0', 'v1.1.0') === 0 &&
    updater.compareSemver('1.0.9', '1.1.0') === -1
  );
  log('UPDATER: isProtectedPath ป้องกันไฟล์ข้อมูลหน่วยบริการและ path traversal',
    updater.isProtectedPath('backend/config.json') === true &&
    updater.isProtectedPath('backend/src/data/localdb/receipts.json') === true &&
    updater.isProtectedPath('backend\\src\\data\\mappings.json') === true &&
    updater.isProtectedPath('backup/full_snapshot_latest.json') === true &&
    updater.isProtectedPath('../secret.txt') === true &&
    updater.isProtectedPath('frontend/dist/index.html') === false &&
    updater.isProtectedPath('backend/src/server.js') === false
  );

  // 14.1b Auto-Release Metadata Parser & Build Comparison
  const metaParsed = updater.parseReleaseMeta(
    '### อัปเดต\n<!-- drugstore-meta:{"version":"1.1.0","buildNumber":12,"gitSha":"abc1234"} -->',
    'auto-latest',
    '2026-11-30T10:00:00Z'
  );
  log('UPDATER: parseReleaseMeta และ isRemoteNewer แยก Build # และ Git SHA ได้ถูกต้อง',
    metaParsed.version === '1.1.0' &&
    metaParsed.buildNumber === 12 &&
    metaParsed.gitSha === 'abc1234' &&
    updater.isRemoteNewer({ version: '1.1.0', buildNumber: 5, gitSha: 'oldsha1' }, metaParsed) === true &&
    updater.isRemoteNewer({ version: '1.1.0', buildNumber: 12, gitSha: 'abc1234' }, metaParsed) === false &&
    updater.isRemoteNewer({ version: '1.0.9', buildNumber: 99, gitSha: 'oldsha1' }, metaParsed) === true &&
    updater.isRemoteNewer({ version: '1.2.0', buildNumber: 1, gitSha: 'newersha' }, metaParsed) === false
  );

  // 14.2 End-to-End Temp-Dir Safe Zip Update Test (รวมการบล็อก SHA-256 ปลอม + ห้ามทับข้อมูลหน่วยบริการ)
  const tmpAppRoot = path.join(os.tmpdir(), `drugstore_upd_test_${Date.now()}`);
  const tmpStage = path.join(tmpAppRoot, '_stage');
  const tmpZip = path.join(tmpAppRoot, 'test_update.zip');
  try {
    fs.mkdirSync(path.join(tmpAppRoot, 'backend', 'src', 'data', 'localdb'), { recursive: true });
    fs.mkdirSync(path.join(tmpAppRoot, 'frontend', 'dist'), { recursive: true });
    fs.writeFileSync(path.join(tmpAppRoot, 'package.json'), JSON.stringify({ version: '1.0.0', dependencies: { express: '^5.2.1' } }), 'utf8');
    fs.writeFileSync(path.join(tmpAppRoot, 'backend', 'config.json'), '{"pcucode":"09999","host":"192.168.9.9"}', 'utf8');
    fs.writeFileSync(path.join(tmpAppRoot, 'backend', 'src', 'data', 'localdb', 'receipts.json'), '[{"receiveno":"PCU-09999-KEEP"}]', 'utf8');
    fs.writeFileSync(path.join(tmpAppRoot, 'backend', 'src', 'data', 'mappings.json'), '[{"hosdrugcode":"KEEP"}]', 'utf8');
    fs.writeFileSync(path.join(tmpAppRoot, 'frontend', 'dist', 'index.html'), '<h1>OLD</h1>', 'utf8');

    // สร้าง zip ที่มีทั้งไฟล์โค้ดใหม่ + พยายามแอบใส่ไฟล์ข้อมูลหน่วยบริการมาด้วย (ระบบต้องข้ามห้ามทับเด็ดขาด)
    fs.mkdirSync(path.join(tmpStage, 'backend', 'src', 'data', 'localdb'), { recursive: true });
    fs.mkdirSync(path.join(tmpStage, 'frontend', 'dist'), { recursive: true });
    fs.writeFileSync(path.join(tmpStage, 'package.json'), JSON.stringify({ version: '1.2.0', dependencies: { express: '^5.2.1' } }), 'utf8');
    fs.writeFileSync(path.join(tmpStage, 'update-manifest.json'), JSON.stringify({ version: '1.2.0', dependenciesHash: updater.getDependenciesHash(tmpAppRoot), includesNodeModules: false }), 'utf8');
    fs.writeFileSync(path.join(tmpStage, 'frontend', 'dist', 'index.html'), '<h1>NEW-1.2.0</h1>', 'utf8');
    fs.writeFileSync(path.join(tmpStage, 'backend', 'config.json'), '{"pcucode":"HACKED"}', 'utf8');
    fs.writeFileSync(path.join(tmpStage, 'backend', 'src', 'data', 'localdb', 'receipts.json'), '[]', 'utf8');
    fs.writeFileSync(path.join(tmpStage, 'backend', 'src', 'data', 'mappings.json'), '[]', 'utf8');

    const esc = s => String(s).replace(/'/g, "''");
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command',
        `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${esc(tmpStage)}', '${esc(tmpZip)}')`],
      { windowsHide: true, stdio: 'pipe' }
    );
    const validSha = crypto.createHash('sha256').update(fs.readFileSync(tmpZip)).digest('hex');

    let badShaBlocked = false;
    try {
      await updater.applyUpdateFromZip({ zipPath: tmpZip, expectedSha256: '0'.repeat(64), rootDir: tmpAppRoot, skipBackup: true });
    } catch (e) {
      badShaBlocked = e.message.includes('SHA-256');
    }
    log('UPDATER: ปฏิเสธไฟล์แพ็กอัปเดตที่ SHA-256 ไม่ตรง', badShaBlocked);

    const appliedRes = await updater.applyUpdateFromZip({ zipPath: tmpZip, expectedSha256: validSha, rootDir: tmpAppRoot, actor: 'tester', mode: 'test', skipBackup: true });
    const newHtml = fs.readFileSync(path.join(tmpAppRoot, 'frontend', 'dist', 'index.html'), 'utf8');
    const keptConfig = fs.readFileSync(path.join(tmpAppRoot, 'backend', 'config.json'), 'utf8');
    const keptReceipts = fs.readFileSync(path.join(tmpAppRoot, 'backend', 'src', 'data', 'localdb', 'receipts.json'), 'utf8');
    const keptMappings = fs.readFileSync(path.join(tmpAppRoot, 'backend', 'src', 'data', 'mappings.json'), 'utf8');

    log('UPDATER: แตกไฟล์อัปเดตโค้ดเป็น v1.2.0 โดยไม่ทับ config.json, localdb, mappings.json',
      appliedRes.success === true &&
      updater.getCurrentVersion(tmpAppRoot) === '1.2.0' &&
      newHtml === '<h1>NEW-1.2.0</h1>' &&
      keptConfig.includes('09999') &&
      keptReceipts.includes('PCU-09999-KEEP') &&
      keptMappings.includes('KEEP'),
      `ver=${updater.getCurrentVersion(tmpAppRoot)}, files=${appliedRes.filesUpdated}`
    );
  } finally {
    try { fs.rmSync(tmpAppRoot, { recursive: true, force: true }); } catch (e) {}
  }

  // 14.3 API Endpoints & Admin Permission Check
  const updStatusRes = await api('GET', '/api/settings/update/status', null, TOKEN);
  log('UPDATER API: GET /api/settings/update/status ตอบเวอร์ชันปัจจุบัน 1.1.0',
    updStatusRes.status === 200 && updStatusRes.data?.currentVersion === '1.1.0' && Boolean(updStatusRes.data?.updateRepo),
    `ver=${updStatusRes.data?.currentVersion}, repo=${updStatusRes.data?.updateRepo}`
  );

  const staffApplyRes = await api('POST', '/api/settings/update/apply', {}, STAFF_TOKEN);
  log('UPDATER API: staff เรียก /api/settings/update/apply → 403 (admin only)',
    staffApplyRes.status === 403,
    `status=${staffApplyRes.status}`
  );

  // ---------- 15. FULL SNAPSHOT IMPORT (ย้ายข้อมูลจากเครื่องพัฒนาไป Server ผ่านหน้าเว็บ) ----------
  const staffSnapRes = await api('POST', '/api/settings/backups/import-snapshot', { snapshot: { receipts: [] } }, STAFF_TOKEN);
  log('SNAPSHOT IMPORT: staff เรียก import-snapshot → 403 (admin only)', staffSnapRes.status === 403, `status=${staffSnapRes.status}`);

  const invalidSnapRes = await api('POST', '/api/settings/backups/import-snapshot', { snapshot: { hello: 'world' } }, TOKEN);
  log('SNAPSHOT IMPORT: ไฟล์ Snapshot ไม่มีข้อมูลคลังยา → 400', invalidSnapRes.status === 400, `status=${invalidSnapRes.status}`);

  const migratedSnapshot = {
    version: '1.1.0',
    stockCounts: {
      '0099': {
        drugcode: '0099',
        drugname: 'Snapshot Migrated Drug 500 mg',
        lots: [{ lotno: 'SNAP-01', dateexpire: '2028-05-01', amount: 777, costprice: 2.5 }],
        totalAmount: 777,
        countDate: '2026-10-01',
        countedBy: 'migrator'
      }
    },
    stockCountsAudit: [
      { ts: '2026-10-01T09:00:00Z', countDate: '2026-10-01', drugcode: '0099', drugname: 'Snapshot Migrated Drug 500 mg', totalAmount: 777 }
    ],
    receipts: [
      {
        receiveno: 'SNAP-REC-999',
        receivedate: '2026-11-02',
        supplier: 'รพ.แม่ข่าย',
        receiver: 'migrator',
        items: [{ drugcode: '0099', drugname: 'Snapshot Migrated Drug 500 mg', lotno: 'SNAP-R1', dateexpire: '2028-09-01', amount: 250, costprice: 2.5 }]
      }
    ],
    drugSettings: { '0099': { drugcode: '0099', isDualUnit: true, conversionFactor: 50, mainStoreUnit: 'กระปุก', counterUnit: 'ตลับ' } },
    substockTransfers: [],
    mappings: [{ hosdrugcode: 'H-0099', drugcode: '0099', drugname: 'Snapshot Migrated Drug 500 mg' }]
  };
  const validSnapRes = await api('POST', '/api/settings/backups/import-snapshot', { snapshot: migratedSnapshot, includeConfig: false }, TOKEN);
  const icAfterSnap = await api('GET', '/api/stock/initial-count', null, TOKEN);
  const recAfterSnap = await api('GET', '/api/excel/receipts?limit=50', null, TOKEN);
  const snapRecFound = (recAfterSnap.data?.data || []).find(r => r.receiveno === 'SNAP-REC-999');
  log('SNAPSHOT IMPORT: นำเข้า Snapshot สำเร็จและเห็นยอดนับ/ใบรับยาใหม่ทันทีโดยไม่ต้องรีสตาร์ท',
    validSnapRes.status === 200 &&
    validSnapRes.data?.success === true &&
    icAfterSnap.data?.data?.countsMap?.['0099']?.totalAmount === 777 &&
    Boolean(snapRecFound) && snapRecFound.items?.length === 1,
    `count0099=${icAfterSnap.data?.data?.countsMap?.['0099']?.totalAmount}, recFound=${Boolean(snapRecFound)}`
  );

  // ---------- 16. MANUAL RECEIPT ENTRY (บันทึกรับยาด้วยตนเอง ไม่มีไฟล์ Excel/PDF) ----------
  const mapPreManual = await api('GET', '/api/mappings', null, TOKEN);
  const subPreManual = await api('GET', '/api/stock/substock/drug/0005', null, TOKEN);
  const preMainBal0005 = Number(subPreManual.data?.data?.hybridSummary?.mainStoreBalance || 0);

  const manualImpRes = await api('POST', '/api/excel/import', {
    receiveno: '',
    receivedate: '2026-11-02',
    supplier: 'รพ.สารภี',
    note: 'รับยาด้วยตนเอง (ไม่มีไฟล์ Excel)',
    sourceFile: '',
    sourceType: 'manual',
    items: [
      {
        drugcode: '0005',
        drugname: 'Omeprazole 20 mg capsule',
        lotno: 'LOT-MAN-01',
        dateexpire: '2028-11-02',
        amount: 10,
        costprice: 0.85
      }
    ]
  }, STAFF_TOKEN);

  const recAfterManual = await api('GET', '/api/excel/receipts?limit=20', null, TOKEN);
  const manualRecFound = (recAfterManual.data?.data || []).find(r => r.receiveno === manualImpRes.data?.receiveno);
  const subPostManual = await api('GET', '/api/stock/substock/drug/0005', null, TOKEN);
  const postMainBal0005 = Number(subPostManual.data?.data?.hybridSummary?.mainStoreBalance || 0);
  const manualLotFound = (subPostManual.data?.data?.mainStoreLots || []).find(l => l.lotno === 'LOT-MAN-01');
  const mapPostManual = await api('GET', '/api/mappings', null, TOKEN);

  log('MANUAL RECEIPT: บันทึกรับยาด้วยตนเอง (sourceType=manual) รันเลขใบรับ + อัปเดต Lot คลังใน +10 และไม่ปนเปื้อน Alias Mappings',
    manualImpRes.status === 200 &&
    manualImpRes.data?.success === true &&
    manualImpRes.data?.sourceType === 'manual' &&
    Boolean(manualImpRes.data?.receiveno) &&
    manualRecFound?.sourceType === 'manual' &&
    manualRecFound?.items?.[0]?.amount === 10 &&
    postMainBal0005 === preMainBal0005 + 10 &&
    manualLotFound?.remaining === 10 &&
    (mapPostManual.data?.data?.length || 0) === (mapPreManual.data?.data?.length || 0),
    `receiveno=${manualImpRes.data?.receiveno}, bal=${preMainBal0005}->${postMainBal0005}, lotRem=${manualLotFound?.remaining}, maps=${mapPreManual.data?.data?.length}->${mapPostManual.data?.data?.length}`
  );

  // ---------- 16b. QR LOOKUP BY LAN /m/:code URL & JHCIS-DRUG: CODE ----------
  const qrUrlLookup = await api('GET', `/api/stock/substock/drug/${encodeURIComponent('http://192.168.1.253:5050/m/0005')}`, null, TOKEN);
  const qrLegacyLookup = await api('GET', `/api/stock/substock/drug/${encodeURIComponent('JHCIS-DRUG:0005')}`, null, TOKEN);
  log('QR LOOKUP: รองรับสแกนลิงก์ LAN (/m/0005) และ JHCIS-DRUG:0005 พร้อมคืน QR URL สำหรับ iPhone',
    qrUrlLookup.status === 200 &&
    qrUrlLookup.data?.data?.drug?.drugcode === '0005' &&
    String(qrUrlLookup.data?.data?.qrPayload || '').includes('/m/0005') &&
    qrUrlLookup.data?.data?.legacyQrPayload === 'JHCIS-DRUG:0005' &&
    String(qrUrlLookup.data?.data?.qrDataUrl || '').startsWith('data:image/png;base64,') &&
    qrLegacyLookup.status === 200 &&
    qrLegacyLookup.data?.data?.drug?.drugcode === '0005',
    `urlCode=${qrUrlLookup.data?.data?.drug?.drugcode}, payload=${qrUrlLookup.data?.data?.qrPayload}`
  );

  // ---------- 16c. STOCK ALERTS SUMMARY (หมดอายุ / ใกล้หมดอายุ / เหลือน้อย) ----------
  const stockAlertsRes = await api('GET', '/api/stock/alerts', null, TOKEN);
  const stockAlertsData = stockAlertsRes.data?.data;
  log('STOCK ALERTS: คืนรายการแจ้งเตือน 3 หมวด (expired / nearExpiry / lowStock) พร้อม signature',
    stockAlertsRes.status === 200 &&
    stockAlertsRes.data?.success === true &&
    typeof stockAlertsData?.totalAlertDrugs === 'number' &&
    Array.isArray(stockAlertsData?.expired?.items) &&
    Array.isArray(stockAlertsData?.nearExpiry?.items) &&
    Array.isArray(stockAlertsData?.lowStock?.items) &&
    typeof stockAlertsData?.signature === 'string' &&
    stockAlertsData.signature.startsWith('E:'),
    `totalAlertDrugs=${stockAlertsData?.totalAlertDrugs}, expired=${stockAlertsData?.expired?.count}, nearExpiry=${stockAlertsData?.nearExpiry?.count}, lowStock=${stockAlertsData?.lowStock?.count}`
  );

  // ---------- 16d. QR LABELS CATEGORY & ACTIVE-ONLY FILTER ----------
  const qrCatRes = await api('GET', '/api/stock/substock/qrcodes?drugTypeFilter=01&drugFlagFilter=1&limit=50', null, TOKEN);
  const qrCatItems = qrCatRes.data?.data || [];
  const allModernActive = qrCatItems.length > 0 && qrCatItems.every(i => i.drugtype === '01' && i.drugflag === '1');
  log('QR CATEGORY FILTER: คืนเฉพาะหมวดยาแผนปัจจุบัน (01) และสถานะมีใช้ (1) พร้อม categoryCounts',
    qrCatRes.status === 200 &&
    qrCatRes.data?.success === true &&
    allModernActive &&
    typeof qrCatRes.data?.categoryCounts?.['01'] === 'number',
    `count=${qrCatItems.length}, cat01=${qrCatRes.data?.categoryCounts?.['01']}, catOther=${qrCatRes.data?.categoryCounts?.other}`
  );

  // ---------- 16e. FLOOR STOCK & 30-DAY BUD (ยาขวดใช้ร่วมพ่นยา/ตู้เย็น & ปิดขวดเดิม) ----------
  const floorCfgRes = await api('POST', '/api/stock/drug-settings/0005', {
    isFloorStock: true,
    usageType: 'nebulizer',
    department: 'ตู้เย็น / ห้องพ่นยา',
    mainStoreUnit: 'ขวด',
    budDays: 30
  }, TOKEN);

  const floorTransferRes = await api('POST', '/api/stock/substock/transfer', {
    drugcode: '0005',
    amount: 1,
    date: '2026-11-20',
    lotno: 'LOT-MAN-01'
  }, STAFF_TOKEN);

  const floorDrugRes = await api('GET', '/api/stock/substock/drug/0005', null, TOKEN);
  const floorData = floorDrugRes.data?.data;
  const openedTransferId = floorData?.openedBottle?.transferId;
  const preCloseMainBal = Number(floorData?.hybridSummary?.mainStoreBalance || 0);

  let closeBottleRes = { status: 0, data: null };
  let afterCloseDrugRes = { status: 0, data: null };
  if (openedTransferId) {
    closeBottleRes = await api('POST', `/api/stock/substock/transfer/${openedTransferId}/close-bottle`, {
      reason: 'discarded'
    }, TOKEN);
    afterCloseDrugRes = await api('GET', '/api/stock/substock/drug/0005', null, TOKEN);
  }

  log('FLOOR STOCK & 30-DAY BUD: ตั้งค่ายาขวดใช้ร่วม + เบิกขวดนับ BUD 30 วัน + ยอดเคาน์เตอร์ไม่ติดลบ + ปิดขวดไม่คืนคลังใน',
    floorCfgRes.status === 200 &&
    floorCfgRes.data?.success === true &&
    floorTransferRes.status === 200 &&
    floorTransferRes.data?.success === true &&
    floorData?.isFloorStock === true &&
    floorData?.hybridSummary?.counterBalance === 0 &&
    floorData?.openedBottle?.budDays === 30 &&
    floorData?.openedBottle?.budExpireDate === '2026-12-20' &&
    Boolean(openedTransferId) &&
    closeBottleRes.status === 200 &&
    closeBottleRes.data?.success === true &&
    afterCloseDrugRes.data?.data?.openedBottle === null &&
    Number(afterCloseDrugRes.data?.data?.hybridSummary?.mainStoreBalance || 0) === preCloseMainBal,
    `isFloor=${floorData?.isFloorStock}, counterBal=${floorData?.hybridSummary?.counterBalance}, budExpire=${floorData?.openedBottle?.budExpireDate}, closedBalMatch=${Number(afterCloseDrugRes.data?.data?.hybridSummary?.mainStoreBalance || 0) === preCloseMainBal}`
  );

  // ---------- 16f. CATALOGUE UPLOAD CATEGORY METADATA (จำหมวด CUP / รพ.สต. ไม่ขึ้นกับชื่อไฟล์) ----------
  const sampleCupPayload = JSON.stringify([
    {
      HOSPDRUGCODE: 'CUP-901',
      TMTID: '777888',
      GENERICNAME: 'ฟ้าทะลายโจรแคปซูล',
      TRADENAME: 'Fah Talai Jone CUP Test',
      UNITPRICE: '25',
      NDC24: '410000000000000000000001'
    }
  ]);

  const cupForm = new FormData();
  cupForm.append('category', 'hospital_herbs');
  cupForm.append('file', new Blob([sampleCupPayload], { type: 'application/json' }), 'APPROVED_10700_CUP.json');
  const cupUpFetch = await fetch(`${BASE}/api/catalogue/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}` },
    body: cupForm
  });
  const cupUpData = await cupUpFetch.json().catch(() => ({}));

  const catFilesRes1 = await api('GET', '/api/catalogue/files', null, TOKEN);
  const catFiles1 = catFilesRes1.data?.files || [];
  const metaHidden = !catFiles1.some(f => f.filename === '_catalogue_meta.json');
  const cupFileEntry1 = catFiles1.find(f => f.filename === 'APPROVED_10700_CUP.json');

  const cupAuditRes = await api('GET', '/api/catalogue/audit/herbs', null, TOKEN);
  const cupAuditData = cupAuditRes.data?.data || {};

  const pcuReupForm = new FormData();
  pcuReupForm.append('category', 'pcu_approved');
  pcuReupForm.append('file', new Blob([sampleCupPayload], { type: 'application/json' }), 'APPROVED_10700_CUP.json');
  const pcuReupFetch = await fetch(`${BASE}/api/catalogue/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}` },
    body: pcuReupForm
  });
  const pcuReupData = await pcuReupFetch.json().catch(() => ({}));

  const catFilesRes2 = await api('GET', '/api/catalogue/files', null, TOKEN);
  const cupFileEntry2 = (catFilesRes2.data?.files || []).find(f => f.filename === 'APPROVED_10700_CUP.json');

  log('CATALOGUE CATEGORY METADATA: อัปโหลดไฟล์ รพ.แม่ข่ายชื่อใดก็ได้คงอยู่หมวด CUP + ซ่อน _catalogue_meta.json + อัปเดตหมวดใหม่ได้',
    cupUpFetch.status === 200 &&
    cupUpData?.success === true &&
    cupUpData?.data?.type === 'saraphi_herbs' &&
    metaHidden &&
    cupFileEntry1?.type === 'saraphi_herbs' &&
    cupAuditRes.status === 200 &&
    !cupAuditData.emptyCatalogue &&
    cupAuditData?.summary?.total === 1 &&
    pcuReupFetch.status === 200 &&
    pcuReupData?.success === true &&
    cupFileEntry2?.type === 'pcu_approved',
    `up1=${cupUpData?.data?.type}, fileType1=${cupFileEntry1?.type}, auditTotal=${cupAuditData?.summary?.total}, fileType2=${cupFileEntry2?.type}, metaHidden=${metaHidden}`
  );

  // ---------- 16g. BACKUP EXPORT & SMART RESTORE 3 MODES (new_only / merge_overwrite / replace_all) ----------
  const bkSummaryRes = await api('GET', '/api/settings/backups/summary', null, TOKEN);
  const customBkDir = path.join(DATA_DIR, 'custom_backup_dir');
  const bkExportRes = await api('POST', '/api/settings/backups/export', {
    reason: 'test-export',
    targetDir: customBkDir
  }, TOKEN);
  const exportedPath = bkExportRes.data?.data?.customSavedPath;
  const exportedFileExists = Boolean(exportedPath && fs.existsSync(exportedPath));
  const exportedSnap = bkExportRes.data?.data?.snapshot || {};

  // Ensure an extra existing-only record '0097' exists alongside '0099' (777)
  await api('POST', '/api/stock/initial-count', {
    drugcode: '0097',
    drugname: 'Keep Only Existing Drug',
    countDate: '2026-10-01',
    lots: [{ lotno: 'L-KEEP', dateexpire: '2028-01-01', amount: 111, costprice: 1 }]
  }, TOKEN);

  const controlledSnapshot = {
    schemaVersion: 2,
    createdAt: '2026-12-24T10:00:00.000Z',
    reason: 'test-3-mode-restore',
    stockCounts: {
      '0099': {
        drugcode: '0099',
        drugname: 'Snapshot Updated Drug',
        lots: [{ lotno: 'UPD-1', dateexpire: '2028-05-01', amount: 888, costprice: 2 }],
        totalAmount: 888,
        countDate: '2026-12-01',
        countedBy: 'tester'
      },
      '0098': {
        drugcode: '0098',
        drugname: 'Snapshot Brand New Drug',
        lots: [{ lotno: 'NEW-1', dateexpire: '2028-06-01', amount: 333, costprice: 3 }],
        totalAmount: 333,
        countDate: '2026-12-01',
        countedBy: 'tester'
      }
    }
  };

  const prevRes = await api('POST', '/api/settings/backups/preview-restore', { snapshot: controlledSnapshot }, TOKEN);
  const prevData = prevRes.data?.data || {};
  const scSec = (prevData.sections || []).find(s => s.key === 'stockCounts') || {};

  // Mode 1: new_only -> keep 0099=777, keep 0097=111, add 0098=333
  const rNewOnly = await api('POST', '/api/settings/backups/import-snapshot', { snapshot: controlledSnapshot, mode: 'new_only' }, TOKEN);
  const icNewOnly = (await api('GET', '/api/stock/initial-count', null, TOKEN)).data?.data?.countsMap || {};

  // Mode 2: merge_overwrite -> overwrite 0099=888, keep 0097=111, keep/add 0098=333
  const rMerge = await api('POST', '/api/settings/backups/import-snapshot', { snapshot: controlledSnapshot, mode: 'merge_overwrite' }, TOKEN);
  const icMerge = (await api('GET', '/api/stock/initial-count', null, TOKEN)).data?.data?.countsMap || {};

  // Mode 3: replace_all -> replace entire stockCounts with only 0099=888 and 0098=333
  const rReplace = await api('POST', '/api/settings/backups/import-snapshot', { snapshot: controlledSnapshot, mode: 'replace_all' }, TOKEN);
  const icReplace = (await api('GET', '/api/stock/initial-count', null, TOKEN)).data?.data?.countsMap || {};

  log('BACKUP EXPORT & SMART RESTORE (3 MODES): เลือกปลายทางสำรอง + ตรวจสอบซ้ำก่อนกู้คืน + new_only / merge_overwrite / replace_all',
    bkSummaryRes.status === 200 &&
    typeof bkSummaryRes.data?.data?.counts?.stockCounts === 'number' &&
    bkExportRes.status === 200 &&
    exportedFileExists &&
    Boolean(exportedSnap.stockCounts && exportedSnap.receipts && exportedSnap.safetySettings && exportedSnap.drugCatalogues) &&
    prevRes.status === 200 &&
    prevData.hasExistingData === true &&
    prevData.hasConflicts === true &&
    scSec.conflicts === 1 &&
    scSec.newItems === 1 &&
    scSec.existingOnly >= 1 &&
    rNewOnly.status === 200 &&
    icNewOnly['0099']?.totalAmount === 777 &&
    icNewOnly['0098']?.totalAmount === 333 &&
    icNewOnly['0097']?.totalAmount === 111 &&
    rMerge.status === 200 &&
    icMerge['0099']?.totalAmount === 888 &&
    icMerge['0098']?.totalAmount === 333 &&
    icMerge['0097']?.totalAmount === 111 &&
    Object.keys(icMerge).length >= 3 &&
    rReplace.status === 200 &&
    Object.keys(icReplace).length === 2 &&
    icReplace['0099']?.totalAmount === 888 &&
    icReplace['0098']?.totalAmount === 333,
    `exportExists=${exportedFileExists}, prev=(c=${scSec.conflicts},n=${scSec.newItems},eo=${scSec.existingOnly}), newOnly0099=${icNewOnly['0099']?.totalAmount}, merge0099=${icMerge['0099']?.totalAmount}, replaceLen=${Object.keys(icReplace).length}`
  );

  // ---------- 16h. CUSTOM BACKUP DIR & SEPARATED FOLDER EXPORT / SINGLE-FILE RESTORE ----------
  const driveDBackupDir = path.join(DATA_DIR, 'drive_d_backup');
  const setDirRes = await api('POST', '/api/settings/backups/directory', {
    backupDir: driveDBackupDir,
    copyExisting: true
  }, TOKEN);
  const listAfterSetDir = await api('GET', '/api/settings/backups', null, TOKEN);

  const sepExportRes = await api('POST', '/api/settings/backups/export', {
    reason: 'test-separated',
    targetDir: driveDBackupDir,
    format: 'separated',
    setAsDefault: true
  }, TOKEN);
  const bundleDir = sepExportRes.data?.data?.bundleFolderPath;
  const requiredBundleFiles = [
    'full_snapshot.json',
    'stock_counts.json',
    'receipts.json',
    'mappings.json',
    'safety_settings.json',
    'README.txt',
    path.join('drugcatalogue', '_catalogue_meta.json')
  ];
  const allBundleFilesExist = Boolean(
    bundleDir && requiredBundleFiles.every(rel => fs.existsSync(path.join(bundleDir, rel)))
  );

  // Test restoring a single separated file (stock_counts.json raw object + sourceFilename)
  const singleStockCounts = {
    '0099': {
      drugcode: '0099',
      drugname: 'Should Not Overwrite',
      lots: [{ lotno: 'NO-OVR', dateexpire: '2029-01-01', amount: 999, costprice: 1 }],
      totalAmount: 999,
      countDate: '2026-12-20',
      countedBy: 'tester'
    },
    '0096': {
      drugcode: '0096',
      drugname: 'Single File New Item',
      lots: [{ lotno: 'SF-1', dateexpire: '2029-01-01', amount: 222, costprice: 1 }],
      totalAmount: 222,
      countDate: '2026-12-20',
      countedBy: 'tester'
    }
  };
  const sfPreviewRes = await api('POST', '/api/settings/backups/preview-restore', {
    snapshot: singleStockCounts,
    sourceFilename: 'stock_counts.json'
  }, TOKEN);
  const sfRestoreRes = await api('POST', '/api/settings/backups/import-snapshot', {
    snapshot: singleStockCounts,
    mode: 'new_only',
    sourceFilename: 'stock_counts.json'
  }, TOKEN);
  const icAfterSingle = (await api('GET', '/api/stock/initial-count', null, TOKEN)).data?.data?.countsMap || {};

  // Reset default backup dir back to empty (default)
  const resetDirRes = await api('POST', '/api/settings/backups/directory', { backupDir: '' }, TOKEN);
  const listAfterResetDir = await api('GET', '/api/settings/backups', null, TOKEN);

  log('CUSTOM BACKUP DIR & SEPARATED EXPORT: เปลี่ยนโฟลเดอร์สำรองหลัก + แยกไฟล์ครบหมวด + กู้คืนไฟล์เดี่ยว stock_counts.json + รีเซ็ตค่าเริ่มต้น',
    setDirRes.status === 200 &&
    listAfterSetDir.data?.backupDir === driveDBackupDir &&
    listAfterSetDir.data?.isCustomBackupDir === true &&
    sepExportRes.status === 200 &&
    allBundleFilesExist &&
    sfPreviewRes.status === 200 &&
    sfPreviewRes.data?.data?.hasConflicts === true &&
    sfRestoreRes.status === 200 &&
    icAfterSingle['0099']?.totalAmount === 888 &&
    icAfterSingle['0096']?.totalAmount === 222 &&
    resetDirRes.status === 200 &&
    listAfterResetDir.data?.isCustomBackupDir === false,
    `customDir=${listAfterSetDir.data?.isCustomBackupDir}, bundleOk=${allBundleFilesExist}, sfNew=${icAfterSingle['0096']?.totalAmount}, sfKept0099=${icAfterSingle['0099']?.totalAmount}, resetCustom=${listAfterResetDir.data?.isCustomBackupDir}`
  );

  // ---------- 16i. RECEIPT EDIT/DELETE & MONDAY-ONLY SUBSTOCK LOCK ----------
  const manualRecNo = manualImpRes.data?.receiveno;
  const editRecRes = await api('PUT', `/api/excel/receipts/${encodeURIComponent(manualRecNo)}/items/0`, {
    lotno: 'TPL69073',
    dateexpire: '2029-10-14',
    amount: 12
  }, TOKEN);
  const recListAfterEdit = (await api('GET', '/api/excel/receipts?limit=20', null, TOKEN)).data?.data || [];
  const editedRecItem = recListAfterEdit.find(r => r.receiveno === manualRecNo)?.items?.[0];

  const tmpRecRes = await api('POST', '/api/excel/import', {
    receiveno: 'TMP-DEL-001',
    receivedate: '2026-12-24',
    supplier: 'รพ.สารภี',
    sourceType: 'manual',
    items: [{ drugcode: '0005', drugname: 'Temp Delete', lotno: 'TMP-L1', dateexpire: '2029-01-01', amount: 2, costprice: 1 }]
  }, TOKEN);
  const delRecRes = await api('DELETE', '/api/excel/receipts/TMP-DEL-001', null, TOKEN);
  const recListAfterDel = (await api('GET', '/api/excel/receipts?limit=20', null, TOKEN)).data?.data || [];
  const tmpStillExists = recListAfterDel.some(r => r.receiveno === 'TMP-DEL-001');

  const lockCfgRes = await api('POST', '/api/settings/save', {
    substockLockDaysEnabled: true,
    substockAllowedDays: [1]
  }, TOKEN);
  const policyRes = await api('GET', '/api/stock/substock/policy', null, TOKEN);
  const fridayBlockRes = await api('POST', '/api/stock/substock/transfer', {
    drugcode: '0005',
    amount: 1,
    date: '2026-12-25', // วันศุกร์
    lotno: 'TPL69073',
    dateexpire: '2029-10-14'
  }, TOKEN);
  const mondayAllowRes = await api('POST', '/api/stock/substock/transfer', {
    drugcode: '0005',
    amount: 1,
    date: '2026-12-21', // วันจันทร์
    lotno: 'TPL69073',
    dateexpire: '2029-10-14'
  }, TOKEN);

  log('RECEIPT EDIT/DELETE & MONDAY-ONLY LOCK: แก้ไข Lot/Exp/จำนวนในใบรับ + ลบใบรับซ้ำ + บล็อกเบิกวันศุกร์ + อนุญาตวันจันทร์',
    editRecRes.status === 200 &&
    editedRecItem?.lotno === 'TPL69073' &&
    editedRecItem?.dateexpire === '2029-10-14' &&
    editedRecItem?.amount === 12 &&
    tmpRecRes.status === 200 &&
    delRecRes.status === 200 &&
    !tmpStillExists &&
    lockCfgRes.status === 200 &&
    policyRes.data?.data?.lockDaysEnabled === true &&
    JSON.stringify(policyRes.data?.data?.allowedDays) === '[1]' &&
    fridayBlockRes.status === 400 &&
    fridayBlockRes.data?.code === 'WITHDRAWAL_DAY_LOCKED' &&
    mondayAllowRes.status === 200 &&
    mondayAllowRes.data?.success === true,
    `edited=${editedRecItem?.lotno}/${editedRecItem?.amount}, delOk=${!tmpStillExists}, fri=${fridayBlockRes.status}:${fridayBlockRes.data?.code}, mon=${mondayAllowRes.status}`
  );

  // ---------- 16j. EXCLUDE SAME-DAY OLD-COUNTER DISPENSE (ไม่หักยอดจ่ายยาเก่าในวันที่เบิก) ----------
  const excRecRes = await api('POST', '/api/excel/import', {
    receiveno: 'REC-EXC-001',
    receivedate: '2026-06-01',
    supplier: 'รพ.สารภี',
    sourceType: 'manual',
    items: [{ drugcode: '0002', drugname: 'Amoxicillin 500 mg capsule', lotno: 'LOT-EXC-1', dateexpire: '2028-06-01', amount: 500, costprice: 1.2 }]
  }, TOKEN);
  const excTxRes = await api('POST', '/api/stock/substock/transfer', {
    drugcode: '0002',
    amount: 500,
    date: '2026-06-15', // วันจันทร์ — mockData มีจ่ายยา 0002 จำนวน 200 วันนี้ และ 250+300+350=900 วันถัดๆ ไป
    lotno: 'LOT-EXC-1',
    dateexpire: '2028-06-01',
    excludeSameDayDispense: true
  }, TOKEN);
  const excInfoRes = await api('GET', '/api/stock/substock/drug/0002?startDate=2025-10-01&endDate=2026-09-30', null, TOKEN);
  const excHybrid = excInfoRes.data?.data?.hybridSummary || {};

  log('EXCLUDE SAME-DAY DISPENSE: ติ๊กไม่หักยอดจ่ายยาเก่าวันเบิก (2026-06-15) → นับ 200 เป็นยาเก่าเคาน์เตอร์ และตัด Lot ใหม่เฉพาะวันถัดไป (900)',
    excRecRes.status === 200 &&
    excTxRes.status === 200 &&
    excHybrid.firstSubstockDate === '2026-06-15' &&
    excHybrid.excludeFirstDayDispense === true &&
    excHybrid.dispensedBeforeTransfer === 200 &&
    excHybrid.dispensedFromCounter === 900,
    `firstDate=${excHybrid.firstSubstockDate}, excl=${excHybrid.excludeFirstDayDispense}, before=${excHybrid.dispensedBeforeTransfer}, fromCounter=${excHybrid.dispensedFromCounter}`
  );

  // ---------- 16k. LOT TRACE EXCLUDE SAME-DAY & STOCK HEALTH AUDIT ----------
  const excDispRes = await api('GET', '/api/stock/dispensing/0002?startDate=2025-10-01&endDate=2026-09-30', null, TOKEN);
  const excDispItems = excDispRes.data?.data?.items || [];
  const sameDayVisit = excDispItems.find(it => it.dispensedate === '2026-06-15');
  log('LOT TRACE EXCLUDE SAME-DAY: ประวัติจ่ายยาผู้ป่วยวันเบิก (2026-06-15) ติดป้ายเป็น PRE_TRANSFER_COUNTER',
    excDispRes.status === 200 &&
    excDispRes.data?.data?.substockSummary?.excludeFirstDayDispense === true &&
    Boolean(sameDayVisit) &&
    sameDayVisit.lotSource === 'PRE_TRANSFER_COUNTER',
    `sameDayLotSource=${sameDayVisit?.lotSource}, excl=${excDispRes.data?.data?.substockSummary?.excludeFirstDayDispense}`
  );

  const auditRes = await api('GET', '/api/stock/audit-health', null, TOKEN);
  const auditCats = auditRes.data?.data?.categories || {};
  const auditCounts = auditRes.data?.data?.summary?.counts || {};
  const hasAllAuditCats = ['jhcisOutliers', 'expiredWithStock', 'missingExpiry', 'dispensedExceedsStock', 'dispensedNoStock', 'substockAnomalies']
    .every(k => Array.isArray(auditCats[k]) && typeof auditCounts[k] === 'number');
  log('STOCK HEALTH AUDIT: GET /api/stock/audit-health ตอบกลับครบทั้ง 6 หมวด',
    auditRes.status === 200 && auditRes.data?.success === true && hasAllAuditCats,
    `status=${auditRes.status}, totalIssues=${auditRes.data?.data?.summary?.totalIssues}`
  );

  const auditXlsxRes = await fetch(`${BASE}/api/stock/audit-health/export-excel`, {
    headers: { Authorization: `Bearer ${TOKEN}` }
  });
  const auditXlsxBuf = Buffer.from(await auditXlsxRes.arrayBuffer());
  log('STOCK HEALTH AUDIT EXPORT: GET /api/stock/audit-health/export-excel ส่งไฟล์ .xlsx ถูกต้อง',
    auditXlsxRes.status === 200 && auditXlsxBuf.length > 100 && auditXlsxBuf[0] === 0x50 && auditXlsxBuf[1] === 0x4b,
    `status=${auditXlsxRes.status}, bytes=${auditXlsxBuf.length}`
  );

  // ---------- 16l. RECEIPT ITEM REASSIGN / DELETE + PWA DESKTOP APP ASSETS ----------
  const moveRecNo = 'REC-MOVE-001';
  const moveRecCreate = await api('POST', '/api/excel/import', {
    receiveno: moveRecNo,
    receivedate: today,
    supplier: 'รพ.สารภี',
    sourceType: 'manual',
    items: [
      { drugcode: '0002', drugname: 'Amoxicillin 500 mg capsule', lotno: 'LOT-MOV-1', dateexpire: '2028-06-25', amount: 50, costprice: 13 },
      { drugcode: '0003', drugname: 'Second Item Kept', lotno: 'LOT-KEEP-1', dateexpire: '2028-07-01', amount: 15, costprice: 5 }
    ]
  }, TOKEN);
  const ovBeforeMove = await api('GET', '/api/stock/overview?search=0001&startDate=2026-10-01&endDate=2027-09-30&drugTypeFilter=all&drugFlagFilter=all', null, TOKEN);
  const bal0001Before = (ovBeforeMove.data?.data?.items || []).find(i => i.drugcode === '0001')?.totalReceived || 0;

  const reassignRes = await api('PUT', `/api/excel/receipts/${encodeURIComponent(moveRecNo)}/items/0`, {
    drugcode: '0001',
    drugname: 'Paracetamol 500 mg tablet',
    lotno: 'LOT-MOV-1',
    dateexpire: '2028-06-25',
    amount: 50,
    costprice: 13
  }, TOKEN);
  const ovAfterMove = await api('GET', '/api/stock/overview?search=0001&startDate=2026-10-01&endDate=2027-09-30&drugTypeFilter=all&drugFlagFilter=all', null, TOKEN);
  const bal0001After = (ovAfterMove.data?.data?.items || []).find(i => i.drugcode === '0001')?.totalReceived || 0;
  log('RECEIPT ITEM REASSIGN: ย้ายแถวรับยา 0002 → 0001 (50 หน่วย) และยอดรับเข้า 0001 เพิ่มขึ้นจริง',
    moveRecCreate.status === 200 &&
    reassignRes.status === 200 &&
    reassignRes.data?.data?.item?.drugcode === '0001' &&
    bal0001After === bal0001Before + 50,
    `move=${reassignRes.status}, 0001_rec=${bal0001Before}->${bal0001After}`
  );

  const delFirstItemRes = await api('DELETE', `/api/excel/receipts/${encodeURIComponent(moveRecNo)}/items/0`, null, TOKEN);
  const delLastItemRes = await api('DELETE', `/api/excel/receipts/${encodeURIComponent(moveRecNo)}/items/0`, null, TOKEN);
  const recAfterRowDeletes = await api('GET', '/api/excel/receipts?limit=50', null, TOKEN);
  const moveStillExists = (recAfterRowDeletes.data?.data || []).some(r => r.receiveno === moveRecNo);
  log('RECEIPT ITEM DELETE: ลบทีละแถวได้ไม่กระทบแถวอื่น และลบใบอัตโนมัติเมื่อไม่เหลือรายการ',
    delFirstItemRes.status === 200 &&
    delFirstItemRes.data?.data?.remainingItems === 1 &&
    delFirstItemRes.data?.data?.receiptDeleted === false &&
    delLastItemRes.status === 200 &&
    delLastItemRes.data?.data?.remainingItems === 0 &&
    delLastItemRes.data?.data?.receiptDeleted === true &&
    !moveStillExists,
    `del1=${delFirstItemRes.status}(rem=${delFirstItemRes.data?.data?.remainingItems}), del2=${delLastItemRes.status}(recDel=${delLastItemRes.data?.data?.receiptDeleted}), exists=${moveStillExists}`
  );

  const manifestRes = await fetch(`${BASE}/manifest.json`);
  const manifestJson = manifestRes.ok ? await manifestRes.json() : {};
  const swRes = await fetch(`${BASE}/sw.js`);
  const swText = swRes.ok ? await swRes.text() : '';
  const iconRes = await fetch(`${BASE}/icons/icon-192.png`);
  const iconBuf = iconRes.ok ? Buffer.from(await iconRes.arrayBuffer()) : Buffer.alloc(0);
  const hasPngSig = iconBuf.length > 8 && iconBuf[0] === 0x89 && iconBuf[1] === 0x50 && iconBuf[2] === 0x4e && iconBuf[3] === 0x47;
  log('PWA DESKTOP APP: เสิร์ฟ manifest.json (standalone), sw.js และ icon-192.png ถูกต้อง',
    manifestRes.status === 200 &&
    manifestJson.display === 'standalone' &&
    swRes.status === 200 &&
    swText.includes('notificationclick') &&
    iconRes.status === 200 &&
    hasPngSig,
    `manifest=${manifestRes.status}(${manifestJson.display}), sw=${swRes.status}, icon=${iconRes.status}(${iconBuf.length}B)`
  );


  // ---------- 3b. ช่องโหว่ที่เคยถูกแทรกและถูกลบออก (regression guard) ----------
  const unlockAttempt = await api('POST', '/api/auth/unlock', { username: 'admin' });
  log('endpoint unlock (กัน brute-force bypass) ถูกลบแล้ว → 404', unlockAttempt.status === 404, `status=${unlockAttempt.status}`);

  const setupStatus = await api('GET', '/api/setup/status');
  log('setup/status (public) ตอบได้', setupStatus.status === 200 && setupStatus.data.success === true);
  log('setup: demo mode = ต้องตั้งค่าได้ (setupNeeded)', setupStatus.data.setupNeeded === true, `mode=${setupStatus.data.mode}`);

  const publicUpdateStatus = await api('GET', '/api/setup/update-status');
  log('setup/update-status (public) ตอบได้พร้อมเวอร์ชันปัจจุบัน/installPath/isLocal',
    publicUpdateStatus.status === 200 &&
    publicUpdateStatus.data?.success === true &&
    Boolean(publicUpdateStatus.data?.currentVersion) &&
    Boolean(publicUpdateStatus.data?.installPath) &&
    publicUpdateStatus.data?.isLocal === true &&
    Boolean(publicUpdateStatus.data?.repo),
    `ver=${publicUpdateStatus.data?.currentVersion}, hasUpdate=${publicUpdateStatus.data?.hasUpdate}, local=${publicUpdateStatus.data?.isLocal}`
  );

  const pubProgRes = await api('GET', '/api/setup/update-progress');
  log('setup/update-progress (public) ตอบได้พร้อม percent (0-100)',
    pubProgRes.status === 200 &&
    pubProgRes.data?.success === true &&
    typeof pubProgRes.data?.percent === 'number',
    `state=${pubProgRes.data?.state}, percent=${pubProgRes.data?.percent}`
  );

  const badRepoRes = await api('POST', '/api/setup/update-config', { updateRepo: 'not a valid repo!!' });
  const goodCfgRes = await api('POST', '/api/setup/update-config', { autoUpdateOnLaunch: true });
  log('setup/update-config กัน repo ผิดรูปแบบ (400) และบันทึก autoUpdateOnLaunch ได้ (200)',
    badRepoRes.status === 400 && goodCfgRes.status === 200 && goodCfgRes.data?.autoUpdateOnLaunch === true,
    `bad=${badRepoRes.status}, good=${goodCfgRes.status}`
  );

  const updateProgressRes = await api('GET', '/api/settings/update/progress', null, TOKEN);
  log('settings/update/progress ตอบได้พร้อม state และ percent (0-100)',
    updateProgressRes.status === 200 &&
    updateProgressRes.data?.success === true &&
    typeof updateProgressRes.data?.state === 'string' &&
    typeof updateProgressRes.data?.percent === 'number' &&
    updateProgressRes.data.percent >= 0 &&
    updateProgressRes.data.percent <= 100,
    `state=${updateProgressRes.data?.state}, percent=${updateProgressRes.data?.percent}`
  );

  // ---------- 15. DUAL-DATABASE MIRROR (SQLite backup/drugstore.db + MySQL drugstore_data SQL Dump) ----------
  const dualStatusRes = await api('GET', '/api/settings/dual-db/status', null, TOKEN);
  const dualTables = dualStatusRes.data?.tables || [];
  const tblReceipts = dualTables.find(t => t.table === 'ds_receipts');
  const tblCounts = dualTables.find(t => t.table === 'ds_stock_counts');
  const tblAdj = dualTables.find(t => t.table === 'ds_adjustments');
  log('DUAL-DB SQLITE MIRROR: สร้าง drugstore.db ครบ 11 ตารางพร้อมข้อมูลจริง',
    dualStatusRes.status === 200 &&
    dualStatusRes.data?.sqlite?.available === true &&
    dualStatusRes.data?.sqlite?.exists === true &&
    dualTables.length === 11 &&
    (tblReceipts?.sqliteCount || 0) >= 1 &&
    (tblCounts?.sqliteCount || 0) >= 1 &&
    (tblAdj?.sqliteCount || 0) >= 1,
    `tables=${dualTables.length}, rec=${tblReceipts?.sqliteCount}, cnt=${tblCounts?.sqliteCount}, adj=${tblAdj?.sqliteCount}`
  );

  const bundleRes = await api('POST', '/api/settings/dual-db/folder-backup', {}, TOKEN);
  const bundleFiles = bundleRes.data?.files || [];
  const sqlFileObj = bundleFiles.find(f => f.kind === 'sql');
  const dbFileObj = bundleFiles.find(f => f.kind === 'db');
  const txtFileObj = bundleFiles.find(f => f.kind === 'manifest');
  let sqlContent = '';
  let sqlDownloadStatus = 0;
  if (sqlFileObj) {
    const sqlDl = await fetch(`${BASE}/api/settings/dual-db/folder-file?folder=Manual&name=${encodeURIComponent(sqlFileObj.name)}`, {
      headers: { Authorization: `Bearer ${TOKEN}` }
    });
    sqlDownloadStatus = sqlDl.status;
    sqlContent = await sqlDl.text();
  }
  const travRes = await fetch(`${BASE}/api/settings/dual-db/folder-file?folder=Manual&name=${encodeURIComponent('../config.json')}`, {
    headers: { Authorization: `Bearer ${TOKEN}` }
  });
  log('DUAL-DB FOLDER BACKUP & SQL DUMP: สร้าง .db + .sql + FILE_LIST และกัน path traversal',
    bundleRes.status === 200 &&
    Boolean(dbFileObj) && Boolean(sqlFileObj) && Boolean(txtFileObj) &&
    sqlDownloadStatus === 200 &&
    sqlContent.includes('CREATE DATABASE IF NOT EXISTS `drugstore_data`') &&
    sqlContent.includes('INSERT INTO `ds_receipts`') &&
    travRes.status === 404,
    `files=${bundleFiles.length}, sqlStatus=${sqlDownloadStatus}, trav=${travRes.status}`
  );

  // Unit test lossless SQLite -> JSON hydration / SQL dump on isolated test dir only
  process.env.JHCIS_DATA_DIR = DATA_DIR;
  process.env.JHCIS_CONFIG_FILE = CONFIG_TEST;
  const dualDbSvc = require('../backend/src/services/dualDbSyncService');
  const origDbPath = dualStatusRes.data?.sqlite?.dbPath;
  const tmpSqlPath = path.join(DATA_DIR, 'test_dump.sql');
  const dumpRes = await dualDbSvc.exportDrugstoreSqlDump(tmpSqlPath, { dbPath: origDbPath });
  log('DUAL-DB SQL DUMP EXPORT: สร้างไฟล์ .sql จาก SQLite โดยตรงได้จริง',
    dumpRes.success === true && dumpRes.totalRows >= 3 && fs.existsSync(tmpSqlPath),
    `source=${dumpRes.source}, rows=${dumpRes.totalRows}, bytes=${dumpRes.sizeBytes}`
  );

  // complete ด้วย host ที่เชื่อมไม่ได้ (config แยกของเทส) → 502 บันทึกแต่เชื่อมไม่ได้
  const setupTry = await api('POST', '/api/setup/complete', { host: '10.255.255.1', port: 3333, user: 'root', password: 'x', database: 'jhcisdb' }, null);
  log('setup/complete เชื่อมไม่สำเร็จ → 502 (บันทึกไว้แก้ซ้ำได้)', setupTry.status === 502, `status=${setupTry.status}`);

  const setupStatus2 = await api('GET', '/api/setup/status');
  log('setup: หลังบันทึก host ใหม่ = live_unavailable แต่ยังแก้ต่อได้', setupStatus2.data.mode === 'live_unavailable' && setupStatus2.data.setupNeeded === true, `mode=${setupStatus2.data.mode}`);

  // สรุป
  await stopServer();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });

  const failed = results.filter(r => !r.pass);
  console.log('\n=======================================================');
  console.log(`  ผลทดสอบ: ${results.length - failed.length}/${results.length} ผ่าน`);
  if (failed.length > 0) {
    failed.forEach(f => console.log(`  ❌ ${f.name} ${f.detail}`));
    process.exit(1);
  } else {
    console.log('  ทุกเคสผ่าน ✅');
  }
}

run().catch(err => {
  console.error('TEST RUNNER ERROR:', err.message);
  stopServer().then(() => process.exit(1));
});
