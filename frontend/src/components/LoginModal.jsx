import React, { useState, useEffect, useRef } from 'react';
import {
  Package,
  Lock,
  User,
  AlertCircle,
  ArrowRight,
  ShieldCheck,
  Database,
  CheckCircle2,
  Settings,
  Server,
  RefreshCw,
  ArrowLeft,
  Key,
  HardDrive,
  Smartphone,
  Copy,
  Check,
  ChevronDown,
  HelpCircle,
  QrCode,
  CloudDownload,
  Building2,
  Activity,
  FileCheck2,
  Sparkles,
  Download,
  AlertTriangle,
  ExternalLink,
  X
} from 'lucide-react';
import { api } from '../services/api';
import LoginPillsCanvas from './LoginPillsCanvas';

export default function LoginModal({ onLoginSuccess, isLive, pcucode, onConnectionChanged }) {
  // Current Step: 'db_setup' (ขั้นที่ 1: เชื่อมต่อฐานข้อมูล) | 'login' (ขั้นที่ 2: เลือกผู้ใช้ & รหัสผ่าน) | 'mfa' (ขั้นที่ 3: 2FA OTP)
  const [currentStep, setCurrentStep] = useState('db_setup');

  // Step 1: Database Setup State
  const [setupStatus, setSetupStatus] = useState(null);
  const [checkingDb, setCheckingDb] = useState(true);
  const [setupForm, setSetupForm] = useState({
    host: 'localhost',
    port: 3333,
    user: 'root',
    password: '',
    database: 'jhcisdb',
    charset: 'tis620'
  });
  const [setupTesting, setSetupTesting] = useState(false);
  const [setupSaving, setSetupSaving] = useState(false);
  const [setupTestResult, setSetupTestResult] = useState(null);
  const [setupSaveResult, setSetupSaveResult] = useState(null);

  // Step 2: Login Form State (User Dropdown & Password)
  const [usersList, setUsersList] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [selectedUsername, setSelectedUsername] = useState('');
  const [password, setPassword] = useState('');
  const [forceResetMfaCheck, setForceResetMfaCheck] = useState(false);
  const [loadingStep1, setLoadingStep1] = useState(false);
  const [loginError, setLoginError] = useState(null);

  // Step 3: MFA / 2FA State (Google Authenticator / Microsoft Authenticator)
  const [mfaData, setMfaData] = useState(null);
  const [otp, setOtp] = useState('');
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [otpError, setOtpError] = useState(null);
  const [requestingNewQr, setRequestingNewQr] = useState(false);
  const [newQrSuccessMessage, setNewQrSuccessMessage] = useState(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedRecovery, setCopiedRecovery] = useState(false);

  // Recovery Code State (มือถือหายหรือเปลี่ยนเครื่อง)
  const [showRecoveryAccordion, setShowRecoveryAccordion] = useState(false);
  const [recoveryCodeInput, setRecoveryCodeInput] = useState('');
  const [verifyingRecovery, setVerifyingRecovery] = useState(false);
  const [recoveryError, setRecoveryError] = useState(null);

  // Pre-Login Cloud Update Modal State (Dashboard Takwang style — apply/reinstall allowed on localhost)
  const [publicUpdate, setPublicUpdate] = useState(null);
  const [checkingPublicUpdate, setCheckingPublicUpdate] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [applyingPublicUpdate, setApplyingPublicUpdate] = useState(false);
  const [restartingPublicUpdate, setRestartingPublicUpdate] = useState(false);
  const [publicUpdateProgress, setPublicUpdateProgress] = useState(null);
  const [publicUpdateNotice, setPublicUpdateNotice] = useState(null);
  const [showRepoConfig, setShowRepoConfig] = useState(false);
  const [repoInput, setRepoInput] = useState('fightmpt-oss/drug-store');
  const [savingUpdateConfig, setSavingUpdateConfig] = useState(false);
  const publicPollRef = useRef(null);

  const stopPublicProgressPoll = () => {
    if (publicPollRef.current) {
      clearInterval(publicPollRef.current);
      publicPollRef.current = null;
    }
  };

  // ตรวจสอบการเชื่อมต่อฐานข้อมูล + สถานะเวอร์ชันก่อนเสมอเมื่อเปิดระบบ
  useEffect(() => {
    checkInitialConnection();
    api.getPublicUpdateStatus()
      .then((res) => {
        if (res && res.success) {
          setPublicUpdate(res);
          if (res.repo) setRepoInput(res.repo);
        }
      })
      .catch(() => {});
    return () => stopPublicProgressPoll();
  }, []);

  const handleCheckPublicUpdate = async () => {
    setCheckingPublicUpdate(true);
    setPublicUpdateNotice(null);
    try {
      const res = await api.checkPublicUpdates();
      if (res && res.success) {
        setPublicUpdate(res);
        if (res.repo) setRepoInput(res.repo);
      }
    } catch (e) {
      setPublicUpdateNotice({ type: 'warning', message: e.message || 'ตรวจสอบอัปเดตไม่สำเร็จ' });
    } finally {
      setCheckingPublicUpdate(false);
    }
  };

  const waitForPublicServerRestart = () => {
    setRestartingPublicUpdate(true);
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
        setRestartingPublicUpdate(false);
        setPublicUpdateNotice({
          type: 'warning',
          message: 'รีสตาร์ทเซิร์ฟเวอร์ใช้เวลานานกว่าปกติ กรุณารอสักครู่แล้วกดรีเฟรชหน้าเว็บ (F5)'
        });
      }
    };
    setTimeout(poll, 1800);
  };

  const handleApplyPublicUpdate = async (force = false) => {
    const targetVer = publicUpdate?.latestVersion || publicUpdate?.currentVersion || 'ล่าสุด';
    const msg = force
      ? `ยืนยันดาวน์โหลดและติดตั้งทับเวอร์ชันล่าสุด (v${targetVer}) ใช่หรือไม่?\n\n• ระบบจะสำรองข้อมูลอัตโนมัติก่อนติดตั้ง\n• ไฟล์ config.json, mappings.json และข้อมูลคลังยาเดิมจะไม่ถูกเขียนทับ`
      : `ยืนยันอัพเดทระบบเป็นเวอร์ชัน v${targetVer} ใช่หรือไม่?\n\n• ระบบจะสำรองข้อมูลอัตโนมัติก่อนอัพเดท\n• ข้อมูลคลังยาเดิมทั้งหมดจะยังอยู่ครบ 100%\n• เซิร์ฟเวอร์จะรีสตาร์ทอัตโนมัติหลังติดตั้งเสร็จ`;
    if (!window.confirm(msg)) return;

    setApplyingPublicUpdate(true);
    setPublicUpdateNotice(null);
    setPublicUpdateProgress({
      state: 'checking',
      step: 1,
      totalSteps: 7,
      percent: 5,
      label: 'กำลังเชื่อมต่อ GitHub Releases...',
      detail: `v${targetVer}`,
      downloadedMb: 0,
      totalMb: 0
    });
    stopPublicProgressPoll();
    publicPollRef.current = setInterval(async () => {
      try {
        const prog = await api.getPublicUpdateProgress();
        if (prog && prog.success) {
          setPublicUpdateProgress(prog);
        }
      } catch (e) {}
    }, 350);

    try {
      const res = await api.applyPublicUpdate(force);
      if (res && res.success && res.restarting) {
        stopPublicProgressPoll();
        setPublicUpdateProgress({
          state: 'restarting',
          step: 7,
          totalSteps: 7,
          percent: 100,
          label: 'ติดตั้งเสร็จสมบูรณ์ กำลังรีสตาร์ทเซิร์ฟเวอร์...',
          detail: `v${res.toVersion || targetVer}`
        });
        waitForPublicServerRestart();
      } else if (res && res.requiresFullInstaller) {
        setPublicUpdateNotice({
          type: 'warning',
          message: res.message || 'เวอร์ชันนี้ต้องใช้ตัวติดตั้งเต็ม Setup_JHCIS_DrugStore.exe',
          exeUrl: res.exeUrl || publicUpdate?.exeUrl || null
        });
      } else if (res && res.success && res.alreadyLatest) {
        setPublicUpdateNotice({ type: 'success', message: res.message });
      } else {
        setPublicUpdateNotice({ type: 'warning', message: res?.message || 'อัพเดทไม่สำเร็จ' });
      }
    } catch (err) {
      setPublicUpdateNotice({ type: 'warning', message: err.message || 'เกิดข้อผิดพลาดระหว่างอัพเดท' });
    } finally {
      stopPublicProgressPoll();
      setApplyingPublicUpdate(false);
    }
  };

  const handleTogglePublicAutoUpdate = async (nextVal) => {
    if (!publicUpdate?.isLocal) return;
    setSavingUpdateConfig(true);
    try {
      const res = await api.savePublicUpdateConfig({ autoUpdateOnLaunch: nextVal });
      if (res && res.success) {
        setPublicUpdate(prev => ({ ...(prev || {}), autoUpdateOnLaunch: res.autoUpdateOnLaunch }));
        setPublicUpdateNotice({ type: 'success', message: 'บันทึกการตั้งค่าอัพเดทอัตโนมัติแล้ว' });
      } else {
        setPublicUpdateNotice({ type: 'warning', message: res?.message || 'บันทึกการตั้งค่าไม่สำเร็จ' });
      }
    } catch (err) {
      setPublicUpdateNotice({ type: 'warning', message: err.message });
    } finally {
      setSavingUpdateConfig(false);
    }
  };

  const handleSavePublicRepo = async () => {
    if (!publicUpdate?.isLocal) return;
    setSavingUpdateConfig(true);
    setPublicUpdateNotice(null);
    try {
      const res = await api.savePublicUpdateConfig({ updateRepo: repoInput });
      if (res && res.success) {
        setRepoInput(res.repo);
        setPublicUpdate(prev => ({ ...(prev || {}), repo: res.repo }));
        setPublicUpdateNotice({ type: 'success', message: `บันทึก Repo (${res.repo}) แล้ว กำลังตรวจสอบเวอร์ชันใหม่...` });
        await handleCheckPublicUpdate();
      } else {
        setPublicUpdateNotice({ type: 'warning', message: res?.message || 'บันทึก Repo ไม่สำเร็จ' });
      }
    } catch (err) {
      setPublicUpdateNotice({ type: 'warning', message: err.message });
    } finally {
      setSavingUpdateConfig(false);
    }
  };

  const checkInitialConnection = async () => {
    setCheckingDb(true);
    try {
      const res = await api.getSetupStatus();
      if (res && res.success) {
        setSetupStatus(res);
        if (res.config) {
          setSetupForm(prev => ({
            ...prev,
            host: res.config.host || prev.host,
            port: res.config.port || prev.port,
            user: res.config.user || prev.user,
            database: res.config.database || prev.database,
            charset: res.config.charset || prev.charset
          }));
        }

        // ถ้าเชื่อมต่อฐานข้อมูลสำเร็จแล้ว -> โหลดรายชื่อผู้ใช้และเปิดหน้า Login (Step 2) ได้ทันที
        if (res.isConnected) {
          await loadUsersList();
          setCurrentStep('login');
        } else {
          // ถ้ายังไม่ได้เชื่อมต่อ -> บังคับให้ตั้งค่าเชื่อมต่อฐานข้อมูลก่อนเสมอ (Step 1)
          setCurrentStep('db_setup');
        }
      } else {
        setCurrentStep('db_setup');
      }
    } catch (e) {
      console.warn('Cannot fetch setup status:', e.message);
      setCurrentStep('db_setup');
    } finally {
      setCheckingDb(false);
    }
  };

  // ดึงรายชื่อผู้ใช้จากฐานข้อมูล JHCIS ที่เชื่อมต่อแล้ว
  const loadUsersList = async () => {
    try {
      setLoadingUsers(true);
      const res = await api.getAuthUsers();
      if (res && res.success && Array.isArray(res.users)) {
        setUsersList(res.users);
        if (res.users.length > 0) {
          // ถ้ามีผู้ใช้ที่เป็นของ PCU นี้ ให้เลือกเป็นค่าเริ่มต้น
          const defaultUser = res.users.find(u => u.isPcuUser) || res.users[0];
          setSelectedUsername(defaultUser.username);
        }
      }
    } catch (err) {
      console.warn('Failed to load users list:', err.message);
    } finally {
      setLoadingUsers(false);
    }
  };

  // -------------------------------------------------------------
  // HANDLERS: STEP 1 (DATABASE SETUP & CONNECTION TEST)
  // -------------------------------------------------------------
  const handleTestSetup = async () => {
    try {
      setSetupTesting(true);
      setSetupTestResult(null);
      const res = await api.testSetupConnection(setupForm);
      setSetupTestResult(res);
    } catch (err) {
      setSetupTestResult({ success: false, message: err.message });
    } finally {
      setSetupTesting(false);
    }
  };

  const handleCompleteSetup = async (e) => {
    e.preventDefault();
    try {
      setSetupSaving(true);
      setSetupSaveResult(null);
      const res = await api.completeSetup(setupForm);
      if (res.success) {
        setSetupSaveResult({ success: true, message: res.message });
        if (onConnectionChanged) {
          await onConnectionChanged();
        }
        // อัปเดตสถานะและโหลดผู้ใช้จากฐานข้อมูลที่เพิ่งเชื่อมต่อสำเร็จ
        const statusRes = await api.getSetupStatus();
        if (statusRes && statusRes.success) {
          setSetupStatus(statusRes);
        }
        await loadUsersList();
        
        // ไปขั้นตอนที่ 2 (เลือกผู้ใช้งาน)
        setTimeout(() => {
          setCurrentStep('login');
          setSetupSaveResult(null);
          setSetupTestResult(null);
        }, 800);
      } else {
        setSetupSaveResult({ success: false, message: res.message });
      }
    } catch (err) {
      setSetupSaveResult({ success: false, message: err.message });
    } finally {
      setSetupSaving(false);
    }
  };

  // -------------------------------------------------------------
  // HANDLERS: STEP 2 (LOGIN WITH DROPDOWN & PASSWORD)
  // -------------------------------------------------------------
  const handleLoginStep1Submit = async (e) => {
    e.preventDefault();
    if (!selectedUsername) {
      setLoginError('กรุณาเลือกชื่อผู้ใช้งาน');
      return;
    }
    if (!password) {
      setLoginError('กรุณากรอกรหัสผ่าน JHCIS');
      return;
    }

    try {
      setLoadingStep1(true);
      setLoginError(null);
      setNewQrSuccessMessage(null);

      // ส่ง forceResetMfaCheck หากผู้ใช้เลือกต้องการสแกน QR Code ผูกเครื่องใหม่
      const res = await api.loginStep1(selectedUsername, password, forceResetMfaCheck);
      if (res.success && res.mfaRequired) {
        setMfaData(res);
        setOtp('');
        setOtpError(null);
        setShowRecoveryAccordion(false);
        setRecoveryError(null);
        if (forceResetMfaCheck) {
          setNewQrSuccessMessage('สร้าง QR Code สำหรับผูกเครื่องใหม่เรียบร้อยแล้ว กรุณาสแกนด้วย Google Authenticator หรือ Microsoft Authenticator');
        }
        setCurrentStep('mfa');
      } else if (res.success && res.token) {
        onLoginSuccess(res.user);
      } else {
        setLoginError(res.message || 'ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง');
      }
    } catch (err) {
      setLoginError(err.message || 'เกิดข้อผิดพลาดในการตรวจสอบสิทธิ์');
    } finally {
      setLoadingStep1(false);
    }
  };

  // -------------------------------------------------------------
  // HANDLERS: STEP 3 (REQUEST NEW QR CODE & VERIFY OTP)
  // -------------------------------------------------------------
  // ขอสร้าง QR Code ชุดใหม่เพื่อสแกนผูกเครื่องใหม่ (เช่น เปลี่ยนมือถือ หรือแอปหาย)
  const handleRequestNewQrCode = async () => {
    try {
      setRequestingNewQr(true);
      setOtpError(null);
      setNewQrSuccessMessage(null);

      // เรียก loginStep1 อีกครั้งโดยส่ง forceResetMfa = true เพื่อสร้าง Secret และ QR Code ใหม่
      const res = await api.loginStep1(selectedUsername, password, true);
      if (res.success && res.qrCode) {
        setMfaData(res);
        setOtp('');
        setNewQrSuccessMessage('สร้าง QR Code ชุดใหม่สำเร็จ! กรุณาเปิดแอป Google Authenticator หรือ Microsoft Authenticator แล้วสแกนเพื่อผูกเครื่องใหม่');
      } else {
        setOtpError(res.message || 'ไม่สามารถสร้าง QR Code ใหม่ได้');
      }
    } catch (err) {
      setOtpError(err.message || 'เกิดข้อผิดพลาดในการสร้าง QR Code');
    } finally {
      setRequestingNewQr(false);
    }
  };

  const handleVerifyOtpSubmit = async (e) => {
    e.preventDefault();
    const cleanOtp = otp.replace(/[\s-]/g, '').trim();
    if (cleanOtp.length !== 6) {
      setOtpError('กรุณากรอกรหัส OTP ตัวเลข 6 หลัก');
      return;
    }

    try {
      setVerifyingOtp(true);
      setOtpError(null);

      const res = await api.verifyOtp(mfaData.tempToken, cleanOtp);
      if (res.success && res.token) {
        onLoginSuccess(res.user);
      } else {
        setOtpError(res.message || 'รหัส OTP ไม่ถูกต้อง กรุณาดูรหัส 6 หลักล่าสุดจากแอป Authenticator');
      }
    } catch (err) {
      setOtpError(err.message || 'เกิดข้อผิดพลาดในการยืนยัน OTP');
    } finally {
      setVerifyingOtp(false);
    }
  };

  // ยืนยันด้วยรหัสกู้คืนฉุกเฉิน (Emergency Recovery Code)
  const handleVerifyRecoverySubmit = async (e) => {
    e.preventDefault();
    if (!recoveryCodeInput.trim()) {
      setRecoveryError('กรุณากรอกรหัสกู้คืน');
      return;
    }

    try {
      setVerifyingRecovery(true);
      setRecoveryError(null);

      const res = await api.verifyRecoveryCode(mfaData.tempToken, recoveryCodeInput.trim());
      if (res.success && res.token) {
        onLoginSuccess(res.user);
      } else {
        setRecoveryError(res.message || 'รหัสกู้คืนไม่ถูกต้อง หรือถูกใช้งานไปแล้ว');
      }
    } catch (err) {
      setRecoveryError(err.message || 'เกิดข้อผิดพลาดในการใช้รหัสกู้คืน');
    } finally {
      setVerifyingRecovery(false);
    }
  };

  const handleCopySecret = () => {
    if (!mfaData?.secret) return;
    navigator.clipboard.writeText(mfaData.secret);
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 2000);
  };

  const handleCopyRecoveryCodes = () => {
    if (!mfaData?.recoveryCodes) return;
    navigator.clipboard.writeText(mfaData.recoveryCodes.join('\n'));
    setCopiedRecovery(true);
    setTimeout(() => setCopiedRecovery(false), 2000);
  };

  // ข้อมูลผู้ใช้ที่เลือกอยู่ & ข้อมูลหน่วยบริการ
  const activeUserObj = usersList.find(u => u.username === selectedUsername);
  const displayPcuCode = setupStatus?.pcucode || pcucode || '';
  const displayFacilityName = setupStatus?.pcuname
    || (displayPcuCode ? `หน่วยบริการรหัส ${displayPcuCode}` : 'โรงพยาบาลส่งเสริมสุขภาพตำบล');
  const displayVerLabel = publicUpdate?.currentVersion
    ? `v${publicUpdate.currentVersion}${publicUpdate.currentBuildNumber ? ` (#${publicUpdate.currentBuildNumber})` : ''}`
    : 'v1.1.0';
  const latestVerLabel = publicUpdate?.latestVersion
    ? `v${publicUpdate.latestVersion}${publicUpdate.latestBuildNumber ? ` (#${publicUpdate.latestBuildNumber})` : ''}`
    : displayVerLabel;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden text-slate-800 selection:bg-emerald-200">
      {/* Interactive falling pills canvas triggered on mouse move */}
      <LoginPillsCanvas />

      {/* ==================================================================== */}
      {/* LEFT HERO PANEL (Dashboard Takwang Split-Screen Style)               */}
      {/* ==================================================================== */}
      <div className="relative z-10 lg:w-1/2 shrink-0 bg-linear-to-br from-slate-950 via-emerald-950 to-teal-950 text-white px-6 py-8 sm:px-10 sm:py-10 lg:px-12 xl:px-16 lg:py-12 flex flex-col justify-center overflow-hidden">
        {/* Soft atmospheric glow */}
        <div className="pointer-events-none absolute -top-24 -left-24 w-80 h-80 rounded-full bg-emerald-500/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 right-0 w-96 h-96 rounded-full bg-teal-400/15 blur-3xl" />
        <div className="pointer-events-none absolute top-1/3 right-10 w-48 h-48 rounded-full bg-sky-400/10 blur-3xl" />

        <div className="relative z-10 max-w-2xl mx-auto w-full">
          {/* Brand + Clickable Version/Update Pill */}
          <div className="flex flex-wrap items-center gap-3.5 mb-6">
            <div className="w-13 h-13 sm:w-14 sm:h-14 rounded-full bg-white p-1 shadow-lg shadow-black/25 flex items-center justify-center shrink-0 overflow-hidden">
              <img
                src="/icons/icon-192.png"
                alt="คลังยา รพ.สต."
                className="w-full h-full object-cover rounded-full"
                onError={(e) => { e.currentTarget.style.display = 'none'; }}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <span className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                ระบบบริหารคลังยา รพ.สต.
              </span>
              <button
                type="button"
                onClick={() => setShowUpdateModal(true)}
                title="ตรวจสอบและดูรายละเอียดเวอร์ชันล่าสุดจาก GitHub"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-400/20 hover:bg-emerald-400/30 border border-emerald-300/35 text-emerald-100 text-[11px] font-bold transition-colors cursor-pointer"
              >
                <CloudDownload className="w-3.5 h-3.5 text-emerald-300" />
                <span>{displayVerLabel}</span>
                {publicUpdate?.hasUpdate && (
                  <span className="w-2 h-2 rounded-full bg-yellow-300 animate-pulse" />
                )}
              </button>
            </div>
          </div>

          {/* Connected Unit Tag */}
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-300/30 text-emerald-100 text-xs font-semibold mb-3.5">
            <Building2 className="w-3.5 h-3.5 text-emerald-300" />
            <span>
              {setupStatus?.isConnected || isLive
                ? 'หน่วยบริการที่เชื่อมต่อระบบ JHCIS'
                : 'รอตั้งค่าการเชื่อมต่อฐานข้อมูล JHCIS'}
            </span>
          </div>

          {/* Facility Headline */}
          <h1 className="text-2xl sm:text-3xl lg:text-[34px] font-black leading-tight tracking-tight text-white drop-shadow-xs">
            {displayFacilityName}
          </h1>
          <div className="text-sm sm:text-[15px] font-semibold text-emerald-200 mt-1.5 mb-3">
            {displayPcuCode ? `รหัสหน่วยบริการ: ${displayPcuCode}` : 'JHCIS Drug Store & Stock Card Engine'}
            {setupStatus?.isConnected || isLive ? ' • เชื่อมต่อพร้อมใช้งาน' : ''}
          </div>
          <p className="text-sm sm:text-[15px] text-slate-200/85 leading-relaxed mb-6 text-pretty">
            ศูนย์บริหารคลังยา เวชภัณฑ์ บัญชีคุมสต็อกการ์ด และเฝ้าระวังความปลอดภัยด้านยาครบวงจรสำหรับ <span className="whitespace-nowrap">รพ.สต.</span>
          </p>

          {/* 4 Feature Highlights */}
          <div className="space-y-3 mb-6 text-[13px] sm:text-sm text-slate-100/90 leading-relaxed">
            <div className="flex items-start gap-3">
              <Package className="w-4 h-4 text-emerald-300 shrink-0 mt-1" />
              <span className="text-pretty">
                บัญชีคุมคลังยา (Stock Card) คำนวณยอดยกมา–รับเข้า–จ่ายออก JHCIS และเรียงวันหมดอายุแบบ{' '}
                <span className="whitespace-nowrap font-semibold text-emerald-200">FEFO</span>
              </span>
            </div>
            <div className="flex items-start gap-3">
              <QrCode className="w-4 h-4 text-emerald-300 shrink-0 mt-1" />
              <span className="text-pretty">
                นำเข้าใบรับยา Excel / PDF อัตโนมัติ และเบิกยาคลังในไปเคาน์เตอร์ด้วยการสแกน{' '}
                <span className="whitespace-nowrap font-semibold text-emerald-200">QR Code</span>
              </span>
            </div>
            <div className="flex items-start gap-3">
              <Activity className="w-4 h-4 text-emerald-300 shrink-0 mt-1" />
              <span className="text-pretty">
                เฝ้าระวังความปลอดภัย Triple Whammy และระบบตรวจความผิดปกติสต็อก{' '}
                <span className="whitespace-nowrap font-semibold text-emerald-200">(Stock Health Audit)</span>
              </span>
            </div>
            <div className="flex items-start gap-3">
              <FileCheck2 className="w-4 h-4 text-emerald-300 shrink-0 mt-1" />
              <span className="text-pretty">
                ตรวจสอบ Drug Catalogue สปสช. และรหัสสมุนไพร DTAM 24 หลัก พร้อมเช็กขนาดบรรจุอัตโนมัติ
              </span>
            </div>
          </div>

          {/* Security Banner */}
          <div className="rounded-2xl bg-white/8 border border-emerald-200/20 backdrop-blur-xs p-4 flex items-start gap-3 text-xs sm:text-[13px] text-slate-100/90 leading-relaxed">
            <Lock className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
            <div className="text-pretty">
              <strong className="text-white">ความปลอดภัยระดับสูงสุด</strong> ระบบทำงานบนเครือข่ายภายในของหน่วยงาน ยืนยันตัวตน 2 ชั้น (รหัสผ่าน JHCIS + 2FA Authenticator) และเชื่อมต่อฐานข้อมูล <code className="text-emerald-200 font-semibold">jhcisdb</code> ในโหมดอ่านอย่างเดียว{' '}
              <span className="whitespace-nowrap">(Read-Only 100%)</span>
            </div>
          </div>

          {/* Playful subtle hint */}
          <div className="mt-4 inline-flex items-center gap-1.5 text-[11px] text-emerald-200/75">
            <Sparkles className="w-3.5 h-3.5 text-emerald-300" />
            <span>ลองเลื่อนเมาส์หรือคลิกพื้นที่ว่างเพื่อโปรยเม็ดยา</span>
          </div>
        </div>
      </div>

      {/* ==================================================================== */}
      {/* RIGHT AUTH PANEL                                                     */}
      {/* ==================================================================== */}
      <div className="relative z-20 flex-1 lg:w-1/2 flex flex-col items-center justify-center p-4 sm:p-6 lg:p-8 lg:overflow-y-auto bg-[radial-gradient(circle_at_top_right,#ecfdf5_0%,#f8fafc_55%,#f1f5f9_100%)]">
        {/* Main Container Card */}
        <div className={`bg-white/95 backdrop-blur-xs rounded-2xl shadow-xl shadow-emerald-950/8 w-full border border-slate-200/90 transition-all duration-300 p-5 sm:p-7 ${
          currentStep === 'mfa' ? 'max-w-lg' : currentStep === 'db_setup' ? 'max-w-lg' : 'max-w-[456px]'
        }`}>
          {/* Card Header (Dashboard Takwang style: brand + circular Update & Gear buttons) */}
          <div className="flex items-center justify-between gap-3 pb-4 mb-4 border-b border-slate-100">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-full bg-emerald-50 border border-emerald-200 p-1 flex items-center justify-center shrink-0 overflow-hidden">
                <img
                  src="/icons/icon-192.png"
                  alt="Logo"
                  className="w-full h-full object-cover rounded-full"
                  onError={(e) => { e.currentTarget.style.display = 'none'; }}
                />
              </div>
              <div className="min-w-0">
                <h2 className="text-lg font-extrabold text-slate-900 leading-tight">
                  เข้าสู่ระบบ
                </h2>
                <div className="text-xs text-slate-500 truncate mt-0.5">
                  ระบบบริหารคลังยาสำหรับเจ้าหน้าที่ รพ.สต.
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowUpdateModal(true)}
                title="ตรวจสอบและดูรายละเอียดเวอร์ชันล่าสุดจาก GitHub"
                className="relative w-9 h-9 rounded-full border border-slate-200 bg-slate-100 hover:bg-emerald-50 hover:border-emerald-300 text-slate-600 hover:text-emerald-700 flex items-center justify-center transition-colors cursor-pointer"
              >
                <CloudDownload className="w-4 h-4" />
                {publicUpdate?.hasUpdate && (
                  <span className="absolute top-0.5 right-0.5 w-2.5 h-2.5 rounded-full bg-amber-400 border-2 border-white animate-pulse" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setCurrentStep(prev => (prev === 'db_setup' && setupStatus?.isConnected ? 'login' : 'db_setup'))}
                title="ตั้งค่าการเชื่อมต่อฐานข้อมูล JHCIS"
                className={`w-9 h-9 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
                  currentStep === 'db_setup'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                    : 'border-slate-200 bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-800'
                }`}
              >
                <Settings className="w-4 h-4" />
              </button>
            </div>
          </div>

        {/* 3-Step Breadcrumb Progress Indicator */}
        <div className="flex items-center justify-between pb-3.5 border-b border-slate-100 text-xs mb-5">
          <div className={`flex items-center space-x-1.5 ${currentStep === 'db_setup' ? 'text-teal-700 font-bold' : setupStatus?.isConnected ? 'text-emerald-600 font-medium' : 'text-slate-400'}`}>
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
              currentStep === 'db_setup' ? 'bg-teal-700 text-white' : setupStatus?.isConnected ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'
            }`}>
              {setupStatus?.isConnected && currentStep !== 'db_setup' ? '✓' : '1'}
            </span>
            <span>1. เชื่อมต่อฐานข้อมูล</span>
          </div>
          <span className="text-slate-300 text-[10px]">➔</span>
          <div className={`flex items-center space-x-1.5 ${currentStep === 'login' ? 'text-teal-700 font-bold' : 'text-slate-400 font-medium'}`}>
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
              currentStep === 'login' ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-500'
            }`}>
              2
            </span>
            <span>2. เลือกผู้ใช้ JHCIS</span>
          </div>
          <span className="text-slate-300 text-[10px]">➔</span>
          <div className={`flex items-center space-x-1.5 ${currentStep === 'mfa' ? 'text-teal-700 font-bold' : 'text-slate-400 font-medium'}`}>
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
              currentStep === 'mfa' ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-500'
            }`}>
              3
            </span>
            <span>3. ยืนยัน 2FA</span>
          </div>
        </div>

        {/* ==================================================================== */}
        {/* STEP 1: DATABASE SETUP & CONNECTION TEST                             */}
        {/* ==================================================================== */}
        {currentStep === 'db_setup' && (
          <div className="space-y-4">
            <div className="text-center space-y-1">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-teal-600 to-emerald-500 text-white flex items-center justify-center mx-auto shadow-md">
                <Database className="w-6 h-6" />
              </div>
              <h2 className="text-lg font-bold text-slate-900">
                ขั้นตอนที่ 1: กำหนดค่าและเชื่อมต่อฐานข้อมูล JHCIS
              </h2>
              <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
                ระบบต้องเชื่อมต่อฐานข้อมูล MySQL ของ JHCIS ให้สำเร็จก่อน เพื่อดึงรายชื่อผู้ใช้และทะเบียนยาเข้าสู่ระบบ
              </p>
            </div>

            {/* Test Result Banner */}
            {setupTestResult && (
              <div className={`p-3 rounded-xl text-xs flex items-start space-x-2 border ${
                setupTestResult.success
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}>
                {setupTestResult.success ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                )}
                <div className="flex-1 font-medium">{setupTestResult.message}</div>
              </div>
            )}

            {/* Save Result Banner */}
            {setupSaveResult && (
              <div className={`p-3 rounded-xl text-xs flex items-start space-x-2 border ${
                setupSaveResult.success
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}>
                {setupSaveResult.success ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                )}
                <div className="flex-1 font-medium">{setupSaveResult.message}</div>
              </div>
            )}

            <form onSubmit={handleCompleteSetup} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    IP Address หรือ Host JHCIS
                  </label>
                  <div className="relative">
                    <Server className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      required
                      value={setupForm.host}
                      onChange={(e) => setSetupForm({ ...setupForm, host: e.target.value })}
                      placeholder="เช่น localhost หรือ 192.168.1.253"
                      className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:bg-white focus:outline-teal-600 text-slate-800 font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Port MySQL
                  </label>
                  <input
                    type="number"
                    required
                    value={setupForm.port}
                    onChange={(e) => setSetupForm({ ...setupForm, port: Number(e.target.value) })}
                    placeholder="3333"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:bg-white focus:outline-teal-600 text-slate-800 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  ชื่อฐานข้อมูล (Database)
                </label>
                <div className="relative">
                  <HardDrive className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    required
                    value={setupForm.database}
                    onChange={(e) => setSetupForm({ ...setupForm, database: e.target.value })}
                    placeholder="เช่น jhcisdb หรือ jhcisdb_06020"
                    className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:bg-white focus:outline-teal-600 text-slate-800 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ผู้ใช้ MySQL (User)
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      required
                      value={setupForm.user}
                      onChange={(e) => setSetupForm({ ...setupForm, user: e.target.value })}
                      placeholder="root"
                      className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:bg-white focus:outline-teal-600 text-slate-800 font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    รหัสผ่าน MySQL
                  </label>
                  <div className="relative">
                    <Key className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="password"
                      value={setupForm.password}
                      onChange={(e) => setSetupForm({ ...setupForm, password: e.target.value })}
                      placeholder="เช่น 123456 (เว้นว่างได้)"
                      className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:bg-white focus:outline-teal-600 text-slate-800 font-mono"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center space-x-2 pt-2">
                <button
                  type="button"
                  onClick={handleTestSetup}
                  disabled={setupTesting || setupSaving}
                  className="flex-1 py-2.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors flex items-center justify-center space-x-1.5 cursor-pointer"
                >
                  {setupTesting ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>กำลังทดสอบ...</span>
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>ทดสอบเชื่อมต่อ</span>
                    </>
                  )}
                </button>

                <button
                  type="submit"
                  disabled={setupTesting || setupSaving}
                  className="flex-1 py-2.5 px-3 bg-[#235850] hover:bg-[#1a443e] text-white rounded-xl text-xs font-bold shadow-sm transition-all flex items-center justify-center space-x-1.5 cursor-pointer"
                >
                  {setupSaving ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>กำลังบันทึก...</span>
                    </>
                  ) : (
                    <>
                      <span>เชื่อมต่อและไปต่อ</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </>
                  )}
                </button>
              </div>

              {setupStatus?.isConnected && (
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => setCurrentStep('login')}
                    className="text-xs text-slate-500 hover:text-slate-800 underline font-semibold cursor-pointer"
                  >
                    ข้ามไปหน้าเลือกผู้ใช้ (ใช้ฐานข้อมูลเดิมที่เชื่อมต่ออยู่แล้ว)
                  </button>
                </div>
              )}

              {setupStatus?.mode === 'demo' && !setupStatus?.isConnected && (
                <div className="pt-2 text-center border-t border-slate-100 mt-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await loadUsersList();
                      setCurrentStep('login');
                    }}
                    className="text-xs text-amber-700 hover:text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 px-3 py-1.5 rounded-xl font-bold cursor-pointer transition-colors"
                  >
                    🧪 เข้าใช้งานโหมดจำลองข้อมูล (Demo Mode)
                  </button>
                </div>
              )}
            </form>
          </div>
        )}

        {/* ==================================================================== */}
        {/* STEP 2: LOGIN VIEW (USER DROPDOWN + PASSWORD)                       */}
        {/* ==================================================================== */}
        {currentStep === 'login' && (
          <div className="space-y-4">
            
            {/* Database Connection Status Bar */}
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 text-xs">
              <div className="flex items-center space-x-1.5 truncate">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                <span className="font-semibold text-slate-700 truncate" title={`PCU: ${setupStatus?.pcucode || pcucode || ''} ${setupStatus?.pcuname || ''}`}>
                  JHCIS: <strong>{setupStatus?.pcucode || pcucode || 'เชื่อมต่อแล้ว'}</strong> {setupStatus?.pcuname ? `(${setupStatus.pcuname})` : ''}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setCurrentStep('db_setup')}
                className="text-[11px] font-bold text-teal-700 hover:text-teal-900 hover:underline flex items-center gap-1 cursor-pointer shrink-0 ml-2"
                title="คลิกเพื่อเปลี่ยน IP Server หรือสลับฐานข้อมูล JHCIS"
              >
                <Settings className="w-3 h-3" />
                <span>เปลี่ยนฐานข้อมูล</span>
              </button>
            </div>

            <div className="text-center space-y-0.5">
              <h2 className="text-base font-bold text-slate-900">
                ขั้นตอนที่ 2: เลือกผู้ใช้งาน JHCIS และระบุรหัสผ่าน
              </h2>
              <p className="text-xs text-slate-500">
                รายชื่อบุคลากรดึงจากฐานข้อมูล JHCIS ที่เชื่อมต่อเรียบร้อยแล้ว
              </p>
            </div>

            {/* Form Error Banner */}
            {loginError && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl text-xs space-y-1">
                <div className="flex items-center space-x-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span className="flex-1 font-medium">{loginError}</span>
                </div>
              </div>
            )}

            <form onSubmit={handleLoginStep1Submit} className="space-y-4">
              
              {/* Field: ชื่อผู้ใช้ (Dropdown) */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-slate-700">
                    ชื่อผู้ใช้งาน JHCIS
                  </label>
                  {loadingUsers && (
                    <span className="text-[10px] text-teal-600 flex items-center gap-1">
                      <RefreshCw className="w-2.5 h-2.5 animate-spin" />
                      กำลังโหลดรายชื่อ...
                    </span>
                  )}
                </div>

                <div className="relative">
                  <User className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <select
                    value={selectedUsername}
                    onChange={(e) => setSelectedUsername(e.target.value)}
                    className="w-full pl-9 pr-8 py-2.5 border border-slate-200 rounded-xl text-xs sm:text-sm bg-slate-50 focus:bg-white focus:outline-teal-600 text-slate-900 font-medium appearance-none cursor-pointer shadow-2xs"
                  >
                    <option value="">-- กรุณาเลือกชื่อผู้ใช้งาน JHCIS --</option>
                    {usersList.map((u) => (
                      <option key={u.username} value={u.username}>
                        {u.displayName} ({u.username}) {u.position ? `— ${u.position}` : ''}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                </div>

                {/* Badge แสดงข้อมูลผู้ใช้ที่กำลังเลือก */}
                {activeUserObj && (
                  <div className="mt-1.5 px-2.5 py-1 bg-slate-50 border border-slate-200/80 rounded-lg text-[11px] text-slate-600 flex items-center justify-between">
                    <span className="truncate">
                      ตำแหน่ง: <strong className="text-slate-800">{activeUserObj.position || 'เจ้าหน้าที่ JHCIS'}</strong>
                    </span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 font-bold border border-teal-200">
                      {activeUserObj.has2fa ? '🔒 เปิด 2FA แล้ว' : '✨ ผูก 2FA ครั้งแรก'}
                    </span>
                  </div>
                )}
              </div>

              {/* Field: รหัสผ่าน */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  รหัสผ่าน JHCIS
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="กรอกรหัสผ่านเข้าใช้งาน JHCIS"
                    className="w-full pl-9 pr-3 py-2.5 border border-slate-200 rounded-xl text-xs sm:text-sm bg-slate-50 focus:bg-white focus:outline-teal-600 text-slate-900 shadow-2xs"
                  />
                </div>
              </div>

              {/* Option: ต้องการสแกน QR Code ผูก 2FA ใหม่ */}
              <div className="flex items-center space-x-2 pt-0.5">
                <input
                  type="checkbox"
                  id="forceResetCheckbox"
                  checked={forceResetMfaCheck}
                  onChange={(e) => setForceResetMfaCheck(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600 cursor-pointer"
                />
                <label htmlFor="forceResetCheckbox" className="text-[11px] text-slate-600 cursor-pointer select-none">
                  เปลี่ยนโทรศัพท์มือถือ / ต้องการสแกน QR Code ผูก 2FA ใหม่
                </label>
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={loadingStep1 || !selectedUsername}
                className="w-full py-3 bg-[#235850] hover:bg-[#1a443e] active:scale-[0.99] text-white rounded-xl text-xs sm:text-sm font-bold shadow-md hover:shadow-lg transition-all flex items-center justify-center space-x-2 cursor-pointer mt-2"
              >
                {loadingStep1 ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>กำลังตรวจสอบรหัสผ่าน JHCIS...</span>
                  </>
                ) : (
                  <>
                    <span>ถัดไป: ยืนยัน OTP (2FA)</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>

            <div className="pt-2 text-center text-slate-400 text-[11px]">
              🔒 ยืนยันรหัสผ่านตรงกับฐานข้อมูล JHCIS โดยตรง ไม่มีการเก็บรหัสผ่านในระบบ
            </div>

          </div>
        )}

        {/* ==================================================================== */}
        {/* STEP 3: 2FA MFA VIEW (GOOGLE AUTHENTICATOR & MICROSOFT AUTHENTICATOR) */}
        {/* ==================================================================== */}
        {currentStep === 'mfa' && mfaData && (
          <div className="space-y-4">
            
            {/* Header: ยืนยัน 2 ขั้นตอน (2FA) */}
            <div className="space-y-1 pb-3 border-b border-slate-100">
              <h2 className="text-xl font-black text-[#235850] tracking-tight">
                ขั้นตอนที่ 3: ยืนยันความปลอดภัย 2 ขั้นตอน (2FA)
              </h2>
              <div className="text-xs sm:text-sm font-semibold text-slate-700">
                {mfaData.user?.displayName || mfaData.user?.username}{(mfaData.user?.pcucode || pcucode) ? ` • ${mfaData.user?.pcucode || pcucode}` : ''}
              </div>
              <p className="text-xs text-slate-500 pt-0.5">
                กรอกรหัส 6 หลักจากแอป <strong>Google Authenticator</strong> หรือ <strong>Microsoft Authenticator</strong> บนมือถือ
              </p>
            </div>

            {/* Notification Banner when new QR Code is generated */}
            {newQrSuccessMessage && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs flex items-center space-x-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="flex-1 font-medium">{newQrSuccessMessage}</span>
              </div>
            )}

            {/* QR Code Setup Section (กรณีตั้งค่าครั้งแรก หรือกดขอสร้าง QR Code ใหม่) */}
            {mfaData.qrCode ? (
              <div className="bg-teal-50/80 border border-teal-200 rounded-2xl p-4 text-center space-y-3">
                <div className="flex items-center justify-center gap-1.5 text-xs font-bold text-teal-900">
                  <Smartphone className="w-4 h-4 text-teal-600" />
                  <span>สแกน QR Code ด้วย Google Authenticator หรือ Microsoft Authenticator</span>
                </div>

                <div className="bg-white p-2.5 rounded-xl inline-block shadow-md border border-teal-100">
                  <img
                    src={mfaData.qrCode}
                    alt="Authenticator QR Code"
                    className="w-40 h-40 mx-auto object-contain"
                  />
                </div>

                <div className="text-[11px] text-slate-600 space-y-1">
                  <p>หากกล้องสแกนไม่ได้ สามารถพิมพ์รหัส Secret Key นี้ลงในแอปได้:</p>
                  <div className="flex items-center justify-center gap-1.5">
                    <code className="bg-white px-2 py-0.5 rounded border border-slate-200 font-mono text-[10px] text-teal-900 select-all font-bold">
                      {mfaData.secret}
                    </code>
                    <button
                      type="button"
                      onClick={handleCopySecret}
                      className="p-1 rounded hover:bg-teal-100 text-teal-700 transition-colors cursor-pointer"
                      title="คัดลอกรหัส Secret"
                    >
                      {copiedSecret ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                {/* Emergency Recovery Codes Box */}
                {mfaData.recoveryCodes && (
                  <div className="pt-2 border-t border-teal-200/80 text-left">
                    <div className="flex items-center justify-between text-[11px] font-bold text-teal-950 mb-1">
                      <span className="flex items-center gap-1">
                        <Key className="w-3.5 h-3.5 text-amber-600" />
                        รหัสกู้คืนฉุกเฉิน 5 ชุด (จดบันทึกไว้เผื่อมือถือหาย):
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyRecoveryCodes}
                        className="text-[10px] text-teal-700 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        {copiedRecovery ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedRecovery ? 'คัดลอกแล้ว' : 'คัดลอกทั้งหมด'}</span>
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1 text-[10px] font-mono">
                      {mfaData.recoveryCodes.map((code, idx) => (
                        <div key={idx} className="bg-white px-1.5 py-0.5 rounded border border-teal-100 text-slate-700 text-center font-bold">
                          {code}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* กล่องตัวเลือกสำหรับผู้ใช้เดิมที่เคยผูกแล้ว แต่ต้องการสแกน QR Code ใหม่เพื่อผูกเครื่องใหม่ */
              <div className="p-3.5 bg-teal-50/70 border border-teal-200 rounded-2xl text-xs space-y-2">
                <div className="flex items-center justify-between text-teal-900 font-bold">
                  <span className="flex items-center gap-1.5">
                    <Smartphone className="w-4 h-4 text-teal-600" />
                    <span>เปลี่ยนโทรศัพท์มือถือ หรือต้องการสแกน QR Code ใหม่?</span>
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  หากท่านเปลี่ยนเครื่องใหม่ หรือยังไม่มีบัญชีนี้ใน Google/Microsoft Authenticator สามารถกดปุ่มด้านล่างเพื่อสร้าง QR Code ชุดใหม่และสแกนผูกเครื่องได้ทันที
                </p>
                <button
                  type="button"
                  onClick={handleRequestNewQrCode}
                  disabled={requestingNewQr}
                  className="w-full py-2 px-3 bg-white hover:bg-teal-50 text-teal-800 border border-teal-300 rounded-xl font-bold text-xs shadow-2xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                >
                  {requestingNewQr ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>กำลังสร้าง QR Code ใหม่...</span>
                    </>
                  ) : (
                    <>
                      <QrCode className="w-3.5 h-3.5 text-teal-600" />
                      <span>กดที่นี่เพื่อสร้างและแสดง QR Code สำหรับสแกนใหม่</span>
                    </>
                  )}
                </button>
              </div>
            )}

            {/* Error Banner */}
            {otpError && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span className="flex-1 font-medium">{otpError}</span>
              </div>
            )}

            {/* OTP Form */}
            <form onSubmit={handleVerifyOtpSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  รหัส OTP 6 หลัก
                </label>
                <div className="relative">
                  <Key className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    inputMode="numeric"
                    autoFocus
                    maxLength={6}
                    required
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                    placeholder="รหัส 6 หลัก"
                    className="w-full pl-9 pr-3 py-2.5 border border-slate-200 rounded-xl text-center text-lg font-mono font-bold tracking-widest bg-slate-50 focus:bg-white focus:outline-teal-600 text-slate-900 shadow-2xs"
                  />
                </div>
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={verifyingOtp || otp.length !== 6}
                className="w-full py-3 bg-[#235850] hover:bg-[#1a443e] active:scale-[0.99] disabled:opacity-50 text-white rounded-xl text-xs sm:text-sm font-bold shadow-md hover:shadow-lg transition-all flex items-center justify-center space-x-1.5 cursor-pointer"
              >
                {verifyingOtp ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>กำลังตรวจสอบรหัส OTP...</span>
                  </>
                ) : (
                  <span>ยืนยันและเข้าใช้งานระบบ</span>
                )}
              </button>
            </form>

            {/* Accordion: มือถือหายหรือเปลี่ยนเครื่อง */}
            <div className="pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowRecoveryAccordion(prev => !prev)}
                className="w-full flex items-center justify-between text-left text-xs font-bold text-slate-700 hover:text-teal-800 py-1.5 cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <span className="text-[10px]">{showRecoveryAccordion ? '▲' : '▼'}</span>
                  <span>มือถือหายหรือเปลี่ยนเครื่อง (ใช้รหัสกู้คืนฉุกเฉิน)</span>
                </span>
                <HelpCircle className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {showRecoveryAccordion && (
                <div className="mt-2 p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-2.5 text-xs animate-in fade-in duration-200">
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    ใช้รหัสกู้คืนฉุกเฉินชุดใดชุดหนึ่ง แล้วเข้าไปตั้งค่า Authenticator บนมือถือเครื่องใหม่หลังเข้าใช้งาน
                  </p>

                  {recoveryError && (
                    <div className="p-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-[11px]">
                      {recoveryError}
                    </div>
                  )}

                  <form onSubmit={handleVerifyRecoverySubmit} className="space-y-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        รหัสกู้คืนฉุกเฉิน
                      </label>
                      <input
                        type="text"
                        value={recoveryCodeInput}
                        onChange={(e) => setRecoveryCodeInput(e.target.value)}
                        placeholder="เช่น A3B9-9F21"
                        className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white focus:outline-teal-600 font-mono uppercase"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={verifyingRecovery || !recoveryCodeInput.trim()}
                      className="w-full py-2 bg-[#235850] hover:bg-[#1a443e] text-white rounded-xl text-xs font-bold shadow-xs transition-colors cursor-pointer"
                    >
                      {verifyingRecovery ? 'กำลังตรวจสอบ...' : 'ใช้รหัสกู้คืน'}
                    </button>
                  </form>
                </div>
              )}
            </div>

            {/* Back button to re-select user */}
            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={() => {
                  setCurrentStep('login');
                  setOtp('');
                  setOtpError(null);
                  setNewQrSuccessMessage(null);
                }}
                className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 hover:underline font-semibold cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>เปลี่ยนชื่อผู้ใช้งาน</span>
              </button>
            </div>

          </div>
        )}

        </div>

        {/* Footer Strip ด้านล่างการ์ด */}
        <footer className="mt-4 text-center text-slate-500 text-xs space-y-1 max-w-[456px]">
          <p className="font-semibold text-slate-700">
            ระบบบริหารคลังยาและ Drug Stock สำหรับ รพ.สต. ({displayVerLabel})
          </p>
          <p className="text-[11px] text-slate-400">
            เชื่อมต่อ JHCIS (Read-Only) • ยืนยันตัวตน 2 ชั้น (2FA Authenticator)
          </p>
        </footer>
      </div>

      {/* Pre-Login Cloud Update Modal (Dashboard Takwang style — 1-click update / reinstall on localhost) */}
      {showUpdateModal && (() => {
        const isBusy = applyingPublicUpdate || restartingPublicUpdate;
        const pct = Math.max(0, Math.min(100, Number(publicUpdateProgress?.percent) || 0));
        const activeStep = Number(publicUpdateProgress?.step) || 1;
        const stageNum = activeStep <= 2 ? 1 : (activeStep <= 5 ? 2 : 3);
        const autoOn = publicUpdate?.autoUpdateOnLaunch !== false;
        const canApplyHere = Boolean(publicUpdate?.isLocal);
        const buildDisplay = publicUpdate?.currentBuildNumber
          ? `Build #${publicUpdate.currentBuildNumber}${publicUpdate?.currentGitSha ? ` · ${publicUpdate.currentGitSha}` : ''}`
          : (publicUpdate?.currentGitSha || displayVerLabel);

        return (
          <div className="fixed inset-0 z-[60] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-lg w-full overflow-hidden">
              {/* Header */}
              <div className="px-6 pt-5 pb-4 flex items-start justify-between gap-3">
                <div>
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-sky-600">
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingPublicUpdate || isBusy ? 'animate-spin' : ''}`} />
                    <span>ระบบอัพเดทโปรแกรมอัตโนมัติ</span>
                  </div>
                  <h3 className="text-lg sm:text-xl font-black text-slate-900 mt-0.5 flex items-center gap-2">
                    <span>🚀 ตรวจสอบและอัพเดทเวอร์ชันใหม่</span>
                  </h3>
                </div>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setShowUpdateModal(false)}
                  className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-500 flex items-center justify-center transition-colors cursor-pointer"
                  title="ปิดหน้าต่าง"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-6 pb-5 space-y-3.5">
                {/* 2x2 Info Strip */}
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-slate-500 whitespace-nowrap">เวอร์ชันปัจจุบันที่ใช้งาน:</span>
                    <span className="px-2 py-0.5 rounded-full bg-sky-600 text-white font-bold text-[11px] tabular-nums">
                      {displayVerLabel}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-slate-500 whitespace-nowrap">ตำแหน่งโปรแกรม:</span>
                    <span
                      className="font-mono text-[11px] text-slate-800 font-semibold truncate"
                      title={publicUpdate?.installPath || ''}
                    >
                      {publicUpdate?.installPath || 'C:\\Drug Store'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-500 whitespace-nowrap">แหล่งอัปเดต:</span>
                    <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-700 font-semibold text-[11px]">
                      GitHub Releases (ZIP)
                    </span>
                  </div>
                  <div className="flex items-center justify-between sm:justify-end gap-2">
                    <span className="text-slate-500 whitespace-nowrap">อัพเดทอัตโนมัติ:</span>
                    <button
                      type="button"
                      disabled={!canApplyHere || savingUpdateConfig || isBusy}
                      onClick={() => handleTogglePublicAutoUpdate(!autoOn)}
                      title={canApplyHere ? 'เปิด/ปิดอัปเดตอัตโนมัติเมื่อเปิดโปรแกรม' : 'แก้ไขได้เฉพาะจากเครื่อง Server (localhost)'}
                      className="inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                    >
                      <span className={`font-bold text-[11px] ${autoOn ? 'text-emerald-600' : 'text-slate-500'}`}>
                        {autoOn ? 'เปิด' : 'ปิด'}
                      </span>
                      <span className={`relative inline-flex h-5 w-9 rounded-full transition-colors ${autoOn ? 'bg-emerald-500' : 'bg-slate-300'}`}>
                        <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform mt-0.5 ${autoOn ? 'translate-x-4.5' : 'translate-x-0.5'}`} />
                      </span>
                    </button>
                  </div>
                </div>

                {/* Inline Notice */}
                {publicUpdateNotice && (
                  <div className={`p-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                    publicUpdateNotice.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}>
                    <span className="font-medium">{publicUpdateNotice.message}</span>
                    {publicUpdateNotice.exeUrl && (
                      <a
                        href={publicUpdateNotice.exeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 text-white font-bold text-[11px] hover:bg-sky-700"
                      >
                        <Download className="w-3 h-3" />
                        <span>โหลดตัวติดตั้ง (.exe)</span>
                      </a>
                    )}
                  </div>
                )}

                {/* Main Center Card */}
                <div className="rounded-2xl border border-slate-200 bg-white p-5">
                  {isBusy ? (
                    <div className="text-center space-y-3">
                      <div className="w-10 h-10 border-4 border-sky-600 border-t-transparent rounded-full animate-spin mx-auto" />
                      <div>
                        <div className="text-base font-extrabold text-slate-900">
                          {restartingPublicUpdate ? 'กำลังรีสตาร์ทเซิร์ฟเวอร์เป็นเวอร์ชันใหม่...' : 'กำลังติดตั้งไฟล์และอัปเดตระบบ...'}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {publicUpdateProgress?.detail || 'กำลังตรวจสอบและติดตั้งแพ็กอัปเดต...'}
                        </div>
                      </div>

                      <div className="space-y-1.5 text-left">
                        <div className="flex items-center justify-between text-xs font-bold text-sky-700 gap-2">
                          <span className="truncate">{publicUpdateProgress?.label || 'กำลังดำเนินการ...'}</span>
                          <span className="tabular-nums shrink-0">{pct}%</span>
                        </div>
                        <div className="w-full h-2.5 rounded-full bg-slate-100 border border-slate-200 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-500 transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        {publicUpdateProgress?.state === 'downloading' && Number(publicUpdateProgress?.downloadedMb) > 0 && (
                          <div className="text-[11px] text-right font-semibold text-emerald-700 tabular-nums">
                            {Number(publicUpdateProgress.downloadedMb).toFixed(2)}
                            {Number(publicUpdateProgress?.totalMb) > 0 ? ` / ${Number(publicUpdateProgress.totalMb).toFixed(2)} MB` : ' MB'}
                          </div>
                        )}
                      </div>

                      <ul className="text-left text-xs space-y-1.5 pt-1 text-slate-600">
                        {[
                          { n: 1, text: '1. ดาวน์โหลดแพ็กอัปเดตจาก GitHub Releases' },
                          { n: 2, text: '2. ตรวจความสมบูรณ์ SHA-256 และสำรองข้อมูลอัตโนมัติ' },
                          { n: 3, text: '3. ติดตั้งไฟล์โปรแกรมใหม่และรีสตาร์ท (รักษา config.json เดิม)' }
                        ].map(item => (
                          <li key={item.n} className={`flex items-center gap-2 ${
                            stageNum > item.n ? 'text-emerald-700 font-semibold' : stageNum === item.n ? 'text-sky-700 font-bold' : 'text-slate-400'
                          }`}>
                            <span className={`w-2 h-2 rounded-full shrink-0 ${
                              stageNum > item.n ? 'bg-emerald-500' : stageNum === item.n ? 'bg-sky-500 animate-pulse' : 'bg-slate-300'
                            }`} />
                            <span>{item.text}</span>
                          </li>
                        ))}
                      </ul>

                      <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-900 flex items-center gap-2 text-left">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                        <span><strong>คำแนะนำ:</strong> กรุณาอย่าเพิ่งปิดหน้าต่างนี้จนกว่าการติดตั้งจะครบ 100%</span>
                      </div>
                    </div>
                  ) : publicUpdate?.hasUpdate ? (
                    <div className="space-y-3 text-center">
                      <div className="w-12 h-12 rounded-full bg-sky-100 text-sky-600 flex items-center justify-center mx-auto">
                        <CloudDownload className="w-6 h-6" />
                      </div>
                      <div>
                        <div className="text-base sm:text-lg font-black text-slate-900">
                          พบเวอร์ชันใหม่พร้อมอัพเดท: {latestVerLabel}
                        </div>
                        <div className="text-xs text-slate-500 mt-1">
                          เวอร์ชันปัจจุบัน {displayVerLabel} → เวอร์ชันล่าสุด {latestVerLabel}
                          {publicUpdate?.zipSize ? ` • ${(publicUpdate.zipSize / 1048576).toFixed(2)} MB` : ''}
                        </div>
                      </div>

                      {publicUpdate?.releaseNotes && (
                        <pre className="text-left bg-slate-50 border border-slate-200 rounded-xl p-3 text-[11px] text-slate-700 whitespace-pre-wrap font-sans max-h-32 overflow-y-auto">
                          {publicUpdate.releaseNotes}
                        </pre>
                      )}

                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        {canApplyHere ? (
                          <button
                            type="button"
                            onClick={() => handleApplyPublicUpdate(false)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
                          >
                            <Download className="w-4 h-4" />
                            <span>อัพเดทเป็น {latestVerLabel} ทันที</span>
                          </button>
                        ) : (
                          <div className="w-full text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                            เครื่องนี้เปิดผ่านเครือข่าย LAN — กรุณาเข้าสู่ระบบด้วยบัญชี <strong>Admin</strong> เพื่อกดอัพเดทในเมนู <strong>ตั้งค่า JHCIS</strong> หรือเปิดหน้านี้บนเครื่อง Server
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={handleCheckPublicUpdate}
                          disabled={checkingPublicUpdate}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${checkingPublicUpdate ? 'animate-spin' : ''}`} />
                          <span>{checkingPublicUpdate ? 'กำลังตรวจ...' : 'ตรวจสอบใหม่อีกครั้ง'}</span>
                        </button>
                        {publicUpdate?.htmlUrl && (
                          <a
                            href={publicUpdate.htmlUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-sky-700 hover:underline font-semibold"
                          >
                            <span>ดู Release บน GitHub</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="text-center space-y-3 py-1">
                      <div className={`w-12 h-12 rounded-full flex items-center justify-center mx-auto ${
                        publicUpdate?.offline || publicUpdate?.error ? 'bg-amber-100 text-amber-600' : 'bg-emerald-100 text-emerald-600'
                      }`}>
                        {publicUpdate?.offline || publicUpdate?.error ? (
                          <AlertTriangle className="w-6 h-6" />
                        ) : (
                          <Check className="w-6 h-6" />
                        )}
                      </div>
                      <div className="space-y-1">
                        <div className="text-base sm:text-lg font-black text-slate-900 leading-snug">
                          {publicUpdate?.offline || publicUpdate?.error
                            ? 'ไม่สามารถเชื่อมต่อ GitHub ได้ในขณะนี้'
                            : 'ตอนนี้ระบบบริหารคลังยา รพ.สต. ของคุณเป็นเวอร์ชันล่าสุดแล้ว 🎉'}
                        </div>
                        <div className="text-xs text-slate-500">
                          {publicUpdate?.offline || publicUpdate?.error
                            ? `(${publicUpdate.error || 'ตรวจสอบอินเทอร์เน็ต'}) — ยังใช้งานได้ตามปกติ`
                            : `ระบบของคุณเป็นเวอร์ชัน ${displayVerLabel} ซึ่งเป็นเวอร์ชันใหม่ล่าสุด`}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          รหัสบิลด์ปัจจุบัน: {buildDisplay}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={handleCheckPublicUpdate}
                          disabled={checkingPublicUpdate}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${checkingPublicUpdate ? 'animate-spin' : ''}`} />
                          <span>{checkingPublicUpdate ? 'กำลังตรวจ...' : 'ตรวจสอบใหม่อีกครั้ง'}</span>
                        </button>
                        {canApplyHere && (
                          <button
                            type="button"
                            onClick={() => handleApplyPublicUpdate(true)}
                            disabled={checkingPublicUpdate}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-sky-200 bg-sky-50 hover:bg-sky-100 disabled:opacity-60 text-sky-700 text-xs font-bold transition-colors cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>อัพเดทซ้ำ / ติดตั้งทับเวอร์ชันล่าสุด</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Collapsible GitHub Release Repo Settings */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowRepoConfig(v => !v)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between text-left text-[11px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <span>{showRepoConfig ? '▲' : '▼'} ตั้งค่า GitHub Release Repo (สำหรับเครื่องติดตั้ง .exe ที่ไม่มี Git)</span>
                  </button>
                  {showRepoConfig && (
                    <div className="px-3.5 pb-3 pt-1 flex items-center gap-2">
                      <input
                        type="text"
                        value={repoInput}
                        disabled={!canApplyHere || savingUpdateConfig || isBusy}
                        onChange={(e) => setRepoInput(e.target.value)}
                        placeholder="fightmpt-oss/drug-store"
                        className="flex-1 min-w-0 px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-[11px] text-slate-800 disabled:opacity-60"
                      />
                      <button
                        type="button"
                        disabled={!canApplyHere || savingUpdateConfig || isBusy}
                        onClick={handleSavePublicRepo}
                        className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-300 text-slate-800 text-[11px] font-bold whitespace-nowrap cursor-pointer"
                      >
                        {savingUpdateConfig ? 'กำลังบันทึก...' : 'บันทึก Repo'}
                      </button>
                    </div>
                  )}
                </div>

                {/* Footer */}
                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setShowUpdateModal(false)}
                    className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    ปิดหน้าต่าง
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
