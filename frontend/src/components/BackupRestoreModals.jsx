import React, { useEffect, useState } from 'react';
import {
  X,
  HardDrive,
  FolderOpen,
  FolderTree,
  FileJson,
  Download,
  Server,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Database,
  RefreshCw,
  Layers,
  PlusCircle,
  GitMerge,
  Replace
} from 'lucide-react';
import { api } from '../services/api';

const SUMMARY_ITEMS = [
  { key: 'stockCounts', label: 'สต็อกยกมา/ตรวจนับ', unit: 'รายการ' },
  { key: 'stockCountsAudit', label: 'ประวัติการตรวจนับ', unit: 'รายการ' },
  { key: 'receipts', label: 'ใบรับยา', unit: 'ใบ' },
  { key: 'substockTransfers', label: 'เบิกคลังใน (QR)', unit: 'รายการ' },
  { key: 'adjustments', label: 'ปรับปรุง/ตัดจำหน่าย', unit: 'รายการ' },
  { key: 'mappings', label: 'การจับคู่ยา', unit: 'รายการ' },
  { key: 'drugSettings', label: 'ตั้งค่ายาเฉพาะ', unit: 'รายการ' },
  { key: 'safetySettings', label: 'ตั้งค่าเฝ้าระวังยา', unit: 'รายการ' },
  { key: 'drugCatalogues', label: 'ไฟล์ Drug Catalogue', unit: 'ไฟล์' },
  { key: 'fiscalYears', label: 'ข้อมูลปีงบประมาณ', unit: 'ปี' }
];

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function getTimestampCompact(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function formatThaiDateTime(isoStr) {
  if (!isoStr) return '-';
  try {
    return new Date(isoStr).toLocaleDateString('th-TH', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  } catch (e) {
    return isoStr;
  }
}

async function writeTextToDir(dirHandle, filename, text) {
  const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  await writable.close();
}

function buildClientSeparatedBundle(snapshot) {
  const entries = [
    { name: 'full_snapshot.json', content: JSON.stringify(snapshot, null, 2) },
    { name: 'stock_counts.json', content: JSON.stringify(snapshot.stockCounts || {}, null, 2) },
    { name: 'stock_counts_audit.json', content: JSON.stringify(snapshot.stockCountsAudit || [], null, 2) },
    { name: 'receipts.json', content: JSON.stringify(snapshot.receipts || [], null, 2) },
    { name: 'substock_transfers.json', content: JSON.stringify(snapshot.substockTransfers || [], null, 2) },
    { name: 'adjustments.json', content: JSON.stringify(snapshot.adjustments || [], null, 2) },
    { name: 'mappings.json', content: JSON.stringify(snapshot.mappings || [], null, 2) },
    { name: 'drug_settings.json', content: JSON.stringify(snapshot.drugSettings || {}, null, 2) },
    { name: 'fiscal_years.json', content: JSON.stringify(snapshot.fiscalYears || { activeFy: null, years: {} }, null, 2) },
    { name: 'safety_settings.json', content: JSON.stringify(snapshot.safetySettings || {}, null, 2) },
    { name: 'config.json', content: JSON.stringify(snapshot.config || {}, null, 2) },
    {
      name: 'README.txt',
      content: [
        '========================================================================',
        ' ชุดไฟล์สำรองข้อมูลแบบแยกหมวด (JHCIS Drug Store Separated Backup)',
        '========================================================================',
        `เวลาที่สำรอง: ${snapshot.createdAt || ''}`,
        `หมายเหตุ: ${snapshot.reason || ''}`,
        `ผู้สำรอง: ${snapshot.actor || ''}`,
        '',
        'ไฟล์ภายในโฟลเดอร์นี้:',
        '  - full_snapshot.json       : ไฟล์รวมทุกหมวด (ใช้ Restore ครั้งเดียวได้ครบทั้งหมด)',
        '  - stock_counts.json        : สต็อกยกมา / ผลตรวจนับ',
        '  - stock_counts_audit.json  : ประวัติการตรวจนับ',
        '  - receipts.json            : ใบรับยาจาก รพ.แม่ข่าย',
        '  - substock_transfers.json  : ประวัติเบิกยาคลังใน (QR)',
        '  - adjustments.json         : รายการปรับปรุง / ตัดจำหน่าย',
        '  - mappings.json            : การจับคู่ยา (Excel <-> JHCIS)',
        '  - drug_settings.json       : ตั้งค่ายาเฉพาะ / ขวดใช้ร่วม / BUD',
        '  - fiscal_years.json        : ข้อมูลปีงบประมาณและยอดยกมาแต่ละปี',
        '  - safety_settings.json     : ตั้งค่าเฝ้าระวังยา (Triple Whammy / คู่ยา)',
        '  - config.json              : ข้อมูลหน่วยบริการ (ซ่อนรหัสผ่าน DB แล้ว)',
        '  - drugcatalogue/           : ไฟล์ Drug Catalogue และ _catalogue_meta.json',
        '',
        'วิธีกู้คืน (Restore):',
        '  เปิดหน้า ตั้งค่า JHCIS -> กดปุ่ม "กู้คืนข้อมูลจากไฟล์ (Restore)"',
        '  แล้วเลือก full_snapshot.json (ทั้งระบบ) หรือเลือกเฉพาะไฟล์หมวดที่ต้องการได้เลย'
      ].join('\r\n')
    }
  ];

  const catMeta = snapshot.drugCatalogues?.meta || {};
  const catFiles = snapshot.drugCatalogues?.files || {};
  const catEntries = [{ name: '_catalogue_meta.json', content: JSON.stringify(catMeta, null, 2) }];
  Object.keys(catFiles).forEach(fname => {
    const safeName = String(fname).split(/[\\/]/).pop();
    if (!safeName || safeName.startsWith('.') || safeName.startsWith('_catalogue_meta')) return;
    catEntries.push({ name: safeName, content: JSON.stringify(catFiles[fname], null, 2) });
  });

  return { entries, catEntries };
}

export function BackupExportModal({ open, onClose, user, defaultBackupDir, onBackupComplete }) {
  const [summary, setSummary] = useState(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [reason, setReason] = useState('สำรองข้อมูลครบวงจรโดยผู้ใช้');
  const [format, setFormat] = useState('separated'); // 'separated' | 'single'
  const [destMode, setDestMode] = useState('server_dir'); // 'save_as' | 'server_dir'
  const [targetDir, setTargetDir] = useState(defaultBackupDir || '');
  const [setAsDefault, setSetAsDefault] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const supportsFilePicker = typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function';
  const supportsDirPicker = typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
  const isAdmin = user?.role === 'admin';

  useEffect(() => {
    if (!open) return;
    setError(null);
    setReason('สำรองข้อมูลครบวงจรโดยผู้ใช้');
    setFormat('separated');
    setDestMode(user?.role === 'admin' ? 'server_dir' : 'save_as');
    setTargetDir(defaultBackupDir || '');
    setSetAsDefault(true);
    let active = true;
    (async () => {
      try {
        setLoadingSummary(true);
        const res = await api.getBackupSummary();
        if (active && res?.success && res.data) {
          setSummary(res.data);
          if (!defaultBackupDir && res.data.backupDir) {
            setTargetDir(res.data.backupDir);
          }
        }
      } catch (e) {
        if (active) setError(e.message || 'ไม่สามารถโหลดสรุปข้อมูลที่จะสำรองได้');
      } finally {
        if (active) setLoadingSummary(false);
      }
    })();
    return () => { active = false; };
  }, [open, defaultBackupDir, user?.role]);

  if (!open) return null;

  const triggerBrowserDownload = (filename, jsonStr) => {
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleConfirmBackup = async () => {
    setError(null);
    const cleanReason = reason.trim() || 'สำรองข้อมูลครบวงจรโดยผู้ใช้';

    if (destMode === 'server_dir') {
      if (!isAdmin) {
        setError('การเลือกโฟลเดอร์ปลายทางบนเครื่อง Server ต้องใช้บัญชีผู้ดูแลระบบ (admin)');
        return;
      }
      if (!targetDir.trim()) {
        setError('กรุณาระบุโฟลเดอร์ปลายทางบนเครื่อง Server');
        return;
      }
      try {
        setSaving(true);
        const res = await api.exportBackupSnapshot({
          reason: cleanReason,
          targetDir: targetDir.trim(),
          format,
          setAsDefault
        });
        if (res?.success && res.data) {
          const defaultNote = setAsDefault ? ` (ตั้ง "${res.data.backupDir}" เป็นโฟลเดอร์สำรองข้อมูลหลักแล้ว)` : '';
          onBackupComplete?.({
            type: 'success',
            message: res.data.bundleFolderPath
              ? `สำรองข้อมูลแบบแยกไฟล์สำเร็จ ${res.data.separatedFileCount} ไฟล์ ที่ "${res.data.bundleFolderPath}"${defaultNote}`
              : `สำรองข้อมูลสำเร็จ (${formatBytes(res.data.sizeBytes)}) บันทึกที่ "${res.data.customSavedPath || res.data.path}"${defaultNote}`
          });
          onClose();
        } else {
          setError(res?.message || 'ไม่สามารถสำรองข้อมูลไปยังโฟลเดอร์ที่ระบุได้');
        }
      } catch (e) {
        setError(e.message || 'เกิดข้อผิดพลาดในการสำรองข้อมูล');
      } finally {
        setSaving(false);
      }
      return;
    }

    // Mode: 'save_as' — เรียก picker ทันทีภายใน click handler เพื่อคง user gesture
    const suggestedTs = getTimestampCompact();
    const suggestedName = `full_snapshot_${suggestedTs}.json`;
    let dirHandle = null;
    let fileHandle = null;

    if (format === 'separated' && supportsDirPicker) {
      try {
        dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
      } catch (pickerErr) {
        if (pickerErr?.name === 'AbortError') return;
        dirHandle = null;
      }
    } else if (format === 'single' && supportsFilePicker) {
      try {
        fileHandle = await window.showSaveFilePicker({
          suggestedName,
          types: [{ description: 'JHCIS Drug Store Backup (.json)', accept: { 'application/json': ['.json'] } }]
        });
      } catch (pickerErr) {
        if (pickerErr?.name === 'AbortError') return;
        fileHandle = null;
      }
    }

    try {
      setSaving(true);
      const res = await api.exportBackupSnapshot({ reason: cleanReason, format: 'single' });
      if (!res?.success || !res.data?.snapshot) {
        setError(res?.message || 'ไม่สามารถสร้างไฟล์สำรองข้อมูลได้');
        return;
      }

      const snapshot = res.data.snapshot;
      const finalFilename = res.data.filename || suggestedName;
      const tsSuffix = finalFilename.replace(/^full_snapshot_|\.json$/g, '') || suggestedTs;

      if (format === 'separated' && dirHandle) {
        const bundleName = `Backup_${tsSuffix}`;
        const bundleDir = await dirHandle.getDirectoryHandle(bundleName, { create: true });
        const catDir = await bundleDir.getDirectoryHandle('drugcatalogue', { create: true });
        const { entries, catEntries } = buildClientSeparatedBundle(snapshot);

        for (const entry of entries) {
          await writeTextToDir(bundleDir, entry.name, entry.content);
        }
        for (const entry of catEntries) {
          await writeTextToDir(catDir, entry.name, entry.content);
        }

        onBackupComplete?.({
          type: 'success',
          message: `บันทึกชุดไฟล์สำรองแยกหมวดสำเร็จ (${entries.length + catEntries.length} ไฟล์) ในโฟลเดอร์ "${bundleName}" เรียบร้อยแล้ว`
        });
      } else if (fileHandle) {
        const jsonStr = JSON.stringify(snapshot, null, 2);
        const writable = await fileHandle.createWritable();
        await writable.write(new Blob([jsonStr], { type: 'application/json;charset=utf-8' }));
        await writable.close();
        onBackupComplete?.({
          type: 'success',
          message: `บันทึกไฟล์สำรองข้อมูล "${fileHandle.name || finalFilename}" (${formatBytes(res.data.sizeBytes)}) เรียบร้อยแล้ว`
        });
      } else {
        const jsonStr = JSON.stringify(snapshot, null, 2);
        triggerBrowserDownload(finalFilename, jsonStr);
        onBackupComplete?.({
          type: 'success',
          message: format === 'separated'
            ? `เบราว์เซอร์นี้ไม่รองรับการสร้างโฟลเดอร์แยกไฟล์โดยตรง จึงดาวน์โหลดไฟล์รวม "${finalFilename}" ให้แทน (หากต้องการโฟลเดอร์แยกไฟล์ ให้เลือกตัวเลือก "บันทึกลงโฟลเดอร์บนเครื่อง Server โดยตรง")`
            : `ดาวน์โหลดไฟล์สำรองข้อมูล "${finalFilename}" (${formatBytes(res.data.sizeBytes)}) เรียบร้อยแล้ว`
        });
      }
      onClose();
    } catch (e) {
      setError(e.message || 'เกิดข้อผิดพลาดระหว่างบันทึกไฟล์สำรองข้อมูล');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 bg-gradient-to-r from-emerald-50 via-teal-50/50 to-white flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="p-2 bg-emerald-600 text-white rounded-xl shadow-xs">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">สำรองข้อมูลทั้งหมด (Full Backup)</h3>
              <p className="text-xs text-slate-500">เลือกรูปแบบไฟล์ (แยกหมวด / ไฟล์รวม) และแหล่งจัดเก็บไฟล์สำรองข้อมูล</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Live Data Summary */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="font-bold text-slate-700 flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-emerald-600" />
                รายการข้อมูลที่จะรวมอยู่ในไฟล์สำรอง
              </span>
              {loadingSummary && (
                <span className="text-[11px] text-slate-400 flex items-center gap-1">
                  <RefreshCw className="w-3 h-3 animate-spin" />
                  กำลังนับข้อมูล...
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {SUMMARY_ITEMS.map(item => (
                <div key={item.key} className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2 flex items-center justify-between">
                  <span className="text-slate-600 truncate pr-2">{item.label}</span>
                  <span className="font-bold text-slate-900 whitespace-nowrap tabular-nums">
                    {summary?.counts ? `${Number(summary.counts[item.key] || 0).toLocaleString()} ${item.unit}` : '-'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Backup Format Selector */}
          <div className="space-y-2">
            <label className="block font-bold text-slate-700">เลือกรูปแบบไฟล์สำรอง</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label
                className={`p-3 rounded-xl border-2 cursor-pointer transition-all ${
                  format === 'separated'
                    ? 'border-emerald-500 bg-emerald-50/50 shadow-xs'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="radio"
                    name="backupFormat"
                    checked={format === 'separated'}
                    onChange={() => setFormat('separated')}
                    className="mt-1 accent-emerald-600"
                  />
                  <div>
                    <div className="font-bold text-slate-900 flex items-center gap-1.5">
                      <FolderTree className="w-4 h-4 text-emerald-600" />
                      <span>แยกไฟล์รายหมวด + ไฟล์รวม</span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1">
                      สร้างโฟลเดอร์ <code className="bg-white px-1 rounded border border-slate-200">Backup_วันเวลา/</code> มีไฟล์แยกทุกหมวด (สต็อก, ใบรับยา, ผูกยา, catalogue) + <code className="bg-white px-1 rounded border border-slate-200">full_snapshot.json</code>
                    </p>
                  </div>
                </div>
              </label>

              <label
                className={`p-3 rounded-xl border-2 cursor-pointer transition-all ${
                  format === 'single'
                    ? 'border-indigo-500 bg-indigo-50/40 shadow-xs'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="radio"
                    name="backupFormat"
                    checked={format === 'single'}
                    onChange={() => setFormat('single')}
                    className="mt-1 accent-indigo-600"
                  />
                  <div>
                    <div className="font-bold text-slate-900 flex items-center gap-1.5">
                      <FileJson className="w-4 h-4 text-indigo-600" />
                      <span>ไฟล์รวมไฟล์เดียว</span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1">
                      บันทึกเป็นไฟล์ <code className="bg-white px-1 rounded border border-slate-200">full_snapshot_*.json</code> ไฟล์เดียว สะดวกสำหรับย้ายเครื่องและกู้คืนทีเดียวครบทั้งหมด
                    </p>
                  </div>
                </div>
              </label>
            </div>
          </div>

          {/* Reason / Note */}
          <div>
            <label className="block font-bold text-slate-700 mb-1.5">หมายเหตุการสำรองข้อมูล</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="เช่น สำรองข้อมูลก่อนปิดงวดประจำเดือน / ก่อนย้ายเครื่อง"
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-hidden"
            />
          </div>

          {/* Destination Mode */}
          <div className="space-y-2.5">
            <label className="block font-bold text-slate-700">เลือกแหล่งที่ต้องการเก็บไฟล์สำรอง</label>

            {/* Option 1: Server Path (supports setting permanent default dir) */}
            <label
              className={`block p-3.5 rounded-xl border-2 transition-all ${
                !isAdmin
                  ? 'border-slate-200 bg-slate-50 opacity-70 cursor-not-allowed'
                  : destMode === 'server_dir'
                    ? 'border-indigo-500 bg-indigo-50/40 shadow-xs cursor-pointer'
                    : 'border-slate-200 hover:border-slate-300 bg-white cursor-pointer'
              }`}
            >
              <div className="flex items-start gap-3">
                <input
                  type="radio"
                  name="backupDestMode"
                  checked={destMode === 'server_dir'}
                  disabled={!isAdmin}
                  onChange={() => isAdmin && setDestMode('server_dir')}
                  className="mt-1 accent-indigo-600"
                />
                <div className="flex-1 space-y-2">
                  <div className="font-bold text-slate-900 flex items-center gap-2">
                    <Server className="w-4 h-4 text-indigo-600" />
                    <span>บันทึกลงโฟลเดอร์บนเครื่อง Server โดยตรง (เช่น Drive D:)</span>
                    {!isAdmin && (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">เฉพาะ Admin</span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600">
                    ระบุ Path ของโฟลเดอร์บนเครื่อง Server และสามารถติ๊กตั้งเป็นโฟลเดอร์สำรองข้อมูลหลักถาวรของระบบได้เลย
                  </p>
                  {destMode === 'server_dir' && isAdmin && (
                    <div className="space-y-2 pt-1">
                      <input
                        type="text"
                        value={targetDir}
                        onChange={(e) => setTargetDir(e.target.value)}
                        placeholder="เช่น D:\Backup_DrugStore หรือ C:\Drug Store\backup"
                        className="w-full px-3 py-2 border border-indigo-300 bg-white rounded-lg font-mono text-[11px] text-slate-800 focus:ring-2 focus:ring-indigo-500 outline-hidden"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setTargetDir('D:\\Backup_DrugStore')}
                          className="px-2 py-0.5 rounded bg-white border border-slate-300 hover:bg-slate-50 text-[10px] font-medium text-slate-700"
                        >
                          D:\Backup_DrugStore
                        </button>
                        {(summary?.backupDir || defaultBackupDir) && (
                          <button
                            type="button"
                            onClick={() => setTargetDir(summary?.backupDir || defaultBackupDir)}
                            className="px-2 py-0.5 rounded bg-white border border-slate-300 hover:bg-slate-50 text-[10px] font-medium text-slate-700"
                          >
                            ใช้โฟลเดอร์ปัจจุบัน
                          </button>
                        )}
                      </div>
                      <label className="flex items-center gap-2 text-[11px] text-indigo-950 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={setAsDefault}
                          onChange={(e) => setSetAsDefault(e.target.checked)}
                          className="rounded border-indigo-300 text-indigo-600"
                        />
                        <span>ตั้งเป็นโฟลเดอร์สำรองข้อมูลหลักของระบบ (ให้ Auto-Backup และหน้าจอหลักเปลี่ยนมาใช้ที่นี่)</span>
                      </label>
                    </div>
                  )}
                </div>
              </div>
            </label>

            {/* Option 2: Browser Save As / Directory Picker */}
            <label
              className={`block p-3.5 rounded-xl border-2 cursor-pointer transition-all ${
                destMode === 'save_as'
                  ? 'border-emerald-500 bg-emerald-50/50 shadow-xs'
                  : 'border-slate-200 hover:border-slate-300 bg-white'
              }`}
            >
              <div className="flex items-start gap-3">
                <input
                  type="radio"
                  name="backupDestMode"
                  checked={destMode === 'save_as'}
                  onChange={() => setDestMode('save_as')}
                  className="mt-1 accent-emerald-600"
                />
                <div className="flex-1">
                  <div className="font-bold text-slate-900 flex items-center gap-2">
                    <FolderOpen className="w-4 h-4 text-emerald-600" />
                    <span>เลือกโฟลเดอร์บนเครื่องนี้ / แฟลชไดรฟ์ผ่านหน้าต่าง Save As</span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1">
                    {format === 'separated'
                      ? (supportsDirPicker
                          ? 'เปิดหน้าต่างให้คุณเลือกโฟลเดอร์ปลายทาง แล้วสร้างโฟลเดอร์ Backup_วันเวลา/ แยกไฟล์ทุกหมวดไว้ข้างในทันที'
                          : 'เบราว์เซอร์นี้ไม่รองรับการสร้างโฟลเดอร์แยกไฟล์ผ่าน Save As — ระบบจะดาวน์โหลดไฟล์รวมแทน')
                      : (supportsFilePicker
                          ? 'เปิดหน้าต่างเลือกที่เก็บไฟล์ .json บนเครื่องนี้หรือแฟลชไดรฟ์'
                          : 'เบราว์เซอร์นี้จะดาวน์โหลดไฟล์ลงโฟลเดอร์ Downloads ให้อัตโนมัติ')}
                  </p>
                </div>
              </div>
            </label>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            ซ่อนรหัสผ่าน DB และบัญชี 2FA เพื่อความปลอดภัย
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-colors"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              onClick={handleConfirmBackup}
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 shadow-xs transition-colors"
            >
              {destMode === 'save_as' ? (
                (format === 'separated' && supportsDirPicker) || (format === 'single' && supportsFilePicker)
                  ? <FolderOpen className="w-4 h-4" />
                  : <Download className="w-4 h-4" />
              ) : (
                <HardDrive className="w-4 h-4" />
              )}
              <span>
                {saving
                  ? 'กำลังบันทึกข้อมูล...'
                  : format === 'separated'
                    ? 'บันทึกสำรองแบบแยกไฟล์ + ไฟล์รวม'
                    : 'บันทึกสำรองแบบไฟล์รวม'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function RestorePreviewModal({ open, onClose, preview, source, loading, onConfirmRestore }) {
  const [mode, setMode] = useState('merge_overwrite');
  const [includeConfig, setIncludeConfig] = useState(false);

  useEffect(() => {
    if (!open || !preview) return;
    if (!preview.hasExistingData) {
      setMode('replace_all');
    } else if (preview.hasConflicts) {
      setMode('merge_overwrite');
    } else {
      setMode('new_only');
    }
    setIncludeConfig(false);
  }, [open, preview]);

  if (!open || !preview) return null;

  const totals = preview.totals || { existing: 0, incoming: 0, newItems: 0, conflicts: 0, existingOnly: 0 };

  const modeOptions = [
    {
      id: 'new_only',
      title: 'บันทึกเฉพาะข้อมูลใหม่',
      desc: 'เพิ่มเฉพาะรายการที่ยังไม่มีในระบบเดิม — ไม่ทับ ไม่แก้ และไม่ลบข้อมูลเดิมที่มีอยู่',
      icon: PlusCircle,
      activeClass: 'border-emerald-500 bg-emerald-50/60',
      iconClass: 'text-emerald-600',
      badge: totals.newItems > 0 ? `เพิ่ม ${totals.newItems.toLocaleString()} รายการใหม่` : 'ไม่มีรายการใหม่'
    },
    {
      id: 'merge_overwrite',
      title: 'บันทึกทับข้อมูลเดิมที่ซ้ำ + เพิ่มข้อมูลใหม่',
      desc: 'อัปเดตรายการที่ซ้ำด้วยข้อมูลจากไฟล์สำรอง เพิ่มรายการใหม่ และคงข้อมูลเดิมที่ไม่อยู่ในไฟล์สำรองไว้',
      icon: GitMerge,
      activeClass: 'border-amber-500 bg-amber-50/60',
      iconClass: 'text-amber-600',
      badge: `ทับซ้ำ ${totals.conflicts.toLocaleString()} • ใหม่ ${totals.newItems.toLocaleString()} • คงเดิม ${totals.existingOnly.toLocaleString()}`
    },
    {
      id: 'replace_all',
      title: 'บันทึกทับทั้งหมด (Replace All)',
      desc: 'แทนที่ข้อมูลทุกหมวดที่มีในไฟล์สำรอง 100% — ข้อมูลเดิมในหมวดนั้นที่ไม่อยู่ในไฟล์สำรองจะถูกแทนที่ทั้งหมด',
      icon: Replace,
      activeClass: 'border-rose-500 bg-rose-50/60',
      iconClass: 'text-rose-600',
      badge: `แทนที่ด้วย ${totals.incoming.toLocaleString()} รายการ`
    }
  ];

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-3xl w-full overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 bg-gradient-to-r from-indigo-50 via-blue-50/40 to-white flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="p-2 bg-indigo-600 text-white rounded-xl shadow-xs">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">ตรวจสอบข้อมูลก่อนกู้คืน (Pre-Restore Check)</h3>
              <p className="text-xs text-slate-500">
                ไฟล์: <span className="font-mono font-semibold text-slate-700">{source?.label || preview.sourceName}</span>
                {preview.backupCreatedAt && ` • สำรองเมื่อ ${formatThaiDateTime(preview.backupCreatedAt)}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {preview.hasExistingData ? (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold">ตรวจพบข้อมูลเดิมอยู่ในระบบแล้ว ({totals.existing.toLocaleString()} รายการ)</div>
                <div className="text-[11px] text-amber-800">
                  เปรียบเทียบกับไฟล์สำรองพบ: ข้อมูลใหม่ <b>{totals.newItems.toLocaleString()}</b> รายการ •
                  ข้อมูลซ้ำกับของเดิม <b>{totals.conflicts.toLocaleString()}</b> รายการ •
                  ข้อมูลเดิมที่ไม่มีในไฟล์สำรอง <b>{totals.existingOnly.toLocaleString()}</b> รายการ — กรุณาเลือกวิธีการกู้คืนด้านล่าง
                </div>
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">ยังไม่พบข้อมูลเดิมในหมวดที่จะกู้คืน</div>
                <div className="text-[11px] text-emerald-800 mt-0.5">
                  สามารถนำเข้าข้อมูลทั้ง {totals.incoming.toLocaleString()} รายการจากไฟล์สำรองเข้าสู่ระบบได้ทันที
                </div>
              </div>
            </div>
          )}

          {/* Diff Table */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                <tr>
                  <th className="py-2 px-3">หมวดข้อมูล</th>
                  <th className="py-2 px-3 text-right">เดิมในระบบ</th>
                  <th className="py-2 px-3 text-right">ในไฟล์สำรอง</th>
                  <th className="py-2 px-3 text-right text-emerald-700">ข้อมูลใหม่</th>
                  <th className="py-2 px-3 text-right text-amber-700">ซ้ำกับเดิม</th>
                  <th className="py-2 px-3 text-right text-slate-500">เดิมอย่างเดียว</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(preview.sections || []).map(sec => (
                  <tr key={sec.key} className="hover:bg-slate-50/70">
                    <td className="py-2 px-3 font-medium text-slate-800">
                      {sec.label} <span className="text-[10px] text-slate-400">({sec.unit})</span>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums text-slate-700">{sec.existing.toLocaleString()}</td>
                    <td className="py-2 px-3 text-right tabular-nums font-semibold text-indigo-700">{sec.incoming.toLocaleString()}</td>
                    <td className="py-2 px-3 text-right tabular-nums font-bold text-emerald-700">
                      {sec.newItems > 0 ? `+${sec.newItems.toLocaleString()}` : '0'}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums font-bold text-amber-700">
                      {sec.conflicts.toLocaleString()}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums text-slate-500">
                      {sec.existingOnly.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 3 Restore Modes */}
          <div className="space-y-2">
            <div className="font-bold text-slate-800">เลือกวิธีการบันทึกข้อมูล</div>
            <div className="space-y-2">
              {modeOptions.map(opt => {
                const Icon = opt.icon;
                const active = mode === opt.id;
                return (
                  <label
                    key={opt.id}
                    className={`block p-3 rounded-xl border-2 cursor-pointer transition-all ${
                      active ? `${opt.activeClass} shadow-xs` : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="radio"
                        name="restoreMode"
                        value={opt.id}
                        checked={active}
                        onChange={() => setMode(opt.id)}
                        className="mt-1 accent-indigo-600"
                      />
                      <div className="flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-slate-900 flex items-center gap-1.5">
                            <Icon className={`w-4 h-4 ${opt.iconClass}`} />
                            {opt.title}
                          </span>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-700">
                            {opt.badge}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-1">{opt.desc}</p>
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {mode === 'replace_all' && totals.existingOnly > 0 && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="text-[11px]">
                <b>คำเตือน:</b> โหมด "บันทึกทับทั้งหมด" จะทำให้ข้อมูลเดิมที่ไม่มีอยู่ในไฟล์สำรองจำนวน{' '}
                <b>{totals.existingOnly.toLocaleString()}</b> รายการถูกแทนที่ออก (อย่างไรก็ตาม ระบบจะสำรองข้อมูลปัจจุบันเก็บไว้ในโฟลเดอร์ <code className="font-mono font-bold">backup/</code> ให้อัตโนมัติก่อนกู้คืน)
              </div>
            </div>
          )}

          {preview.hasSafeConfig && (
            <label className="flex items-center gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={includeConfig}
                onChange={(e) => setIncludeConfig(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              <span className="text-slate-700">
                นำเข้า <b>ข้อมูลหน่วยบริการ</b> ด้วย (ชื่อ รพ.สต., รหัสหน่วยบริการ, ที่อยู่, รพ.แม่ข่าย) — ไม่ทับรหัสผ่าน DB และบัญชี 2FA
              </span>
            </label>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            ระบบสำรองข้อมูลปัจจุบันอัตโนมัติใน backup/ ก่อนดำเนินการเสมอ
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-colors"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              onClick={() => onConfirmRestore({ mode, includeConfig })}
              disabled={loading}
              className={`px-4 py-2 rounded-xl disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors ${
                mode === 'replace_all'
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : mode === 'merge_overwrite'
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              <span>{loading ? 'กำลังกู้คืนข้อมูล...' : 'ยืนยันการกู้คืนข้อมูล'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
