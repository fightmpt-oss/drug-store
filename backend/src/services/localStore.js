// localStore.js — ฐานข้อมูลของระบบคลังยา (แยกจาก jhcisdb 100%)
// เก็บ: ใบรับยาจาก Excel, รายการปรับปรุงยอด, ผลตรวจนับสต็อก, ค่าตั้งต่อยา, session ผู้ใช้
// jhcisdb ถูก "อ่านอย่างเดียว" เท่านั้น — ทุกการบันทึกของระบบอยู่ที่นี่

const { JsonStore, appendAudit } = require('./storage');
const crypto = require('crypto');

function notifyDualDb(scope, propagateDeletes = false) {
  try {
    require('./dualDbSyncService').triggerDualDbSync(scope, { propagateDeletes });
  } catch (e) {}
}

// ---------- Stores ----------
const receiptsStore = new JsonStore('receipts', []);        // ใบรับยาจาก รพ.แม่ข่าย (Excel)
const adjustmentsStore = new JsonStore('adjustments', []);  // ปรับปรุง/ตัดจำหน่าย/โอนย้าย/คืนยา
const countsStore = new JsonStore('stock_counts', {});      // ผลตรวจนับยอดยกมา (ย้ายจาก initial_stock.json)
const countsAuditStore = new JsonStore('stock_counts_audit', []);
const drugSettingsStore = new JsonStore('drug_settings', {}); // เกณฑ์ต่ำสุด/สูงสุด, conversion factor ต่อยา
const substockTransfersStore = new JsonStore('substock_transfers', []); // การเบิกยาจากคลังยาในไปจุดจ่ายยาเคาน์เตอร์ (QR Scan)
const fiscalYearsStore = new JsonStore('fiscal_years', { activeFy: null, years: {} }); // ข้อมูลปีงบประมาณและยอดยกมาที่ปิดงวดแล้ว

// ---------- Migration: initial_stock.json เดิม → stock_counts.json ----------
function migrateLegacyInitialStock() {
  const legacyFile = require('path').join(__dirname, '../data/initial_stock.json');
  const fs = require('fs');
  if (!fs.existsSync(legacyFile)) return;
  const counts = countsStore.get();
  if (counts && Object.keys(counts).length > 0) return; // มีข้อมูลแล้ว ไม่ต้อง migrate
  try {
    const legacy = JSON.parse(fs.readFileSync(legacyFile, 'utf8'));
    if (legacy && Object.keys(legacy).length > 0) {
      Object.keys(legacy).forEach(code => {
        const item = legacy[code];
        let lots = item.lots;
        if (!Array.isArray(lots) || lots.length === 0) {
          if (item.amount > 0 || item.lotno || item.dateexpire) {
            lots = [{ lotno: item.lotno || 'LOT-AUTO', dateexpire: item.dateexpire || '', amount: Number(item.amount) || 0, costprice: Number(item.costprice) || 0, remark: '' }];
          } else {
            lots = [];
          }
        }
        counts[code] = {
          drugcode: code,
          drugname: item.drugname || '',
          lots,
          totalAmount: lots.reduce((s, l) => s + (Number(l.amount) || 0), 0),
          countDate: item.countDate || new Date().toISOString().slice(0, 10),
          countedBy: item.countedBy || 'ย้ายจาก initial_stock.json',
          remark: item.remark || 'ย้ายข้อมูลจากระบบเดิม',
          updatedAt: item.updatedAt || new Date().toISOString()
        };
      });
      countsStore.set(counts);
      console.log(`[MIGRATE] ✅ ย้ายผลตรวจนับเดิม ${Object.keys(legacy).length} รายการ → data/localdb/stock_counts.json`);
    }
  } catch (e) {
    console.error('[MIGRATE] legacy initial_stock.json error:', e.message);
  }
}
migrateLegacyInitialStock();

// ---------- ใบรับยา (Receipts) ----------
function normalizeReceiptItem(it, idx) {
  const packSize = Number(it.packSize) > 0 ? Number(it.packSize) : null;
  const unitType = it.unitType === 'pack' && packSize ? 'pack' : 'dispense';
  return {
    line: idx + 1,
    drugcode: String(it.drugcode || '').trim(),
    drugname: String(it.drugname || '').trim(),
    hosdrugcode: String(it.hosdrugcode || '').trim(),
    tmtid: String(it.tmtid || '').trim(),
    lotno: String(it.lotno || '').trim(),
    dateexpire: it.dateexpire && String(it.dateexpire).trim() !== '' ? String(it.dateexpire).trim() : null, // ห้ามสมมุติวันหมดอายุ
    amount: Math.max(0, Number(it.amount) || 0),
    unitType,           // 'dispense' = หน่วยจ่ายจริง | 'pack' = หน่วยบรรจุ
    packSize,           // จำนวนหน่วยจ่ายต่อ 1 หน่วยบรรจุ (ข้อมูลอ้างอิง)
    issuedQty: Number(it.issuedQty) > 0 ? Number(it.issuedQty) : null,
    countByPack: Boolean(it.countByPack),
    isLocalOnly: Boolean(it.isLocalOnly),
    localUnit: String(it.localUnit || '').trim(),
    isDualUnit: Boolean(it.isDualUnit),
    conversionFactor: Number(it.conversionFactor) > 1 ? Number(it.conversionFactor) : 1,
    mainStoreUnit: String(it.mainStoreUnit || '').trim(),
    counterUnit: String(it.counterUnit || '').trim(),
    costprice: Math.max(0, Number(it.costprice) || 0),
    matchType: it.matchType || '',
    confidence: Number(it.confidence) || 0
  };
}

// หน่วยจ่ายจริง (dispense-equivalent) ของรายการรับเข้า
function itemDispenseUnits(item) {
  if (!item) return 0;
  const amt = Number(item.amount) || 0;
  if (item.unitType === 'pack' && Number(item.packSize) > 0) return amt * Number(item.packSize);
  return amt;
}

async function saveReceipt({ receiveno, receivedate, supplier, receiver, items, note, sourceFile, sourceType }) {
  const cleanNo = String(receiveno || '').trim();
  const duplicates = findReceipts({ receiveno: cleanNo });
  if (cleanNo && duplicates.length > 0) {
    const err = new Error(`เลขที่ใบรับ "${cleanNo}" มีในระบบแล้ว (บันทึกเมื่อ ${duplicates[0].receivedate} โดย ${duplicates[0].receiver}) — ห้ามบันทึกซ้ำ`);
    err.code = 'DUPLICATE_RECEIVE_NO';
    err.status = 409;
    throw err;
  }
  const finalNo = cleanNo || `REC-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  const receipt = {
    receiveno: finalNo,
    receivedate: receivedate || new Date().toISOString().slice(0, 10),
    supplier: supplier || '',
    receiver: receiver || '',
    note: note || '',
    sourceFile: sourceFile || '',
    sourceType: sourceType || 'excel',
    createdBy: '',
    createdAt: new Date().toISOString(),
    items: (items || []).map(normalizeReceiptItem).filter(it => it.drugcode && it.amount >= 0)
  };
  if (receipt.items.length === 0) {
    const err = new Error('ไม่พบรายการยาที่มีรหัสยาถูกต้อง');
    err.code = 'EMPTY_ITEMS';
    err.status = 400;
    throw err;
  }

  const savedReceipt = await receiptsStore.update(all => {
    all.unshift(receipt);
    appendAudit('receipts_audit', { ts: new Date().toISOString(), action: 'CREATE_RECEIPT', receiveno: receipt.receiveno, items: receipt.items.length, receivedate: receipt.receivedate, supplier: receipt.supplier });
    return receipt;
  });

  try {
    const backupService = require('./backupService');
    backupService.backupReceipts(`นำเข้าใบรับยา: ${receipt.receiveno}`, receipt.receiver || 'system');
  } catch (e) {}
  notifyDualDb('receipts', false);

  return savedReceipt;
}

function findReceipts({ receiveno, drugcode, startDate, endDate } = {}) {
  const all = receiptsStore.get();
  return all.filter(r => {
    if (receiveno && r.receiveno !== receiveno) return false;
    if (startDate && r.receivedate < startDate) return false;
    if (endDate && r.receivedate > endDate) return false;
    if (drugcode && !r.items.some(it => it.drugcode === drugcode)) return false;
    return true;
  });
}

function listReceipts(limit = 100) {
  return receiptsStore.get().slice(0, Math.max(1, Math.min(1000, Number(limit) || 100)));
}

async function updateReceiptItem(receiveno, itemIndex, patch = {}, actor = 'system') {
  const cleanNo = String(receiveno || '').trim();
  const idx = Number(itemIndex);
  if (!cleanNo) {
    const err = new Error('กรุณาระบุเลขที่ใบรับยา');
    err.status = 400;
    throw err;
  }
  if (!Number.isInteger(idx) || idx < 0) {
    const err = new Error('ลำดับรายการยาไม่ถูกต้อง');
    err.status = 400;
    throw err;
  }

  const updated = await receiptsStore.update(all => {
    const receipt = all.find(r => r.receiveno === cleanNo);
    if (!receipt) {
      const err = new Error(`ไม่พบใบรับยาเลขที่ "${cleanNo}"`);
      err.status = 404;
      throw err;
    }
    if (!Array.isArray(receipt.items) || idx >= receipt.items.length) {
      const err = new Error(`ไม่พบรายการยาที่ลำดับ ${idx + 1} ในใบรับ "${cleanNo}"`);
      err.status = 404;
      throw err;
    }

    const item = receipt.items[idx];
    const before = {
      drugcode: item.drugcode,
      drugname: item.drugname,
      lotno: item.lotno,
      dateexpire: item.dateexpire,
      amount: item.amount,
      costprice: item.costprice
    };

    if (patch.drugcode !== undefined && String(patch.drugcode).trim() !== '') {
      item.drugcode = String(patch.drugcode).trim();
    }
    if (patch.lotno !== undefined) {
      item.lotno = String(patch.lotno || '').trim();
    }
    if (patch.dateexpire !== undefined) {
      const exp = String(patch.dateexpire || '').trim();
      item.dateexpire = exp !== '' ? exp : null;
    }
    if (patch.amount !== undefined && Number.isFinite(Number(patch.amount))) {
      item.amount = Math.max(0, Number(patch.amount));
    }
    if (patch.costprice !== undefined && Number.isFinite(Number(patch.costprice))) {
      item.costprice = Math.max(0, Number(patch.costprice));
    }
    if (patch.drugname !== undefined && String(patch.drugname || '').trim() !== '') {
      item.drugname = String(patch.drugname).trim();
    }

    receipt.updatedBy = actor || 'system';
    receipt.updatedAt = new Date().toISOString();

    const after = {
      drugcode: item.drugcode,
      drugname: item.drugname,
      lotno: item.lotno,
      dateexpire: item.dateexpire,
      amount: item.amount,
      costprice: item.costprice
    };

    appendAudit('receipts_audit', {
      ts: receipt.updatedAt,
      action: 'UPDATE_RECEIPT_ITEM',
      receiveno: cleanNo,
      itemIndex: idx,
      drugcode: item.drugcode,
      before,
      after,
      by: receipt.updatedBy
    });

    return { receipt, item, itemIndex: idx };
  });

  try {
    const backupService = require('./backupService');
    backupService.backupReceipts(`แก้ไขรายการใบรับยา: ${cleanNo} (${updated.item.drugcode})`, actor || 'system');
  } catch (e) {}
  notifyDualDb('receipts', false);

  return updated;
}

async function deleteReceiptItem(receiveno, itemIndex, actor = 'system') {
  const cleanNo = String(receiveno || '').trim();
  const idx = Number(itemIndex);
  if (!cleanNo) {
    const err = new Error('กรุณาระบุเลขที่ใบรับยา');
    err.status = 400;
    throw err;
  }
  if (!Number.isInteger(idx) || idx < 0) {
    const err = new Error('ลำดับรายการยาไม่ถูกต้อง');
    err.status = 400;
    throw err;
  }

  const result = await receiptsStore.update(all => {
    const rIdx = all.findIndex(r => r.receiveno === cleanNo);
    if (rIdx === -1) {
      const err = new Error(`ไม่พบใบรับยาเลขที่ "${cleanNo}"`);
      err.status = 404;
      throw err;
    }
    const receipt = all[rIdx];
    if (!Array.isArray(receipt.items) || idx >= receipt.items.length) {
      const err = new Error(`ไม่พบรายการยาที่ลำดับ ${idx + 1} ในใบรับ "${cleanNo}"`);
      err.status = 404;
      throw err;
    }

    const [removedItem] = receipt.items.splice(idx, 1);
    const ts = new Date().toISOString();
    receipt.updatedBy = actor || 'system';
    receipt.updatedAt = ts;

    let receiptDeleted = false;
    if (receipt.items.length === 0) {
      all.splice(rIdx, 1);
      receiptDeleted = true;
    }

    appendAudit('receipts_audit', {
      ts,
      action: 'DELETE_RECEIPT_ITEM',
      receiveno: cleanNo,
      itemIndex: idx,
      removedItem,
      receiptDeleted,
      by: actor || 'system'
    });

    return {
      receiveno: cleanNo,
      removedItem,
      remainingItems: receipt.items.length,
      receiptDeleted
    };
  });

  try {
    const backupService = require('./backupService');
    backupService.backupReceipts(
      `ลบรายการใบรับยา: ${cleanNo} (${result.removedItem?.drugcode || ''})`,
      actor || 'system'
    );
  } catch (e) {}
  notifyDualDb('receipts', true);

  return result;
}

async function deleteReceipt(receiveno, actor = 'system') {
  const cleanNo = String(receiveno || '').trim();
  if (!cleanNo) return false;

  const removed = await receiptsStore.update(all => {
    const idx = all.findIndex(r => r.receiveno === cleanNo);
    if (idx === -1) return null;
    const [target] = all.splice(idx, 1);
    appendAudit('receipts_audit', {
      ts: new Date().toISOString(),
      action: 'DELETE_RECEIPT',
      receiveno: cleanNo,
      receivedate: target.receivedate,
      items: Array.isArray(target.items) ? target.items.length : 0,
      by: actor || 'system'
    });
    return target;
  });

  if (!removed) return false;

  try {
    const backupService = require('./backupService');
    backupService.backupReceipts(`ลบใบรับยา: ${cleanNo}`, actor || 'system');
  } catch (e) {}
  notifyDualDb('receipts', true);

  return removed;
}

// ---------- รายการปรับปรุง (Adjustments: ปรับปรุง/ตัดจำหน่าย/โอน/คืน) ----------
const ADJUST_CATEGORIES = {
  DESTROY_EXPIRED: { label: 'ตัดจำหน่ายยาหมดอายุ', direction: 'out' },
  DESTROY_DAMAGED: { label: 'ตัดจำหน่ายยาชำรุด', direction: 'out' },
  ADJUST_IN: { label: 'ปรับปรุงเพิ่ม (พบเกิน)', direction: 'in' },
  ADJUST_OUT: { label: 'ปรับปรุงลด (ตรวจพบขาด)', direction: 'out' },
  TRANSFER_IN: { label: 'โอนเข้าจากหน่วยงานอื่น', direction: 'in' },
  TRANSFER_OUT: { label: 'โอนออกให้หน่วยงานอื่น', direction: 'out' },
  RETURN_TO_HOSPITAL: { label: 'คืนยา รพ.แม่ข่าย', direction: 'out' },
  RETURN_FROM_PATIENT: { label: 'รับคืนจากผู้ป่วย', direction: 'in' }
};

function saveAdjustment({ drugcode, drugname, category, quantity, lotno, dateexpire, docNo, reason, date }) {
  const cat = ADJUST_CATEGORIES[category];
  if (!cat) {
    const err = new Error(`ประเภทรายการปรับปรุงไม่ถูกต้อง (ต้องเป็น: ${Object.keys(ADJUST_CATEGORIES).join(', ')})`);
    err.status = 400;
    throw err;
  }
  if (!drugcode) { const err = new Error('กรุณาระบุรหัสยา'); err.status = 400; throw err; }
  const qty = Math.abs(Number(quantity) || 0);
  if (qty <= 0) { const err = new Error('จำนวนต้องมากกว่า 0'); err.status = 400; throw err; }

  const entry = {
    id: crypto.randomUUID(),
    drugcode: String(drugcode).trim(),
    drugname: drugname || '',
    category,
    categoryLabel: cat.label,
    direction: cat.direction,
    quantity: qty,
    lotno: lotno ? String(lotno).trim() : '',
    dateexpire: dateexpire ? String(dateexpire).trim() : null,
    docNo: docNo ? String(docNo).trim() : '',
    reason: reason || '',
    date: date || new Date().toISOString().slice(0, 10),
    createdBy: '',
    createdAt: new Date().toISOString()
  };
  const savedAdj = adjustmentsStore.update(all => {
    all.unshift(entry);
    appendAudit('adjustments_audit', { ts: entry.createdAt, action: 'ADJUSTMENT', drugcode: entry.drugcode, category, qty, by: entry.createdBy, reason: entry.reason });
    return entry;
  });
  notifyDualDb('adjustments', false);
  return savedAdj;
}

function listAdjustments({ drugcode, startDate, endDate } = {}) {
  const all = adjustmentsStore.get();
  return all.filter(a => {
    if (drugcode && a.drugcode !== drugcode) return false;
    if (startDate && a.date < startDate) return false;
    if (endDate && a.date > endDate) return false;
    return true;
  });
}

// ---------- ผลตรวจนับยอดยกมา (Stock Counts) ----------
function normalizeLots(lots, fallbackAmount, fallbackLotno, fallbackExp, fallbackCost) {
  let validLots = [];
  if (Array.isArray(lots) && lots.length > 0) {
    validLots = lots.map((l, idx) => ({
      lotno: l.lotno ? String(l.lotno).trim() : `LOT-${idx + 1}`,
      dateexpire: l.dateexpire ? String(l.dateexpire).trim() : '',
      amount: Math.max(0, Number(l.amount) || 0),
      costprice: l.costprice !== undefined && l.costprice !== '' ? (Number(l.costprice) || 0) : (Number(fallbackCost) || 0),
      remark: l.remark ? String(l.remark).trim() : ''
    })).filter(l => l.amount > 0 || l.lotno);
  } else {
    const numAmount = Math.max(0, Number(fallbackAmount) || 0);
    validLots = [{
      lotno: fallbackLotno ? String(fallbackLotno).trim() : 'LOT-AUTO',
      dateexpire: fallbackExp ? String(fallbackExp).trim() : '',
      amount: numAmount,
      costprice: Number(fallbackCost) || 0,
      remark: ''
    }];
  }
  return validLots;
}

async function saveStockCount({ drugcode, drugname, amount, lotno, dateexpire, costprice, countDate, countedBy, remark, lots }, actor) {
  if (!drugcode) { const err = new Error('กรุณาระบุรหัสยา'); err.status = 400; throw err; }
  const code = String(drugcode).trim();
  const validLots = normalizeLots(lots, amount, lotno, dateexpire, costprice);
  const totalAmount = validLots.reduce((s, l) => s + (Number(l.amount) || 0), 0);

  const updatedCount = await countsStore.update(all => {
    const previous = all[code] || null;
    all[code] = {
      drugcode: code,
      drugname: drugname || (previous && previous.drugname) || '',
      lots: validLots,
      totalAmount,
      countDate: countDate || (previous && previous.countDate) || new Date().toISOString().slice(0, 10),
      countedBy: countedBy || (previous && previous.countedBy) || 'เจ้าหน้าที่คลังยา',
      remark: remark !== undefined ? remark : ((previous && previous.remark) || ''),
      updatedBy: actor || 'เจ้าหน้าที่คลังยา',
      updatedAt: new Date().toISOString()
    };
    // Audit trail การแก้ยอดนับ (เก็บ old → new เสมอ)
    countsAuditStore.update(history => {
      history.push({
        ts: all[code].updatedAt,
        by: all[code].updatedBy,
        drugcode: code,
        oldTotal: previous ? previous.totalAmount : null,
        newTotal: totalAmount,
        oldCountDate: previous ? previous.countDate : null,
        newCountDate: all[code].countDate
      });
      if (history.length > 5000) history.splice(0, history.length - 5000);
      return history;
    });
    return all[code];
  });

  try {
    const backupService = require('./backupService');
    backupService.backupStockCounts(`บันทึกผลตรวจนับยา: ${code} (${totalAmount})`, actor || 'system');
  } catch (e) {}
  notifyDualDb('stock_counts', false);
  notifyDualDb('stock_counts_audit', false);

  return updatedCount;
}

async function saveStockCountsBatch(items, actor) {
  if (!Array.isArray(items)) { const err = new Error('รูปแบบข้อมูลไม่ถูกต้อง'); err.status = 400; throw err; }
  const now = new Date().toISOString();
  const user = actor || 'เจ้าหน้าที่คลังยา';
  let saved = 0;
  const auditEntries = [];

  await countsStore.update(all => {
    items.forEach(it => {
      if (!it.drugcode) return;
      const code = String(it.drugcode).trim();
      const validLots = normalizeLots(it.lots, it.amount, it.lotno, it.dateexpire, it.costprice);
      const totalAmount = validLots.reduce((s, l) => s + (Number(l.amount) || 0), 0);
      const previous = all[code] || null;

      all[code] = {
        drugcode: code,
        drugname: it.drugname || (previous && previous.drugname) || '',
        lots: validLots,
        totalAmount,
        countDate: it.countDate || (previous && previous.countDate) || now.slice(0, 10),
        countedBy: it.countedBy || (previous && previous.countedBy) || user,
        remark: it.remark !== undefined ? it.remark : ((previous && previous.remark) || ''),
        updatedBy: user,
        updatedAt: now
      };

      auditEntries.push({
        ts: now,
        by: user,
        drugcode: code,
        oldTotal: previous ? previous.totalAmount : null,
        newTotal: totalAmount,
        oldCountDate: previous ? previous.countDate : null,
        newCountDate: all[code].countDate
      });
      saved++;
    });
    return all;
  });

  if (auditEntries.length > 0) {
    await countsAuditStore.update(history => {
      history.push(...auditEntries);
      if (history.length > 5000) history.splice(0, history.length - 5000);
      return history;
    });
  }

  try {
    const backupService = require('./backupService');
    backupService.backupStockCounts(`บันทึกตรวจนับยอดยกมาแบบกลุ่ม (${saved} รายการ)`, user);
  } catch (e) {}
  notifyDualDb('stock_counts', false);
  notifyDualDb('stock_counts_audit', false);

  return { savedCount: saved, totalItems: items.length };
}

function getStockCounts() { return countsStore.get(); }
function getStockCount(drugcode) { return countsStore.get()[String(drugcode).trim()] || null; }
function getCountAudit(limit = 200) { return countsAuditStore.get().slice(-limit).reverse(); }

function deleteStockCount(drugcode, actor) {
  const res = countsStore.update(all => {
    if (!all[drugcode]) return false;
    const old = all[drugcode];
    delete all[drugcode];
    countsAuditStore.update(h => { h.push({ ts: new Date().toISOString(), by: actor || '-', drugcode, action: 'DELETE', oldTotal: old.totalAmount }); return h; });
    return true;
  });
  if (res) {
    notifyDualDb('stock_counts', true);
    notifyDualDb('stock_counts_audit', false);
  }
  return res;
}

function resetStockCounts(actor) {
  const res = countsStore.update(all => {
    const keys = Object.keys(all);
    const affectedItems = keys.length;
    keys.forEach(k => delete all[k]);
    countsAuditStore.update(h => {
      h.push({ ts: new Date().toISOString(), by: actor || '-', action: 'RESET_ALL', affectedItems });
      if (h.length > 5000) h.splice(0, h.length - 5000);
      return h;
    });
    return { affectedItems };
  });
  notifyDualDb('stock_counts', true);
  notifyDualDb('stock_counts_audit', false);
  return res;
}

// ---------- ค่าตั้งต่อยา (เกณฑ์ต่ำสุด/สูงสุด, conversion) ----------
function getDrugSettings(drugcode) { return drugSettingsStore.get()[String(drugcode).trim()] || null; }
async function setDrugSettings(drugcode, patch, actor) {
  if (!drugcode) { const err = new Error('กรุณาระบุรหัสยา'); err.status = 400; throw err; }
  const code = String(drugcode).trim();
  const updated = await drugSettingsStore.update(all => {
    const prev = all[code] || {};
    all[code] = {
      ...prev,
      ...patch,
      drugcode: code,
      updatedBy: actor || '-',
      updatedAt: new Date().toISOString()
    };
    return all[code];
  });

  try {
    const backupService = require('./backupService');
    backupService.backupDrugSettings(`ตั้งค่ายาเฉพาะ: ${code}`, actor || 'system');
  } catch (e) {}
  notifyDualDb('drug_settings', false);

  return updated;
}

// ---------- การเบิกยาจากคลังยาในไปจุดจ่ายยาเคาน์เตอร์ (Sub-stock Transfers via QR Scan) ----------
async function saveSubstockTransfer({ drugcode, drugname, hosdrugcode, hospitalDrugName, lotno, dateexpire, amount, conversionFactor, counterYield, mainStoreUnit, counterUnit, date, note, excludeSameDayDispense }, actor) {
  if (!drugcode) { const err = new Error('กรุณาระบุรหัสยา'); err.status = 400; throw err; }
  const qty = Math.abs(Number(amount) || 0);
  if (qty <= 0) { const err = new Error('จำนวนที่เบิกต้องมากกว่า 0'); err.status = 400; throw err; }

  const today = new Date().toISOString().slice(0, 10);
  const dateCompact = (date || today).replace(/-/g, '');
  const randSuffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  const factor = Number(conversionFactor) > 1 ? Number(conversionFactor) : 1;
  const yieldQty = Number(counterYield) || (qty * factor);

  const entry = {
    id: crypto.randomUUID(),
    transferNo: `SUB-${dateCompact}-${randSuffix}`,
    date: date || today,
    time: new Date().toTimeString().slice(0, 8),
    drugcode: String(drugcode).trim(),
    drugname: drugname || '',
    hosdrugcode: hosdrugcode ? String(hosdrugcode).trim() : '',
    hospitalDrugName: hospitalDrugName ? String(hospitalDrugName).trim() : '',
    lotno: lotno ? String(lotno).trim() : 'N/A',
    dateexpire: dateexpire && String(dateexpire).trim() !== '' && dateexpire !== 'ไม่ระบุ' ? String(dateexpire).trim() : null,
    amount: qty,
    conversionFactor: factor,
    counterYield: yieldQty,
    mainStoreUnit: mainStoreUnit || '',
    counterUnit: counterUnit || '',
    dispensedBy: actor || 'เจ้าหน้าที่ห้องยา',
    note: note || 'เบิกยาจากคลังยาในไปจุดจ่ายยาหน้าเคาน์เตอร์',
    excludeSameDayDispense: Boolean(excludeSameDayDispense),
    createdAt: new Date().toISOString()
  };

  const savedEntry = await substockTransfersStore.update(all => {
    all.unshift(entry);
    appendAudit('substock_audit', {
      ts: entry.createdAt,
      action: 'SUBSTOCK_TRANSFER',
      transferNo: entry.transferNo,
      drugcode: entry.drugcode,
      lotno: entry.lotno,
      amount: entry.amount,
      by: entry.dispensedBy
    });
    return entry;
  });

  try {
    const backupService = require('./backupService');
    backupService.backupSubstockTransfers(`เบิกยาคลังใน: ${entry.drugcode} (${entry.amount})`, entry.dispensedBy);
  } catch (e) {}
  notifyDualDb('substock_transfers', false);

  return savedEntry;
}

function listSubstockTransfers({ drugcode, startDate, endDate, limit } = {}) {
  const all = substockTransfersStore.get();
  const filtered = all
    .filter(t => {
      if (drugcode && t.drugcode !== String(drugcode).trim()) return false;
      if (startDate && t.date < startDate) return false;
      if (endDate && t.date > endDate) return false;
      return true;
    })
    .slice()
    .sort((a, b) => {
      const da = String(a.date || '');
      const db = String(b.date || '');
      if (da !== db) return db.localeCompare(da);
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
  if (limit && Number(limit) > 0) {
    return filtered.slice(0, Number(limit));
  }
  return filtered;
}

async function deleteSubstockTransfer(id, actor) {
  const ok = await substockTransfersStore.update(all => {
    const idx = all.findIndex(t => t.id === id || t.transferNo === id);
    if (idx < 0) return false;
    const removed = all[idx];
    all.splice(idx, 1);
    appendAudit('substock_audit', {
      ts: new Date().toISOString(),
      action: 'DELETE_SUBSTOCK_TRANSFER',
      transferNo: removed.transferNo,
      drugcode: removed.drugcode,
      amount: removed.amount,
      by: actor || '-'
    });
    return true;
  });

  if (ok) {
    try {
      const backupService = require('./backupService');
      backupService.backupSubstockTransfers(`ยกเลิกรายการเบิกคลังใน: ${id}`, actor || 'system');
    } catch (e) {}
    notifyDualDb('substock_transfers', true);
  }

  return ok;
}

/**
 * ปิด/ทิ้งขวดยาที่เปิดใช้ร่วมหลายราย (Floor Stock / Multi-Dose Bottle BUD) เช่น Salbutamol 20 ml หลังครบ 30 วัน หรือใช้หมดขวด
 * (ไม่คืนยอดกลับเข้าคลังใน เพราะขวดนั้นถูกเปิดใช้งานไปแล้ว)
 */
async function closeSubstockBottle(id, { reason, closedDate } = {}, actor) {
  const today = new Date().toISOString().slice(0, 10);
  const cleanClosedDate = closedDate && /^\d{4}-\d{2}-\d{2}$/.test(String(closedDate).trim())
    ? String(closedDate).trim()
    : today;

  let updatedEntry = null;
  await substockTransfersStore.update(all => {
    const idx = all.findIndex(t => t.id === id || t.transferNo === id);
    if (idx < 0) return false;
    const prev = all[idx];
    const next = {
      ...prev,
      bottleClosed: true,
      bottleClosedAt: cleanClosedDate,
      bottleClosedBy: actor || 'เจ้าหน้าที่ห้องยา',
      bottleCloseReason: reason || 'ปิด/ทิ้งขวดหลังเปิดใช้งาน'
    };
    all[idx] = next;
    updatedEntry = next;
    appendAudit('substock_audit', {
      ts: new Date().toISOString(),
      action: 'SUBSTOCK_BOTTLE_CLOSE',
      transferNo: prev.transferNo,
      drugcode: prev.drugcode,
      lotno: prev.lotno,
      closedDate: cleanClosedDate,
      reason: next.bottleCloseReason,
      by: next.bottleClosedBy
    });
    return true;
  });

  if (updatedEntry) {
    try {
      const backupService = require('./backupService');
      backupService.backupSubstockTransfers(`ปิด/ทิ้งขวดยาเปิดใช้: ${updatedEntry.drugcode} (${updatedEntry.transferNo})`, actor || 'system');
    } catch (e) {}
    notifyDualDb('substock_transfers', false);
  }

  return updatedEntry;
}

// ---------- ปีงบประมาณและการยกยอด (Fiscal Years & Carry-Forward) ----------
function getFiscalYearsData() {
  const data = fiscalYearsStore.get();
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { activeFy: null, years: {} };
  }
  return {
    activeFy: data.activeFy || null,
    years: (data.years && typeof data.years === 'object') ? data.years : {}
  };
}

async function saveFiscalYearRecord(fy, record, { setActive = false, actor = 'system' } = {}) {
  const key = String(fy);
  const saved = await fiscalYearsStore.update(data => {
    const storeObj = (!data || typeof data !== 'object' || Array.isArray(data))
      ? { activeFy: null, years: {} }
      : data;
    if (!storeObj.years || typeof storeObj.years !== 'object') storeObj.years = {};
    storeObj.years[key] = {
      ...(storeObj.years[key] || {}),
      ...record,
      fy: Number(fy),
      updatedAt: new Date().toISOString()
    };
    if (setActive) storeObj.activeFy = Number(fy);
    return storeObj.years[key];
  });

  try {
    const backupService = require('./backupService');
    backupService.backupFiscalYears(`บันทึกปีงบประมาณ ${fy}`, actor);
  } catch (e) {}
  notifyDualDb('fiscal_years', false);

  return saved;
}

async function setActiveFiscalYear(fy, actor = 'system') {
  const numFy = Number(fy);
  const res = await fiscalYearsStore.update(data => {
    const storeObj = (!data || typeof data !== 'object' || Array.isArray(data))
      ? { activeFy: numFy, years: {} }
      : data;
    storeObj.activeFy = numFy;
    return storeObj;
  });

  try {
    const backupService = require('./backupService');
    backupService.backupFiscalYears(`ตั้งค่าปีงบประมาณใช้งาน: ${numFy}`, actor);
  } catch (e) {}
  notifyDualDb('fiscal_years', false);

  return res;
}

async function replaceStockCountsForFiscalYear(newCountsMap, actor = 'system', reason = 'เริ่มต้นปีงบประมาณใหม่') {
  const now = new Date().toISOString();
  let previousCount = 0;
  let newCount = 0;

  await countsStore.update(all => {
    const keys = Object.keys(all);
    previousCount = keys.length;
    keys.forEach(k => delete all[k]);
    Object.keys(newCountsMap || {}).forEach(code => {
      all[code] = newCountsMap[code];
      newCount++;
    });
    return all;
  });

  await countsAuditStore.update(history => {
    history.push({
      ts: now,
      by: actor,
      action: 'FISCAL_YEAR_ROLLOVER',
      reason,
      previousCount,
      newCount
    });
    if (history.length > 5000) history.splice(0, history.length - 5000);
    return history;
  });

  try {
    const backupService = require('./backupService');
    backupService.backupStockCounts(`${reason} (${newCount} รายการ)`, actor);
  } catch (e) {}
  notifyDualDb('stock_counts', true);
  notifyDualDb('stock_counts_audit', false);

  return { previousCount, newCount };
}

function reloadAllStores() {
  receiptsStore.reload();
  adjustmentsStore.reload();
  countsStore.reload();
  countsAuditStore.reload();
  drugSettingsStore.reload();
  substockTransfersStore.reload();
  fiscalYearsStore.reload();
}

module.exports = {
  receiptsStore, adjustmentsStore, countsStore, drugSettingsStore, substockTransfersStore, fiscalYearsStore,
  saveReceipt, findReceipts, listReceipts, updateReceiptItem, deleteReceiptItem, deleteReceipt, itemDispenseUnits,
  saveAdjustment, listAdjustments, ADJUST_CATEGORIES,
  saveStockCount, saveStockCountsBatch, getStockCounts, getStockCount, getCountAudit, deleteStockCount, resetStockCounts,
  getDrugSettings, setDrugSettings,
  saveSubstockTransfer, listSubstockTransfers, deleteSubstockTransfer, closeSubstockBottle,
  getFiscalYearsData, saveFiscalYearRecord, setActiveFiscalYear, replaceStockCountsForFiscalYear,
  reloadAllStores
};
