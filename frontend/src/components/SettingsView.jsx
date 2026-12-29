import React, { useState, useEffect, useRef } from 'react';
import {
  Database,
  CheckCircle2,
  AlertTriangle,
  Server,
  Key,
  Save,
  Activity,
  LogOut,
  Sparkles,
  Building,
  ShieldAlert,
  Archive,
  FolderCheck,
  Download,
  Upload,
  RefreshCw,
  FileText,
  RotateCcw,
  HardDrive,
  Layers,
  FileSpreadsheet,
  ExternalLink
} from 'lucide-react';
import { api } from '../services/api';
import { BackupExportModal, RestorePreviewModal } from './BackupRestoreModals';

export default function SettingsView({ onConfigUpdated, onRequireRelogin, user }) {
  const [config, setConfig] = useState({
    host: 'localhost',
    port: 3333,
    user: 'root',
    password: '',
    database: 'jhcisdb',
    charset: 'tis620',
    mode: 'live',
    autoFallbackToDemo: false,
    pcucode: '',
    pcuname: '',
    pcuAddress: '',
    motherHospital: '',
    receiptSource: 'local',
    substockLockDaysEnabled: true,
    substockAllowedDays: [1],
    autoUpdateOnLaunch: true,
    autoCheckUpdates: true,
    updateRepo: 'fightmpt-oss/drug-store',
    schema: null
  });

  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [saveResult, setSaveResult] = useState(null);

  // State สำหรับระบบสำรองข้อมูล (Auto-Backup)
  const [backupData, setBackupData] = useState({ backupDir: '', defaultBackupDir: '', isCustomBackupDir: false, totalFiles: 0, files: [] });
  const [backupLoading, setBackupLoading] = useState(false);
  const [backupActionLoading, setBackupActionLoading] = useState(false);
  const [backupFilter, setBackupFilter] = useState('all');
  const [backupNotice, setBackupNotice] = useState(null);
  const [showBackupModal, setShowBackupModal] = useState(false);
  const [showEditBackupDir, setShowEditBackupDir] = useState(false);
  const [editBackupDirValue, setEditBackupDirValue] = useState('');
  const [copyExistingBackups, setCopyExistingBackups] = useState(true);
  const [restorePreview, setRestorePreview] = useState(null);
  const [restoreSource, setRestoreSource] = useState(null); // { kind: 'file' | 'snapshot', filename?, snapshot?, label }
  const snapshotInputRef = useRef(null);

  // State สำหรับระบบอัปเดตอัตโนมัติ (GitHub Releases Auto-Update)
  const [updateState, setUpdateState] = useState(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const [restartingOverlay, setRestartingOverlay] = useState(false);
  const [updateMsg, setUpdateMsg] = useState(null);
  const [updateProgress, setUpdateProgress] = useState(null);
  const updatePollRef = useRef(null);

  // State สำหรับฐานข้อมูลคู่ (SQLite + MySQL drugstore_data) & โฟลเดอร์ Auto_Daily / Manual
  const [dualDbStatus, setDualDbStatus] = useState(null);
  const [dualDbLoading, setDualDbLoading] = useState(false);
  const [dualDbActionLoading, setDualDbActionLoading] = useState(false);
  const [dualDbMsg, setDualDbMsg] = useState(null);
  const [showFolderFiles, setShowFolderFiles] = useState(false);

  const stopUpdateProgressPoll = () => {
    if (updatePollRef.current) {
      clearInterval(updatePollRef.current);
      updatePollRef.current = null;
    }
  };

  useEffect(() => {
    loadSettings();
    loadBackups();
    loadDualDbStatus();
    loadUpdateStatus();
    return () => stopUpdateProgressPoll();
  }, []);

  const loadDualDbStatus = async () => {
    try {
      setDualDbLoading(true);
      const res = await api.getDualDbStatus();
      if (res && res.success) {
        setDualDbStatus(res);
      }
    } catch (e) {
      console.error('loadDualDbStatus error:', e);
    } finally {
      setDualDbLoading(false);
    }
  };

  const handleDualDbSync = async (direction) => {
    if (user?.role !== 'admin') {
      setDualDbMsg({ type: 'warning', message: 'การสั่งซิงก์ฐานข้อมูลคู่ต้องใช้บัญชีผู้ดูแลระบบ (admin) เท่านั้น' });
      return;
    }
    try {
      setDualDbActionLoading(true);
      setDualDbMsg(null);
      const res = await api.triggerDualDbSync(direction, false);
      if (res?.status) setDualDbStatus(res.status);
      if (res && res.success) {
        if (res.mysql && res.mysql.available === false && direction !== 'sqlite') {
          setDualDbMsg({ type: 'warning', message: res.error || 'ไม่สามารถเชื่อมต่อ MySQL drugstore_data ได้ (ระบบทำงานบน SQLite ต่อได้ปกติ)' });
        } else if (direction === 'to_mysql') {
          setDualDbMsg({ type: 'success', message: `ซิงก์ขึ้น MySQL \`drugstore_data\` สำเร็จ (${res.synced ?? 0} แถว)` });
        } else if (direction === 'from_mysql') {
          setDualDbMsg({ type: 'success', message: `ดึงข้อมูลจาก MySQL \`drugstore_data\` สำเร็จ (เพิ่มใหม่ ${res.inserted ?? 0} / อัปเดต ${res.updated ?? 0})` });
        } else if (direction === 'sqlite') {
          setDualDbMsg({ type: 'success', message: `อัปเดตฐานข้อมูล SQLite สำเร็จ (${res.synced ?? 0} แถว)` });
        } else {
          setDualDbMsg({
            type: res.error ? 'warning' : 'success',
            message: res.error
              ? `ซิงก์บางส่วนไม่สำเร็จ: ${res.error}`
              : `ซิงก์ 2 ทิศทางเรียบร้อย (ดึงเข้า ${(res.pulled?.inserted || 0) + (res.pulled?.updated || 0)} / ส่งขึ้น ${res.pushed?.synced || 0} แถว)`
          });
        }
      } else {
        setDualDbMsg({ type: 'warning', message: res?.message || res?.error || 'ซิงก์ฐานข้อมูลไม่สำเร็จ' });
      }
    } catch (err) {
      setDualDbMsg({ type: 'warning', message: err.message || 'เกิดข้อผิดพลาดระหว่างซิงก์' });
    } finally {
      setDualDbActionLoading(false);
    }
  };

  const handleRunFolderBackup = async () => {
    if (user?.role !== 'admin') {
      setDualDbMsg({ type: 'warning', message: 'การสำรองชุดฐานข้อมูลต้องใช้บัญชีผู้ดูแลระบบ (admin) เท่านั้น' });
      return;
    }
    try {
      setDualDbActionLoading(true);
      setDualDbMsg(null);
      const res = await api.runDualDbFolderBackup();
      if (res?.status) setDualDbStatus(res.status);
      if (res && res.success) {
        setShowFolderFiles(true);
        const names = (res.files || []).map(f => f.name).join(', ');
        setDualDbMsg({
          type: 'success',
          message: `สำรองชุด (.db + .sql + รายการไฟล์) ลงโฟลเดอร์ Manual/ สำเร็จ (${names})`
        });
      } else {
        setDualDbMsg({ type: 'warning', message: res?.message || 'สำรองชุดฐานข้อมูลไม่สำเร็จ' });
      }
    } catch (err) {
      setDualDbMsg({ type: 'warning', message: err.message || 'เกิดข้อผิดพลาดระหว่างสำรองไฟล์' });
    } finally {
      setDualDbActionLoading(false);
    }
  };

  const loadUpdateStatus = async () => {
    try {
      const res = await api.getUpdateStatus();
      if (res && res.currentVersion) {
        setUpdateState(res);
      }
    } catch (e) {
      console.error('loadUpdateStatus error:', e);
    }
  };

  const handleCheckUpdateNow = async () => {
    try {
      setCheckingUpdate(true);
      setUpdateMsg(null);
      setUpdateProgress(null);
      const res = await api.checkForUpdates();
      setUpdateState(res);
      if (res?.hasUpdate) {
        setUpdateMsg({ type: 'info', message: `พบเวอร์ชันใหม่ v${res.latestVersion} พร้อมติดตั้ง (ข้อมูลคลังยาเดิมจะไม่ถูกเขียนทับ)` });
      } else if (res?.noReleaseYet) {
        setUpdateMsg({ type: 'info', message: `ยังไม่มี Release เผยแพร่บน GitHub (ปัจจุบันใช้งาน v${res.currentVersion})` });
      } else if (res?.offline) {
        setUpdateMsg({ type: 'warning', message: res.checkError || 'ไม่สามารถเชื่อมต่อ GitHub ได้ (ตรวจสอบการเชื่อมต่ออินเทอร์เน็ต)' });
      } else if (res?.success) {
        setUpdateMsg({ type: 'success', message: `ระบบเป็นเวอร์ชันล่าสุดแล้ว (v${res.currentVersion})` });
      }
    } catch (err) {
      setUpdateMsg({ type: 'warning', message: err.message || 'ตรวจสอบอัปเดตไม่สำเร็จ' });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleToggleAutoUpdatePref = async (field, nextVal) => {
    const nextCfg = { ...config, [field]: nextVal };
    setConfig(nextCfg);
    try {
      const res = await api.saveSettings({ [field]: nextVal });
      if (res && res.success) {
        setUpdateMsg({ type: 'success', message: 'บันทึกการตั้งค่า Auto-Update เรียบร้อยแล้ว' });
      } else {
        setConfig(prev => ({ ...prev, [field]: !nextVal }));
        setUpdateMsg({ type: 'warning', message: res?.message || 'ไม่สามารถบันทึกการตั้งค่าได้' });
      }
    } catch (err) {
      setConfig(prev => ({ ...prev, [field]: !nextVal }));
      setUpdateMsg({ type: 'warning', message: err.message });
    }
  };

  const waitForServerRestart = () => {
    setRestartingOverlay(true);
    let attempts = 0;
    const poll = async () => {
      attempts += 1;
      try {
        const res = await fetch('/api/health', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data && data.status === 'ok') {
            window.location.reload();
            return;
          }
        }
      } catch (e) {}
      if (attempts < 24) {
        setTimeout(poll, 1500);
      } else {
        setRestartingOverlay(false);
        setUpdateMsg({
          type: 'warning',
          message: 'รีสตาร์ทเซิร์ฟเวอร์ใช้เวลานานกว่าปกติ กรุณารอสักครู่แล้วกดรีเฟรชหน้าเว็บ (F5) หรือเปิดจากไอคอน Desktop ใหม่'
        });
      }
    };
    setTimeout(poll, 1800);
  };

  const handleApplyUpdate = async (force = false) => {
    const targetVer = updateState?.latestVersion || updateState?.currentVersion || 'ใหม่';
    const ok = window.confirm(
      (force
        ? `ยืนยันดาวน์โหลดและติดตั้งทับเวอร์ชันล่าสุด (v${targetVer}) ใช่หรือไม่?\n\n`
        : `ยืนยันอัปเดตระบบเป็นเวอร์ชัน v${targetVer} ใช่หรือไม่?\n\n`) +
      `• ระบบจะสำรองข้อมูล (Full Snapshot) ลงโฟลเดอร์ backup/ อัตโนมัติก่อนอัปเดต\n` +
      `• ไฟล์ config.json, mappings.json, ยอดยกมา, ใบรับยา และประวัติเบิกของหน่วยบริการจะไม่ถูกเขียนทับ\n` +
      `• หลังอัปเดตเสร็จ เซิร์ฟเวอร์จะรีสตาร์ทตัวเองอัตโนมัติ (ใช้เวลา ~3-5 วินาที)`
    );
    if (!ok) return;

    try {
      setApplyingUpdate(true);
      setUpdateMsg(null);
      setUpdateProgress({
        state: 'checking',
        step: 1,
        totalSteps: 7,
        percent: 5,
        label: 'กำลังเริ่มตรวจสอบและดาวน์โหลดแพ็กอัปเดต...',
        detail: `v${targetVer}`,
        downloadedMb: 0,
        totalMb: 0,
        targetVersion: targetVer
      });
      stopUpdateProgressPoll();
      updatePollRef.current = setInterval(async () => {
        try {
          const prog = await api.getUpdateProgress();
          if (prog && prog.success) {
            setUpdateProgress(prog);
          }
        } catch (e) {}
      }, 350);

      const res = await api.applySystemUpdate(force);
      if (res && res.success && res.restarting) {
        stopUpdateProgressPoll();
        setUpdateProgress({
          state: 'restarting',
          step: 7,
          totalSteps: 7,
          percent: 100,
          label: 'อัปเดตเสร็จสมบูรณ์ กำลังรีสตาร์ทเซิร์ฟเวอร์...',
          detail: `v${res.toVersion || targetVer}`,
          targetVersion: res.toVersion || targetVer
        });
        waitForServerRestart();
      } else if (res && res.requiresFullInstaller) {
        setUpdateMsg({
          type: 'warning',
          message: res.message || 'เวอร์ชันนี้มีการเพิ่มไลบรารีใหม่ กรุณาดาวน์โหลดตัวติดตั้ง Setup_JHCIS_DrugStore.exe',
          exeUrl: res.exeUrl || updateState?.release?.exeUrl || null
        });
      } else if (res && res.success && res.alreadyLatest) {
        setUpdateProgress(null);
        setUpdateMsg({ type: 'success', message: res.message });
        await loadUpdateStatus();
      } else {
        setUpdateMsg({ type: 'warning', message: res?.message || 'ไม่สามารถอัปเดตได้' });
      }
    } catch (err) {
      setUpdateProgress(prev => ({
        ...(prev || {}),
        state: 'error',
        label: 'อัปเดตไม่สำเร็จ',
        detail: err.message || 'เกิดข้อผิดพลาดระหว่างอัปเดต',
        error: err.message
      }));
      setUpdateMsg({ type: 'warning', message: err.message || 'เกิดข้อผิดพลาดระหว่างอัปเดต' });
    } finally {
      stopUpdateProgressPoll();
      setApplyingUpdate(false);
    }
  };

  const loadBackups = async () => {
    try {
      setBackupLoading(true);
      const res = await api.getBackups();
      if (res && res.success) {
        setBackupData({
          backupDir: res.backupDir || '',
          defaultBackupDir: res.defaultBackupDir || '',
          isCustomBackupDir: Boolean(res.isCustomBackupDir),
          totalFiles: res.totalFiles || 0,
          files: res.files || []
        });
      }
    } catch (e) {
      console.error('loadBackups error:', e);
    } finally {
      setBackupLoading(false);
    }
  };

  const handleBackupComplete = async (notice) => {
    setBackupNotice(notice);
    await loadBackups();
  };

  const handleSaveBackupDirectory = async (dirToSave) => {
    if (user?.role !== 'admin') {
      setBackupNotice({ type: 'error', message: 'การเปลี่ยนโฟลเดอร์สำรองข้อมูลหลักต้องใช้บัญชีผู้ดูแลระบบ (admin) เท่านั้น' });
      return;
    }
    try {
      setBackupActionLoading(true);
      setBackupNotice(null);
      const res = await api.setBackupDirectory(dirToSave, copyExistingBackups);
      if (res && res.success) {
        setBackupNotice({ type: 'success', message: res.message || 'อัปเดตโฟลเดอร์สำรองข้อมูลหลักเรียบร้อยแล้ว' });
        setShowEditBackupDir(false);
        await loadBackups();
      } else {
        setBackupNotice({ type: 'error', message: res?.message || 'ไม่สามารถเปลี่ยนโฟลเดอร์สำรองข้อมูลได้' });
      }
    } catch (e) {
      setBackupNotice({ type: 'error', message: e.message || 'เกิดข้อผิดพลาดในการเปลี่ยนโฟลเดอร์สำรองข้อมูล' });
    } finally {
      setBackupActionLoading(false);
    }
  };

  const handleRestore = async (file) => {
    if (user?.role !== 'admin') {
      setBackupNotice({ type: 'error', message: 'การกู้คืนข้อมูลต้องเข้าสู่ระบบด้วยบัญชีผู้ดูแลระบบ (admin) เท่านั้น' });
      return;
    }

    if (file.type === 'config') {
      const isConfirmed = window.confirm(`คุณต้องการกู้คืนการตั้งค่าระบบจากไฟล์ "${file.filename}" ใช่หรือไม่?\n\n⚠️ คำเตือน: การตั้งค่าปัจจุบันจะถูกแทนที่ด้วยไฟล์นี้ (รหัสผ่าน DB เดิมจะยังคงไว้)`);
      if (!isConfirmed) return;
      try {
        setBackupActionLoading(true);
        setBackupNotice(null);
        const res = await api.restoreBackup(file.filename);
        if (res && res.success) {
          setBackupNotice({ type: 'success', message: res.message || 'กู้คืนการตั้งค่าระบบเรียบร้อยแล้ว!' });
          await loadSettings();
          await loadBackups();
        } else {
          setBackupNotice({ type: 'error', message: res?.message || 'ไม่สามารถกู้คืนข้อมูลได้' });
        }
      } catch (e) {
        setBackupNotice({ type: 'error', message: e.message || 'เกิดข้อผิดพลาดในการกู้คืน' });
      } finally {
        setBackupActionLoading(false);
      }
      return;
    }

    try {
      setBackupActionLoading(true);
      setBackupNotice(null);
      const res = await api.previewRestoreBackup({ filename: file.filename });
      if (res?.success && res.data) {
        setRestoreSource({ kind: 'file', filename: file.filename, label: file.filename });
        setRestorePreview(res.data);
      } else {
        setBackupNotice({ type: 'error', message: res?.message || 'ไม่สามารถตรวจสอบไฟล์สำรองข้อมูลได้' });
      }
    } catch (e) {
      setBackupNotice({ type: 'error', message: e.message || 'เกิดข้อผิดพลาดในการตรวจสอบไฟล์สำรอง' });
    } finally {
      setBackupActionLoading(false);
    }
  };

  const handleImportSnapshotFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch (parseErr) {
        setBackupNotice({ type: 'error', message: `ไฟล์ "${file.name}" ไม่ใช่ JSON Snapshot ที่ถูกต้อง` });
        return;
      }

      if (!parsed || typeof parsed !== 'object') {
        setBackupNotice({ type: 'error', message: `โครงสร้างไฟล์ "${file.name}" ไม่ถูกต้อง (ต้องเป็น JSON Backup)` });
        return;
      }

      setBackupActionLoading(true);
      setBackupNotice(null);
      const res = await api.previewRestoreBackup({ snapshot: parsed, sourceFilename: file.name });
      if (res?.success && res.data) {
        setRestoreSource({ kind: 'snapshot', snapshot: parsed, label: file.name });
        setRestorePreview(res.data);
      } else {
        setBackupNotice({ type: 'error', message: res?.message || `ไม่พบข้อมูลคลังยาที่รองรับในไฟล์ "${file.name}"` });
      }
    } catch (err) {
      setBackupNotice({ type: 'error', message: err.message || 'เกิดข้อผิดพลาดในการตรวจสอบไฟล์สำรอง' });
    } finally {
      setBackupActionLoading(false);
      if (e.target) e.target.value = '';
    }
  };

  const handleConfirmRestore = async ({ mode, includeConfig }) => {
    if (!restoreSource) return;
    try {
      setBackupActionLoading(true);
      setBackupNotice(null);
      const res = restoreSource.kind === 'snapshot'
        ? await api.importBackupSnapshot(restoreSource.snapshot, includeConfig, mode, restoreSource.label)
        : await api.restoreBackup(restoreSource.filename, { mode, includeConfig });
      if (res && res.success) {
        setBackupNotice({
          type: 'success',
          message: res.message || `กู้คืนข้อมูลจาก "${restoreSource.label}" สำเร็จเรียบร้อย!`
        });
        setRestorePreview(null);
        setRestoreSource(null);
        if (includeConfig) await loadSettings();
        await loadBackups();
      } else {
        setBackupNotice({ type: 'error', message: res?.message || 'ไม่สามารถกู้คืนข้อมูลได้' });
      }
    } catch (err) {
      setBackupNotice({ type: 'error', message: err.message || 'เกิดข้อผิดพลาดในการกู้คืนข้อมูล' });
    } finally {
      setBackupActionLoading(false);
    }
  };

  const formatBytes = (bytes) => {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  };

  const formatDateTime = (isoStr) => {
    if (!isoStr) return '-';
    try {
      const d = new Date(isoStr);
      return d.toLocaleDateString('th-TH', {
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
  };

  const getTypeBadge = (type) => {
    switch (type) {
      case 'full_snapshot':
        return <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200">ภาพรวมระบบ (Snapshot)</span>;
      case 'config':
        return <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200">ตั้งค่าระบบ (Config)</span>;
      case 'mappings':
        return <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">การจับคู่ยา (Mappings)</span>;
      case 'stock_counts':
        return <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">ตรวจนับสต็อก (Counts)</span>;
      case 'drug_settings':
        return <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">ค่ายาเฉพาะ (Settings)</span>;
      case 'receipts':
        return <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-teal-100 text-teal-800 border border-teal-200">ใบรับยา (Receipts)</span>;
      case 'substock_transfers':
        return <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-cyan-100 text-cyan-800 border border-cyan-200">เบิกคลังใน (QR)</span>;
      case 'fiscal_years':
        return <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-violet-100 text-violet-800 border border-violet-200">ปีงบประมาณ</span>;
      case 'catalogue':
        return <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-sky-100 text-sky-800 border border-sky-200">Drug Catalogue</span>;
      default:
        return <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-800 border border-slate-200">{type}</span>;
    }
  };

  const loadSettings = async () => {
    try {
      setLoading(true);
      const res = await api.getSettings();
      if (res.success) {
        setConfig(prev => ({ ...prev, ...res.data, _mode: res.mode, _schema: res.schema }));
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleTest = async () => {
    try {
      setTesting(true);
      setTestResult(null);
      const res = await api.testConnection(config);
      setTestResult(res);
    } catch (err) {
      setTestResult({ success: false, message: err.message });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      setLoading(true);
      setSaveResult(null);
      const res = await api.saveSettings(config);
      if (res.success) {
        const isLiveNow = res.data.isConnected;
        setSaveResult({
          success: true,
          message: res.message || (isLiveNow ? 'บันทึกสำเร็จ!' : 'บันทึกเรียบร้อย')
        });
        if (onConfigUpdated) onConfigUpdated(res.data);

        // บังคับ re-login เฉพาะเมื่อมีการแก้ "การเชื่อมต่อฐานข้อมูล" จริง (บันทึกข้อมูลหน่วยบริการต้องไม่เด้งออก)
        if (res.connectionChanged && isLiveNow && onRequireRelogin) {
          setTimeout(() => {
            onRequireRelogin();
          }, 1200);
        }
      } else {
        // แสดงข้อผิดพลาดเสมอ (เดิมเงียบ — ผู้ใช้ไม่รู้ว่าบันทึกไม่ได้)
        setSaveResult({ success: false, message: res.message || `บันทึกไม่สำเร็จ (HTTP error)` });
      }
    } catch (err) {
      setSaveResult({ success: false, message: err.message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 py-5 sm:py-6 space-y-5">

      {/* Title */}
      <div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight flex items-center space-x-2">
          <span>ตั้งค่าระบบ — การเชื่อมต่อ JHCIS และข้อมูลหน่วยบริการ</span>
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          เชื่อมต่อ MySQL/MariaDB ของ JHCIS เพื่อ<b>อ่านข้อมูลอย่างเดียว</b> (ระบบไม่เขียนลง jhcisdb — ข้อมูลที่บันทึกทั้งหมดอยู่ในเครื่องนี้)
        </p>
      </div>

      {/* สถานะ Schema JHCIS — ตารางที่ขาดจะทำให้บางฟีเจอร์ใช้ไม่ได้ */}
      {config._schema && (config._schema.requiredMissing?.length > 0 || config._schema.optionalMissing?.length > 0) && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 text-xs text-amber-900 space-y-1">
          <div className="font-bold flex items-center space-x-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            <span>ตรวจพบโครงสร้างฐานข้อมูล JHCIS ที่ไม่ครบ</span>
          </div>
          {config._schema.requiredMissing?.length > 0 && (
            <p>ตารางที่จำเป็นขาด: <b>{config._schema.requiredMissing.join(', ')}</b> — ฟีเจอร์ที่เกี่ยวข้องจะใช้งานไม่ได้</p>
          )}
          {config._schema.optionalMissing?.length > 0 && (
            <p>ตารางเสริมที่ไม่พบ: {config._schema.optionalMissing.join(', ')} — ระบบใช้ใบรับยาของตัวเองแทน/ซ่อนฟีเจอร์ที่เกี่ยวข้อง</p>
          )}
        </div>
      )}

      {/* ข้อมูลหน่วยบริการ — ใช้บนรายงานและหัวเอกสาร (ตั้งต่อหน่วย ไม่ hardcode) */}
      <form onSubmit={handleSave} className="bg-white rounded-xl border border-slate-200 p-6 shadow-2xs space-y-5">
        <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2 pb-3 border-b border-slate-200">
          <Building className="w-4 h-4 text-emerald-600" />
          <span>ข้อมูลหน่วยบริการ (แสดงบนรายงานและเอกสาร)</span>
        </h3>
        <p className="text-[11px] text-slate-500 -mt-2">
          เจ้าหน้าที่ทุกบัญชีบันทึกส่วนนี้ได้ • ส่วน "การเชื่อมต่อ JHCIS/โหมดระบบ" ด้านล่างต้องใช้บัญชีผู้ดูแลระบบ (admin — ดูรายชื่อที่ backend/config.json)
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">รหัสหน่วยบริการ (PCU Code)</label>
            <input
              type="text"
              value={config.pcucode || ''}
              onChange={(e) => setConfig(prev => ({ ...prev, pcucode: e.target.value }))}
              placeholder="เว้นว่าง = ตรวจจับจากฐานข้อมูล JHCIS"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono bg-slate-50 focus:bg-white focus:outline-emerald-500"
            />
            <span className="text-[10px] text-slate-400">ตรวจจับอัตโนมัติ: {config.detectedPcucode || 'ยังไม่พบ'}</span>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">ชื่อสถานบริการ</label>
            <input
              type="text"
              value={config.pcuname || ''}
              onChange={(e) => setConfig(prev => ({ ...prev, pcuname: e.target.value }))}
              placeholder="เช่น รพ.สต.ตัวอย่าง"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-emerald-500"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">ที่ตั้ง (ตำบล/อำเภอ/จังหวัด)</label>
            <input
              type="text"
              value={config.pcuAddress || ''}
              onChange={(e) => setConfig(prev => ({ ...prev, pcuAddress: e.target.value }))}
              placeholder="เช่น ต.ตัวอย่าง อ.ตัวอย่าง จ.ตัวอย่าง"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-emerald-500"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">รพ.แม่ข่าย (ใช้เป็นผู้ส่งมอบเริ่มต้น)</label>
            <input
              type="text"
              value={config.motherHospital || ''}
              onChange={(e) => setConfig(prev => ({ ...prev, motherHospital: e.target.value }))}
              placeholder="เช่น โรงพยาบาลแม่ข่ายของหน่วย"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-emerald-500"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">แหล่งข้อมูลรับเข้า (Receipt Source)</label>
            <select
              value={config.receiptSource || 'local'}
              onChange={(e) => setConfig(prev => ({ ...prev, receiptSource: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-emerald-500"
            >
              <option value="local">ใบรับยาของระบบ (แนะนำ — ป้องกันนับซ้ำ)</option>
              <option value="jhcis">ตาราง drugstorereceive ของ JHCIS (ถ้าหน่วยบันทึกใน JHCIS อยู่แล้ว)</option>
              <option value="both">รวมทั้งสองแหล่ง (ระวัง: อาจนับซ้ำ)</option>
            </select>
          </div>
        </div>

        {/* กำหนดวันเปิดคลังยาใน (อนุญาตให้ลงเบิกเฉพาะวันที่เลือก) */}
        <div className="bg-indigo-50/50 border border-indigo-200 rounded-xl p-3.5 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 font-bold text-indigo-950 cursor-pointer">
              <input
                type="checkbox"
                checked={config.substockLockDaysEnabled !== false}
                disabled={user?.role !== 'admin'}
                onChange={(e) => setConfig(prev => ({ ...prev, substockLockDaysEnabled: e.target.checked }))}
                className="rounded border-indigo-300 text-indigo-600"
              />
              <span>🔒 ล็อกวันเปิดคลังยาใน (อนุญาตให้ลงเบิกเฉพาะวันที่กำหนด)</span>
            </label>
            {user?.role !== 'admin' && (
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-200 text-slate-600">แก้ไขได้เฉพาะ Admin</span>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: 1, label: 'จันทร์' },
              { id: 2, label: 'อังคาร' },
              { id: 3, label: 'พุธ' },
              { id: 4, label: 'พฤหัสบดี' },
              { id: 5, label: 'ศุกร์' },
              { id: 6, label: 'เสาร์' },
              { id: 0, label: 'อาทิตย์' }
            ].map(day => {
              const allowed = Array.isArray(config.substockAllowedDays) ? config.substockAllowedDays : [1];
              const active = allowed.includes(day.id);
              const disabled = user?.role !== 'admin' || config.substockLockDaysEnabled === false;
              return (
                <button
                  key={day.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    if (disabled) return;
                    const next = active
                      ? allowed.filter(d => d !== day.id)
                      : [...allowed, day.id].sort((a, b) => a - b);
                    if (next.length === 0) return; // อย่างน้อย 1 วัน
                    setConfig(prev => ({ ...prev, substockAllowedDays: next }));
                  }}
                  className={`px-3 py-1 rounded-lg border text-xs font-bold transition-colors ${
                    active && config.substockLockDaysEnabled !== false
                      ? 'bg-indigo-600 text-white border-indigo-700 shadow-2xs'
                      : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                  } ${disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                >
                  วัน{day.label}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-indigo-800">
            ค่าเริ่มต้น: <strong>เฉพาะวันจันทร์</strong> — หากเลือกวันอื่น ระบบทั้งหน้าเบิก QR บนคอมและมือถือ รวมถึง API จะบล็อกการบันทึกเบิกทันที
          </p>
        </div>

        {/* สวิตช์ fallback */}
        <div className="flex items-start space-x-2.5 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
          <input
            type="checkbox"
            id="autoFallback"
            checked={Boolean(config.autoFallbackToDemo)}
            onChange={(e) => setConfig(prev => ({ ...prev, autoFallbackToDemo: e.target.checked }))}
            className="mt-0.5"
          />
          <label htmlFor="autoFallback" className="text-xs text-slate-700">
            <span className="font-semibold flex items-center space-x-1">
              <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
              <span>อนุญาตให้สลับไปโหมดจำลองอัตโนมัติเมื่อต่อ JHCIS ไม่ได้ (ไม่แนะนำ)</span>
            </span>
            <span className="text-slate-500 block mt-0.5">
              ปิดไว้ = ถ้าเชื่อมต่อไม่ได้ ระบบจะบล็อกการใช้งานและแจ้งเตือนชัดเจน (ป้องกันการใช้ข้อมูลจำลองไปตัดสินใจเบิก-จ่ายจริง)
            </span>
          </label>
        </div>

        <h3 className="text-sm font-bold text-slate-800 flex items-center space-x-2 pb-3 pt-3 border-b border-slate-200">
          <Database className="w-4 h-4 text-emerald-600" />
          <span>พารามิเตอร์การเชื่อมต่อ JHCIS MySQL (อ่านอย่างเดียว)</span>
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              IP Address เครื่อง Server JHCIS
            </label>
            <input
              type="text"
              value={config.host}
              onChange={(e) => setConfig(prev => ({ ...prev, host: e.target.value }))}
              placeholder="192.168.1.xxx หรือ 127.0.0.1"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono bg-slate-50 focus:bg-white focus:outline-emerald-500"
            />
            <span className="text-[10px] text-slate-400">ไอพีเครื่องแม่ข่าย JHCIS ใน รพ.สต.</span>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Port
            </label>
            <input
              type="number"
              value={config.port}
              onChange={(e) => setConfig(prev => ({ ...prev, port: Number(e.target.value) }))}
              placeholder="3333"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono bg-slate-50 focus:bg-white focus:outline-emerald-500"
            />
            <span className="text-[10px] text-slate-400">JHCIS ค่าเริ่มต้นคือพอร์ต 3333 (หรือ 3306)</span>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              ชื่อฐานข้อมูล (Database Name)
            </label>
            <input
              type="text"
              value={config.database}
              onChange={(e) => setConfig(prev => ({ ...prev, database: e.target.value }))}
              placeholder="jhcisdb"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono bg-slate-50 focus:bg-white focus:outline-emerald-500"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              รหัสภาษา (Charset)
            </label>
            <select
              value={config.charset}
              onChange={(e) => setConfig(prev => ({ ...prev, charset: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono bg-slate-50 focus:bg-white focus:outline-emerald-500"
            >
              <option value="tis620">tis620 (JHCIS ดั้งเดิมภาษาไทย)</option>
              <option value="utf8mb4">utf8mb4 / utf8 (JHCIS แปลง UTF-8)</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Database Username
            </label>
            <input
              type="text"
              value={config.user}
              onChange={(e) => setConfig(prev => ({ ...prev, user: e.target.value }))}
              placeholder="root"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono bg-slate-50 focus:bg-white focus:outline-emerald-500"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Database Password
            </label>
            <input
              type="password"
              value={config.password}
              onChange={(e) => setConfig(prev => ({ ...prev, password: e.target.value }))}
              placeholder="รหัสผ่านฐานข้อมูล MySQL"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono bg-slate-50 focus:bg-white focus:outline-emerald-500"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              โหมดการทำงาน
            </label>
            <select
              value={config.mode || 'live'}
              onChange={(e) => setConfig(prev => ({ ...prev, mode: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-emerald-500"
            >
              <option value="live">Live — เชื่อมต่อ JHCIS จริง (อ่านอย่างเดียว)</option>
              <option value="demo">Demo — ข้อมูลจำลอง (สำหรับฝึกใช้/สาธิต)</option>
            </select>
            <span className="text-[10px] text-slate-400">สถานะปัจจุบัน: {config._mode === 'live' ? 'เชื่อมต่อจริงสำเร็จ' : config._mode === 'demo' ? 'จำลอง' : 'live แต่เชื่อมต่อไม่ได้'}</span>
          </div>

          <div className="sm:col-span-2 pt-1">
            <label className="block font-semibold text-slate-700 mb-1">
              รายชื่อผู้ดูแลระบบเพิ่มเติม (Admin Usernames)
            </label>
            <input
              type="text"
              value={Array.isArray(config.admins) ? config.admins.join(', ') : (config.admins || '')}
              onChange={(e) => setConfig(prev => ({
                ...prev,
                admins: e.target.value.split(',').map(s => s.trim()).filter(Boolean)
              }))}
              placeholder="เช่น 1Palawat, pharmacy_head, it_admin (คั่นด้วยเครื่องหมายจุลภาค ,)"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono bg-slate-50 focus:bg-white focus:outline-emerald-500"
            />
            <span className="text-[11px] text-slate-500 block mt-1">
              💡 <b>หมายเหตุ:</b> ผู้ใช้ใน JHCIS ที่มีระดับสิทธิ์ผู้ดูแลระบบ (grouplevel = 1) จะได้รับสิทธิ์ Admin โดยอัตโนมัติอยู่แล้ว หรือสามารถระบุ Username อื่นๆ เพิ่มเติมในช่องนี้ได้
            </span>
          </div>
        </div>

        {/* Test Result Message */}
        {testResult && (
          <div className={`p-4 rounded-xl text-xs flex items-center space-x-2 border ${
            testResult.success 
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800' 
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}>
            {testResult.success ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{testResult.message}</span>
          </div>
        )}

        {/* Save Result Message */}
        {saveResult && (
          <div className={`p-4 rounded-xl text-xs border flex items-center justify-between ${
            saveResult.success
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}>
            <div className="flex items-center space-x-2">
              {saveResult.success
                ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                : <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />}
              <span className="font-semibold">{saveResult.message}</span>
            </div>
            {saveResult.success && config.mode === 'live' && (
              <button
                type="button"
                onClick={onRequireRelogin}
                className="flex items-center space-x-1 px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[11px] font-bold"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>เข้าสู่ระบบด้วย User JHCIS ตอนนี้</span>
              </button>
            )}
          </div>
        )}

        {/* Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200">
          <button
            type="button"
            onClick={handleTest}
            disabled={testing}
            className="flex items-center space-x-1.5 px-4 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
          >
            <Activity className="w-4 h-4 text-emerald-600" />
            <span>{testing ? 'กำลังทดสอบ...' : 'ทดสอบการเชื่อมต่อ JHCIS'}</span>
          </button>

          <button
            type="submit"
            disabled={loading}
            className="flex items-center space-x-1.5 px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-xs transition-colors"
          >
            <Save className="w-4 h-4" />
            <span>{loading ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่า & เริ่มใช้งาน JHCIS'}</span>
          </button>
        </div>

      </form>

      {/* ------------------------------------------------------------- */}
      {/* ระบบอัปเดตอัตโนมัติผ่าน GitHub Releases (GitHub Auto-Update) */}
      {/* ------------------------------------------------------------- */}
      <div className="bg-white rounded-2xl shadow-xs border border-slate-200 overflow-hidden">
        <div className="p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-indigo-50/60 via-sky-50/40 to-white">
          <div className="flex items-center space-x-3">
            <div className="p-2.5 bg-indigo-600 text-white rounded-xl shadow-xs">
              <RefreshCw className={`w-5 h-5 ${checkingUpdate || applyingUpdate ? 'animate-spin' : ''}`} />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-800 flex flex-wrap items-center gap-2">
                <span>อัปเดตระบบอัตโนมัติผ่าน GitHub (Auto-Update)</span>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-200 font-mono">
                  v{updateState?.currentVersion || config.version || '1.1.0'}
                  {updateState?.currentBuildNumber ? ` · Build #${updateState.currentBuildNumber}` : ''}
                </span>
                {updateState?.currentGitSha && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-100 text-slate-600 border border-slate-200">
                    {updateState.currentGitSha}
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                ทุก รพ.สต. / หน่วยบริการที่เชื่อมต่ออินเทอร์เน็ตสามารถอัปเดตจาก GitHub <code className="bg-slate-100 px-1.5 py-0.5 rounded text-indigo-700 font-mono font-semibold">{updateState?.updateRepo || config.updateRepo || 'fightmpt-oss/drug-store'}</code> ได้โดยไม่ต้องลง Git และไม่ทับข้อมูลคลังยาเดิม
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCheckUpdateNow}
            disabled={checkingUpdate || applyingUpdate}
            className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-lg text-xs font-bold flex items-center space-x-1.5 shadow-xs transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
            <span>{checkingUpdate ? 'กำลังตรวจสอบ...' : 'ตรวจสอบเวอร์ชันใหม่'}</span>
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {/* สวิตช์ตั้งค่า Auto-Update */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="flex items-start space-x-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={config.autoUpdateOnLaunch !== false}
                onChange={(e) => handleToggleAutoUpdatePref('autoUpdateOnLaunch', e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <div>
                <div className="font-bold text-slate-800">อัปเดตอัตโนมัติเมื่อเปิดผ่านไอคอน Desktop</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  เช็กและติดตั้งอัปเดตทันทีก่อนเปิดโปรแกรม (ข้ามเงียบอัตโนมัติภายใน ~3 วิ หากไม่มีเน็ต)
                </div>
              </div>
            </label>

            <label className="flex items-start space-x-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={config.autoCheckUpdates !== false}
                onChange={(e) => handleToggleAutoUpdatePref('autoCheckUpdates', e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <div>
                <div className="font-bold text-slate-800">ตรวจเวอร์ชันใหม่อัตโนมัติสำหรับเครื่อง Server</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  เครื่อง Server ที่เปิดทิ้งไว้จะเช็กอัปเดตในเบื้องหลังและแจ้งแถบด้านบนเมื่อมีเวอร์ชันใหม่
                </div>
              </div>
            </label>
          </div>

          {/* แถบความคืบหน้าการดาวน์โหลดและติดตั้งอัปเดตแบบเรียลไทม์ */}
          {(applyingUpdate || restartingOverlay || (updateProgress && !['idle', 'done'].includes(updateProgress.state))) && (() => {
            const pct = Math.max(0, Math.min(100, Number(updateProgress?.percent) || 0));
            const isErr = updateProgress?.state === 'error';
            const step = Number(updateProgress?.step) || 0;
            const totalSteps = Number(updateProgress?.totalSteps) || 7;
            return (
              <div className={`p-4 rounded-xl border space-y-2.5 ${
                isErr ? 'bg-rose-50/80 border-rose-200' : 'bg-emerald-50/60 border-emerald-200'
              }`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {!isErr && (
                      <span className="inline-block w-3.5 h-3.5 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin shrink-0" />
                    )}
                    {step > 0 && (
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                        isErr ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-800'
                      }`}>
                        ขั้นตอน {step}/{totalSteps}
                      </span>
                    )}
                    <span className={`font-bold text-xs truncate ${isErr ? 'text-rose-800' : 'text-emerald-950'}`}>
                      {updateProgress?.label || 'กำลังดำเนินการอัปเดต...'}
                    </span>
                  </div>
                  <span className={`font-extrabold text-sm tabular-nums ${isErr ? 'text-rose-700' : 'text-emerald-700'}`}>
                    {pct}%
                  </span>
                </div>

                <div className="w-full h-2.5 bg-white/90 rounded-full overflow-hidden border border-slate-200/70">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ease-out ${
                      isErr ? 'bg-rose-500' : 'bg-gradient-to-r from-emerald-500 to-teal-500'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span className="truncate">{updateProgress?.detail || ''}</span>
                  {updateProgress?.state === 'downloading' && Number(updateProgress?.downloadedMb) > 0 && (
                    <span className="font-semibold tabular-nums text-emerald-800 shrink-0">
                      {Number(updateProgress.downloadedMb).toFixed(2)}
                      {Number(updateProgress?.totalMb) > 0 ? ` / ${Number(updateProgress.totalMb).toFixed(2)} MB` : ' MB'}
                    </span>
                  )}
                </div>
              </div>
            );
          })()}

          {/* ข้อความแจ้งผล */}
          {updateMsg && (
            <div className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
              updateMsg.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : updateMsg.type === 'info'
                  ? 'bg-indigo-50 border-indigo-200 text-indigo-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}>
              <div className="flex items-center space-x-2">
                {updateMsg.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                )}
                <span className="font-medium">{updateMsg.message}</span>
              </div>
              {updateMsg.exeUrl && (
                <a
                  href={updateMsg.exeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center space-x-1 px-3 py-1 bg-indigo-600 text-white rounded-lg font-bold text-[11px] hover:bg-indigo-700"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>ดาวน์โหลดตัวติดตั้งเต็ม (.exe)</span>
                </a>
              )}
            </div>
          )}

          {/* การ์ดแสดงผลเวอร์ชันล่าสุด */}
          {updateState?.hasUpdate ? (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-sm text-indigo-950 flex items-center space-x-2">
                    <Sparkles className="w-4 h-4 text-indigo-600" />
                    <span>
                      มีเวอร์ชันใหม่พร้อมอัปเดต: v{updateState.latestVersion}
                      {updateState.latestBuildNumber ? ` (Build #${updateState.latestBuildNumber})` : ''}
                      {updateState.latestGitSha ? ` · ${updateState.latestGitSha}` : ''}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    เผยแพร่เมื่อ: {updateState.release?.publishedAt ? formatDateTime(updateState.release.publishedAt) : '-'}
                    {updateState.release?.zipSize ? ` • ขนาดแพ็กอัปเดต ${formatBytes(updateState.release.zipSize)}` : ''}
                  </div>
                </div>

                {updateState.release?.htmlUrl && (
                  <a
                    href={updateState.release.htmlUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center space-x-1 text-indigo-700 hover:text-indigo-900 font-semibold text-[11px] underline"
                  >
                    <span>ดูรายละเอียดบน GitHub</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              {updateState.release?.body && (
                <pre className="bg-white/90 border border-indigo-100 rounded-lg p-3 text-[11px] text-slate-700 whitespace-pre-wrap font-sans max-h-40 overflow-y-auto">
                  {updateState.release.body}
                </pre>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-[11px] text-emerald-700 font-medium">
                  🛡️ สำรองข้อมูลทั้งระบบอัตโนมัติก่อนอัปเดต • รักษา config.json, mappings.json และ localdb ครบ 100%
                </span>

                {(user?.role === 'admin' || updateState?.isAdmin) ? (
                  <button
                    type="button"
                    onClick={() => handleApplyUpdate(false)}
                    disabled={applyingUpdate || restartingOverlay}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-lg text-xs font-bold flex items-center space-x-1.5 shadow-xs transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>
                      {applyingUpdate
                        ? 'กำลังดาวน์โหลดและติดตั้ง...'
                        : `อัปเดตและรีสตาร์ทระบบทันที (v${updateState.latestVersion}${updateState.latestBuildNumber ? ` #${updateState.latestBuildNumber}` : ''})`}
                    </span>
                  </button>
                ) : (
                  <span className="text-[11px] text-amber-800 bg-amber-100 px-2.5 py-1 rounded-lg font-semibold">
                    * กรุณาเข้าสู่ระบบด้วยบัญชี Admin เพื่อกดอัปเดตและรีสตาร์ทเซิร์ฟเวอร์
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 bg-slate-50 px-3.5 py-2.5 rounded-xl border border-slate-200">
              <div className="flex items-center space-x-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  {updateState?.noReleaseYet
                    ? `พร้อมรับอัปเดตผ่าน GitHub Releases แล้ว (ยังไม่มี Release ที่ tag ไว้บน GitHub — ปัจจุบัน v${updateState.currentVersion})`
                    : updateState?.offline
                      ? `เวอร์ชันปัจจุบัน v${updateState?.currentVersion || '1.1.0'} (ไม่สามารถเช็ก GitHub ได้ในขณะนี้ — ทำงานออฟไลน์ได้ตามปกติ)`
                      : `ระบบเป็นเวอร์ชันล่าสุดแล้ว (v${updateState?.currentVersion || '1.1.0'}${updateState?.currentBuildNumber ? ` · Build #${updateState.currentBuildNumber}` : ''})`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {updateState?.lastCheckedAt && (
                  <span className="text-slate-400">ตรวจล่าสุด: {formatDateTime(updateState.lastCheckedAt)}</span>
                )}
                {(user?.role === 'admin' || updateState?.isAdmin) && !updateState?.noReleaseYet && !updateState?.offline && (
                  <button
                    type="button"
                    onClick={() => handleApplyUpdate(true)}
                    disabled={applyingUpdate || restartingOverlay}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 disabled:opacity-60 text-sky-700 font-bold text-[11px] transition-colors"
                  >
                    <Download className="w-3 h-3" />
                    <span>อัพเดทซ้ำ / ติดตั้งทับเวอร์ชันล่าสุด</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Overlay แสดงสถานะขณะกำลังรีสตาร์ทหลังอัปเดต */}
      {restartingOverlay && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl border border-slate-200 text-center space-y-3">
            <div className="w-10 h-10 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin mx-auto" />
            <h3 className="text-base font-bold text-slate-900">
              กำลังรีสตาร์ทเซิร์ฟเวอร์เป็นเวอร์ชันใหม่{updateProgress?.targetVersion ? ` (v${updateProgress.targetVersion})` : ''}...
            </h3>
            <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
              <div className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full transition-all duration-300" style={{ width: '100%' }} />
            </div>
            <div className="text-xs font-bold text-emerald-700 tabular-nums">100% — ติดตั้งเสร็จสมบูรณ์</div>
            <p className="text-xs text-slate-600">
              กรุณารอสักครู่ (ประมาณ 3-5 วินาที) ระบบจะเปิดหน้าจอเวอร์ชันใหม่ให้อัตโนมัติเมื่อเซิร์ฟเวอร์พร้อมใช้งาน
            </p>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* ฐานข้อมูลคู่ (SQLite + MySQL drugstore_data) & ซิงก์หลายเครื่อง */}
      {/* ------------------------------------------------------------- */}
      <div className="bg-white rounded-2xl shadow-xs border border-slate-200 overflow-hidden">
        <div className="p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-sky-50/70 via-cyan-50/30 to-white">
          <div className="flex items-center space-x-3">
            <div className="p-2.5 bg-sky-600 text-white rounded-xl shadow-xs">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-800 flex flex-wrap items-center gap-2">
                <span>ฐานข้อมูลคู่ (SQLite + MySQL <code className="font-mono text-sky-700">drugstore_data</code>)</span>
                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  dualDbStatus?.mysql?.available
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}>
                  {dualDbStatus?.mysql?.available
                    ? `MySQL ออนไลน์ · ซิงก์ทุก ${dualDbStatus?.mysql?.autoSyncIntervalSec || 60} วิ`
                    : 'โหมด SQLite (MySQL ออฟไลน์/Demo)'}
                </span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                เก็บคู่ขนานทั้งไฟล์ SQLite <code className="bg-slate-100 px-1.5 py-0.5 rounded font-mono text-slate-700">backup/drugstore.db</code> และฐาน MySQL กลางแยกจาก <code className="font-mono text-emerald-700">jhcisdb</code> (ไม่แก้ไข <code className="font-mono">jhcisdb</code> 100%)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={loadDualDbStatus}
            disabled={dualDbLoading || dualDbActionLoading}
            className="px-3 py-1.5 text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg text-xs flex items-center space-x-1.5 shadow-xs transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${dualDbLoading ? 'animate-spin text-sky-600' : ''}`} />
            <span>รีเฟรชสถานะ</span>
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {/* Summary strip */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold text-slate-800 flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>SQLite ในโฟลเดอร์ Backup</span>
                </div>
                <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                  {dualDbStatus?.sqlite?.dbPath || 'backup/drugstore.db'}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="font-extrabold text-emerald-700 tabular-nums">{(dualDbStatus?.sqlite?.totalRows ?? 0).toLocaleString()} แถว</div>
                <div className="text-[10px] text-slate-400 tabular-nums">
                  {dualDbStatus?.sqlite?.exists ? formatBytes(dualDbStatus.sqlite.sizeBytes) : 'ยังไม่สร้าง'}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold text-sky-900 flex items-center gap-1.5">
                  <Server className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                  <span>MySQL กลาง: {dualDbStatus?.mysql?.database || 'drugstore_data'}</span>
                </div>
                <div className="text-[11px] font-mono text-slate-600 truncate mt-0.5">
                  {dualDbStatus?.mysql?.host || '-'}:{dualDbStatus?.mysql?.port || 3333}
                  {dualDbStatus?.mysql?.lastSyncAt ? ` · ซิงก์ล่าสุด ${formatDateTime(dualDbStatus.mysql.lastSyncAt)}` : ''}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="font-extrabold text-sky-700 tabular-nums">
                  {dualDbStatus?.mysql?.available ? `${(dualDbStatus.mysql.totalRows ?? 0).toLocaleString()} แถว` : '-'}
                </div>
                <div className="text-[10px] text-slate-500">
                  {dualDbStatus?.mysql?.available ? 'พร้อมใช้งาน' : 'SQLite ทำงานแทน'}
                </div>
              </div>
            </div>
          </div>

          {dualDbMsg && (
            <div className={`p-3 rounded-xl border flex items-center gap-2 ${
              dualDbMsg.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}>
              {dualDbMsg.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              )}
              <span className="font-medium break-all">{dualDbMsg.message}</span>
            </div>
          )}

          {/* 11-Table comparison */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="max-h-60 overflow-y-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-[11px] text-slate-600">
                  <tr>
                    <th className="py-2 px-3 font-bold">ชื่อตาราง</th>
                    <th className="py-2 px-3 font-bold">ข้อมูลที่จัดเก็บ</th>
                    <th className="py-2 px-3 font-bold text-right">SQLite</th>
                    <th className="py-2 px-3 font-bold text-right">MySQL (drugstore_data)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-[11px]">
                  {(dualDbStatus?.tables || []).map(t => (
                    <tr key={t.table} className="hover:bg-slate-50/80">
                      <td className="py-1.5 px-3 font-mono font-semibold text-slate-700">{t.table}</td>
                      <td className="py-1.5 px-3 text-slate-600">{t.label}</td>
                      <td className="py-1.5 px-3 text-right font-bold tabular-nums text-emerald-700">{Number(t.sqliteCount || 0).toLocaleString()}</td>
                      <td className="py-1.5 px-3 text-right font-bold tabular-nums text-sky-700">
                        {t.mysqlCount !== null && t.mysqlCount !== undefined ? Number(t.mysqlCount).toLocaleString() : '-'}
                      </td>
                    </tr>
                  ))}
                  {(!dualDbStatus?.tables || dualDbStatus.tables.length === 0) && (
                    <tr>
                      <td colSpan={4} className="py-4 text-center text-slate-400">กำลังโหลดข้อมูลตาราง...</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleDualDbSync('to_mysql')}
              disabled={dualDbActionLoading || user?.role !== 'admin'}
              className="px-3.5 py-2 bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white rounded-lg font-bold flex items-center gap-1.5 shadow-xs transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>ซิงก์ขึ้น MySQL ทันที</span>
            </button>
            <button
              type="button"
              onClick={() => handleDualDbSync('from_mysql')}
              disabled={dualDbActionLoading || user?.role !== 'admin'}
              className="px-3.5 py-2 bg-white hover:bg-sky-50 disabled:opacity-50 text-sky-700 border border-sky-300 rounded-lg font-bold flex items-center gap-1.5 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>ดึงจาก MySQL กลับมา</span>
            </button>
            <button
              type="button"
              onClick={() => handleDualDbSync('both')}
              disabled={dualDbActionLoading || user?.role !== 'admin'}
              className="px-3.5 py-2 bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white rounded-lg font-bold flex items-center gap-1.5 shadow-xs transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${dualDbActionLoading ? 'animate-spin' : ''}`} />
              <span>ซิงก์ 2 ทิศทาง</span>
            </button>
            <button
              type="button"
              onClick={handleRunFolderBackup}
              disabled={dualDbActionLoading || user?.role !== 'admin'}
              className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg font-bold flex items-center gap-1.5 shadow-xs transition-colors"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>สำรองชุด (.db + .sql + รายการไฟล์) ทันที</span>
            </button>
            {user?.role === 'admin' && dualDbStatus?.sqlite?.exists && (
              <a
                href={api.getSqliteDownloadUrl()}
                className="px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg font-bold flex items-center gap-1.5 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>ดาวน์โหลด SQLite (.db)</span>
              </a>
            )}
          </div>

          {/* Visible Auto_Daily / Manual Folder Files */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-slate-700 flex items-center gap-1.5">
                <FolderCheck className="w-4 h-4 text-indigo-600" />
                <span>ไฟล์สำรองใน <code className="font-mono">Auto_Daily/</code> และ <code className="font-mono">Manual/</code> ({dualDbStatus?.backupFolder?.files?.length || 0} ไฟล์)</span>
              </div>
              <button
                type="button"
                onClick={() => setShowFolderFiles(v => !v)}
                className="text-indigo-700 hover:text-indigo-900 font-semibold text-[11px] underline"
              >
                {showFolderFiles ? 'ซ่อนรายการ' : 'แสดงรายการไฟล์'}
              </button>
            </div>
            {showFolderFiles && (
              <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-lg bg-white">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="py-1.5 px-2.5">โฟลเดอร์</th>
                      <th className="py-1.5 px-2.5">ชื่อไฟล์</th>
                      <th className="py-1.5 px-2.5 text-right">ขนาด</th>
                      <th className="py-1.5 px-2.5">เวลา</th>
                      <th className="py-1.5 px-2.5 text-center">โหลด</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(dualDbStatus?.backupFolder?.files || []).map(f => (
                      <tr key={`${f.folder}/${f.name}`} className="hover:bg-slate-50">
                        <td className="py-1.5 px-2.5">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            f.folder === 'Auto_Daily' ? 'bg-emerald-100 text-emerald-800' : 'bg-indigo-100 text-indigo-800'
                          }`}>{f.folder}</span>
                        </td>
                        <td className="py-1.5 px-2.5 font-mono text-slate-700">{f.name}</td>
                        <td className="py-1.5 px-2.5 text-right tabular-nums text-slate-600">{formatBytes(f.sizeBytes)}</td>
                        <td className="py-1.5 px-2.5 text-slate-500">{formatDateTime(f.modifiedAt)}</td>
                        <td className="py-1.5 px-2.5 text-center">
                          {user?.role === 'admin' ? (
                            <a
                              href={api.getDualDbFolderFileUrl(f.folder, f.name)}
                              className="inline-flex items-center px-2 py-0.5 rounded bg-sky-50 hover:bg-sky-100 text-sky-700 font-bold"
                            >
                              โหลด
                            </a>
                          ) : '-'}
                        </td>
                      </tr>
                    ))}
                    {(!dualDbStatus?.backupFolder?.files || dualDbStatus.backupFolder.files.length === 0) && (
                      <tr>
                        <td colSpan={5} className="py-4 text-center text-slate-400">ยังไม่มีไฟล์สำรอง — กดปุ่ม &quot;สำรองชุด (.db + .sql + รายการไฟล์) ทันที&quot; เพื่อสร้างรอบแรก</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* ระบบสำรองข้อมูลอัตโนมัติ (Auto-Backup & Multi-Unit Migration) */}
      {/* ------------------------------------------------------------- */}
      <div className="bg-white rounded-2xl shadow-xs border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-emerald-50/50 via-teal-50/30 to-white">
          <div className="flex items-center space-x-3">
            <div className="p-2.5 bg-emerald-600 text-white rounded-xl shadow-xs">
              <Archive className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-800 flex items-center space-x-2">
                <span>ระบบสำรองข้อมูลอัตโนมัติ (Auto-Backup & Multi-Unit Migration)</span>
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mr-1.5 animate-pulse"></span>
                  Active Auto-Backup
                </span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                สำรองไฟล์ config, การจับคู่ยา, ยอดยกมา, และใบรับยาลงโฟลเดอร์ <code className="bg-slate-100 px-1.5 py-0.5 rounded text-emerald-700 font-mono font-bold">backup/</code> อัตโนมัติทุกครั้งที่มีการบันทึกข้อมูล
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={snapshotInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportSnapshotFile}
              className="hidden"
            />

            <button
              type="button"
              onClick={loadBackups}
              disabled={backupLoading}
              className="p-2 text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg text-xs flex items-center space-x-1 shadow-xs transition-colors"
              title="รีเฟรชรายการสำรองข้อมูล"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${backupLoading ? 'animate-spin text-emerald-600' : ''}`} />
              <span className="hidden sm:inline">รีเฟรช</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (user?.role !== 'admin') {
                  setBackupNotice({ type: 'error', message: 'การกู้คืนข้อมูลต้องเข้าสู่ระบบด้วยบัญชีผู้ดูแลระบบ (admin) เท่านั้น' });
                  return;
                }
                snapshotInputRef.current?.click();
              }}
              disabled={backupActionLoading}
              className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-lg text-xs font-bold flex items-center space-x-1.5 shadow-xs transition-colors"
              title="เลือกไฟล์สำรองข้อมูล (.json) เพื่อตรวจสอบและกู้คืนข้อมูล (เลือกทับซ้ำ/เฉพาะใหม่/ทับทั้งหมดได้)"
            >
              <Upload className="w-4 h-4 text-indigo-200" />
              <span>กู้คืนข้อมูลจากไฟล์ (Restore)</span>
            </button>

            <button
              type="button"
              onClick={() => setShowBackupModal(true)}
              disabled={backupActionLoading}
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-lg text-xs font-bold flex items-center space-x-1.5 shadow-xs transition-colors"
              title="สำรองข้อมูลทั้งหมดพร้อมเลือกแหล่งที่เก็บไฟล์"
            >
              <Sparkles className="w-4 h-4 text-emerald-200" />
              <span>สำรองข้อมูลทั้งหมด (Backup)</span>
            </button>
          </div>
        </div>

        {/* Directory & Status Info Banner */}
        <div className="bg-slate-50 px-5 py-3 border-b border-slate-100 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-slate-600">
              <HardDrive className="w-4 h-4 text-slate-400 shrink-0" />
              <span>ตำแหน่งโฟลเดอร์สำรองข้อมูลหลัก:</span>
              <span className="font-mono text-slate-800 bg-white px-2 py-0.5 rounded border border-slate-200 select-all font-semibold">
                {backupData.backupDir || 'C:\\Drug Store\\backup'}
              </span>
              {backupData.isCustomBackupDir && (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">
                  กำหนดเอง
                </span>
              )}
              {user?.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => {
                    setEditBackupDirValue(backupData.backupDir || '');
                    setCopyExistingBackups(true);
                    setShowEditBackupDir(v => !v);
                  }}
                  className="px-2.5 py-0.5 rounded-lg bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 font-semibold transition-colors"
                >
                  {showEditBackupDir ? 'ซ่อน' : 'เปลี่ยนโฟลเดอร์'}
                </button>
              )}
            </div>

            <div className="flex items-center space-x-3 text-slate-500">
              <span>จำนวนไฟล์สำรอง: <b className="text-slate-800">{backupData.totalFiles || backupData.files.length}</b> ไฟล์</span>
              <span>•</span>
              <span className="text-emerald-700 font-medium">หมุนเวียนตัดไฟล์เก่าอัตโนมัติ (ปลอดภัย ไม่กินพื้นที่ดิสก์)</span>
            </div>
          </div>

          {showEditBackupDir && user?.role === 'admin' && (
            <div className="bg-white border border-indigo-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center gap-2.5">
              <input
                type="text"
                value={editBackupDirValue}
                onChange={(e) => setEditBackupDirValue(e.target.value)}
                placeholder="เช่น D:\Backup_DrugStore"
                className="flex-1 px-3 py-1.5 border border-slate-300 rounded-lg font-mono text-[11px] text-slate-800 focus:ring-2 focus:ring-indigo-500 outline-hidden"
              />
              <label className="flex items-center gap-1.5 text-[11px] text-slate-700 whitespace-nowrap cursor-pointer">
                <input
                  type="checkbox"
                  checked={copyExistingBackups}
                  onChange={(e) => setCopyExistingBackups(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                คัดลอกไฟล์เดิมมาด้วย
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditBackupDirValue('D:\\Backup_DrugStore')}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold whitespace-nowrap"
                >
                  D:\Backup_DrugStore
                </button>
                {backupData.isCustomBackupDir && (
                  <button
                    type="button"
                    onClick={() => handleSaveBackupDirectory('')}
                    disabled={backupActionLoading}
                    className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-semibold whitespace-nowrap"
                  >
                    กลับค่าเริ่มต้น
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleSaveBackupDirectory(editBackupDirValue)}
                  disabled={backupActionLoading || !editBackupDirValue.trim()}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold whitespace-nowrap"
                >
                  บันทึกตำแหน่งใหม่
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Notice Message */}
        {backupNotice && (
          <div className={`mx-5 mt-4 p-3 rounded-xl text-xs flex items-center justify-between border ${
            backupNotice.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}>
            <div className="flex items-center space-x-2">
              {backupNotice.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span className="font-medium">{backupNotice.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setBackupNotice(null)}
              className="text-slate-400 hover:text-slate-600 text-xs px-1"
            >
              ✕
            </button>
          </div>
        )}

        {/* Filters */}
        <div className="px-5 pt-4 flex flex-wrap items-center gap-1.5 border-b border-slate-100 pb-3">
          {[
            { id: 'all', label: 'ทั้งหมด' },
            { id: 'full_snapshot', label: 'ภาพรวมระบบ (Snapshot)' },
            { id: 'config', label: 'การตั้งค่า (Config)' },
            { id: 'mappings', label: 'การจับคู่ยา (Mappings)' },
            { id: 'stock_counts', label: 'ตรวจนับสต็อก (Counts)' },
            { id: 'drug_settings', label: 'ค่ายาเฉพาะ (Settings)' },
            { id: 'receipts', label: 'ใบรับยา (Receipts)' },
            { id: 'substock_transfers', label: 'เบิกคลังใน (QR)' },
            { id: 'fiscal_years', label: 'ปีงบประมาณ' },
            { id: 'catalogue', label: 'Drug Catalogue' }
          ].map(f => {
            const count = f.id === 'all'
              ? backupData.files.length
              : backupData.files.filter(file => file.type === f.id).length;
            const active = backupFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setBackupFilter(f.id)}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors flex items-center space-x-1 ${
                  active
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <span>{f.label}</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                  active ? 'bg-emerald-700 text-white' : 'bg-slate-200 text-slate-600'
                }`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Backups Table */}
        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-left text-xs text-slate-600 border-collapse">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-100 sticky top-0 z-10">
              <tr>
                <th className="py-2.5 px-4">ประเภท</th>
                <th className="py-2.5 px-4">ชื่อไฟล์ / รายละเอียด</th>
                <th className="py-2.5 px-4">เหตุผล / การกระทำ</th>
                <th className="py-2.5 px-4">ขนาด</th>
                <th className="py-2.5 px-4">เวลาสำรอง</th>
                <th className="py-2.5 px-4 text-center">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {backupData.files
                .filter(f => backupFilter === 'all' || f.type === backupFilter)
                .map((file, idx) => (
                  <tr key={file.filename || idx} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2 px-4 whitespace-nowrap">
                      {getTypeBadge(file.type)}
                      {file.isLatest && (
                        <span className="ml-1 inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                          Latest
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-4">
                      <div className="font-mono text-slate-800 font-semibold text-[11px]">{file.filename}</div>
                      {file.label && file.label !== file.filename && (
                        <div className="text-[11px] text-slate-500 mt-0.5">{file.label}</div>
                      )}
                    </td>
                    <td className="py-2 px-4 text-slate-600">
                      <span>{file.reason || '-'}</span>
                      {file.actor && (
                        <span className="text-[10px] text-slate-400 block">โดย: {file.actor}</span>
                      )}
                    </td>
                    <td className="py-2 px-4 whitespace-nowrap text-slate-500 font-mono text-[11px]">
                      {formatBytes(file.sizeBytes)}
                    </td>
                    <td className="py-2 px-4 whitespace-nowrap text-slate-500">
                      {formatDateTime(file.modifiedAt)}
                    </td>
                    <td className="py-2 px-4 whitespace-nowrap text-center">
                      <div className="inline-flex items-center space-x-1.5">
                        <a
                          href={api.getBackupDownloadUrl(file.filename)}
                          download={file.filename}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg border border-slate-200 transition-colors"
                          title="ดาวน์โหลดไฟล์สำรองข้อมูลลงเครื่อง"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </a>

                        {['full_snapshot', 'config', 'mappings', 'stock_counts', 'receipts', 'drug_settings', 'substock_transfers', 'fiscal_years'].includes(file.type) && (!file.isLatest || file.type === 'full_snapshot') && (
                          <button
                            type="button"
                            onClick={() => handleRestore(file)}
                            disabled={backupActionLoading}
                            className="p-1.5 text-slate-600 hover:text-amber-700 hover:bg-amber-50 rounded-lg border border-slate-200 transition-colors"
                            title="กู้คืนข้อมูลจากไฟล์นี้"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}

              {backupData.files.filter(f => backupFilter === 'all' || f.type === backupFilter).length === 0 && (
                <tr>
                  <td colSpan="6" className="py-8 text-center text-slate-400">
                    <FolderCheck className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    <div>ยังไม่มีประวัติการสำรองข้อมูลในหมวดหมู่นี้</div>
                    <div className="text-[11px] text-slate-400 mt-1">กดปุ่ม "สำรองข้อมูลทั้งหมดเดี๋ยวนี้" เพื่อสร้าง Snapshot แรก</div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <BackupExportModal
        open={showBackupModal}
        onClose={() => setShowBackupModal(false)}
        user={user}
        defaultBackupDir={backupData.backupDir}
        onBackupComplete={handleBackupComplete}
      />

      <RestorePreviewModal
        open={Boolean(restorePreview)}
        onClose={() => {
          if (!backupActionLoading) {
            setRestorePreview(null);
            setRestoreSource(null);
          }
        }}
        preview={restorePreview}
        source={restoreSource}
        loading={backupActionLoading}
        onConfirmRestore={handleConfirmRestore}
      />

    </div>
  );
}
