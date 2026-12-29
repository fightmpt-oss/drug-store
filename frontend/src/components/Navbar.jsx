import React, { useState, useEffect, useRef } from 'react';
import {
  Package,
  BarChart3,
  FileSpreadsheet,
  Link2,
  Settings,
  User,
  LogOut,
  Database,
  FileCheck2,
  FileText,
  ClipboardCheck,
  Menu,
  Pin,
  ShieldAlert,
  FileSearch,
  Bell,
  BellRing,
  QrCode,
  AlertOctagon,
  CalendarClock,
  TrendingDown,
  Volume2,
  VolumeX,
  ArrowRight,
  MonitorCheck,
  MonitorDown,
  Info
} from 'lucide-react';

export default function Navbar({
  activeTab,
  setActiveTab,
  user,
  onLogout,
  dbConfig,
  onToggleMobileMenu,
  isSidebarPinned,
  onTogglePin,
  safetyAlertCount = 0,
  stockAlerts = null,
  onNavigateDashboardFilter = null
}) {
  const isLive = dbConfig?.mode === 'live' && dbConfig?.isConnected;
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(() => {
    try {
      return localStorage.getItem('jhcis_safety_sound') !== 'false';
    } catch (e) {
      return true;
    }
  });
  const [notifPerm, setNotifPerm] = useState(() => {
    return typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  });
  const notifRef = useRef(null);
  const installGuideRef = useRef(null);

  const [isStandalone, setIsStandalone] = useState(() => {
    if (typeof window === 'undefined') return false;
    return Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator?.standalone === true);
  });
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState(null);
  const [showInstallGuide, setShowInstallGuide] = useState(false);

  const isSecureContext = typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true;

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (notifRef.current && !notifRef.current.contains(event.target)) {
        setIsNotifOpen(false);
      }
      if (installGuideRef.current && !installGuideRef.current.contains(event.target)) {
        setShowInstallGuide(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setIsNotifOpen(false);
        setShowInstallGuide(false);
      }
    };
    const handleSoundSync = (e) => {
      if (e?.detail && typeof e.detail.enabled === 'boolean') {
        setSoundEnabled(e.detail.enabled);
      }
    };
    const handlePermSync = (e) => {
      if (e?.detail?.permission) {
        setNotifPerm(e.detail.permission);
      } else if (typeof Notification !== 'undefined') {
        setNotifPerm(Notification.permission);
      }
    };
    const handleBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    const handleAppInstalled = () => {
      setIsStandalone(true);
      setDeferredInstallPrompt(null);
      setShowInstallGuide(false);
    };
    const mediaQuery = typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(display-mode: standalone)')
      : null;
    const handleDisplayModeChange = (e) => {
      if (e.matches) setIsStandalone(true);
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('jhcis:alert-sound-changed', handleSoundSync);
    window.addEventListener('jhcis:desktop-permission-changed', handlePermSync);
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    if (mediaQuery?.addEventListener) {
      mediaQuery.addEventListener('change', handleDisplayModeChange);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('jhcis:alert-sound-changed', handleSoundSync);
      window.removeEventListener('jhcis:desktop-permission-changed', handlePermSync);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
      if (mediaQuery?.removeEventListener) {
        mediaQuery.removeEventListener('change', handleDisplayModeChange);
      }
    };
  }, []);

  const handleInstallDesktopApp = async () => {
    if (deferredInstallPrompt) {
      try {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice?.outcome === 'accepted') {
          setDeferredInstallPrompt(null);
          setShowInstallGuide(false);
        }
      } catch (e) {
        setShowInstallGuide(true);
      }
      return;
    }
    setShowInstallGuide(prev => !prev);
  };

  const expiredCount = stockAlerts?.expired?.count || 0;
  const nearExpiryCount = stockAlerts?.nearExpiry?.count || 0;
  const lowStockCount = stockAlerts?.lowStock?.count || 0;
  const stockAlertDrugs = stockAlerts?.totalAlertDrugs ?? (expiredCount + nearExpiryCount + lowStockCount);
  const totalAlertBadge = (safetyAlertCount || 0) + stockAlertDrugs;

  const tabLabels = {
    'dashboard': { label: 'แดชบอร์ด Drug Stock', icon: BarChart3 },
    'safety': { label: 'เฝ้าระวังยา (Triple Whammy)', icon: ShieldAlert },
    'stock-audit': { label: 'ตรวจความผิดปกติสต็อก (Stock Audit)', icon: FileSearch },
    'initial-count': { label: 'ตรวจนับสต็อกยกมา', icon: ClipboardCheck },
    'import': { label: 'นำเข้าใบรับยา (Excel/PDF)', icon: FileSpreadsheet },
    'substock-qr': { label: 'เบิกยาคลังในไปจุดจ่ายยาเคาน์เตอร์ (QR Sub-Stock)', icon: QrCode },
    'report': { label: 'รายงานจ่ายยา (rdrug_used)', icon: FileText },
    'mapping': { label: 'ผูกรหัสยา (TMT/รพ.)', icon: Link2 },
    'catalogue': { label: 'ตรวจ Drug Catalogue', icon: FileCheck2 },
    'settings': { label: 'ตั้งค่า JHCIS', icon: Settings }
  };

  const currentTab = tabLabels[activeTab] || tabLabels['dashboard'];
  const CurrentIcon = currentTab.icon;

  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-xs w-full">
      <div className="w-full px-3 sm:px-5 lg:px-6">
        <div className="flex items-center justify-between h-14 gap-2 sm:gap-4">

          {/* Left Controls: Hamburger Toggle + Active Breadcrumb */}
          <div className="flex items-center space-x-2 sm:space-x-3 min-w-0">
            <button
              type="button"
              onClick={onToggleMobileMenu}
              className="md:hidden p-2 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
              title="เปิดเมนูด้านข้าง (Sidebar)"
            >
              <Menu className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={onTogglePin}
              className="hidden md:flex p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
              title={isSidebarPinned ? 'เปิดโหมดซ่อนอัตโนมัติ (Auto-Hide)' : 'ปักหมุดแถบเมนูด้านข้าง'}
            >
              {isSidebarPinned ? (
                <Pin className="w-4 h-4 text-emerald-600 fill-emerald-600 rotate-45" />
              ) : (
                <Menu className="w-5 h-5 text-slate-600" />
              )}
            </button>

            <div
              onClick={() => setActiveTab('dashboard')}
              className="flex md:hidden items-center space-x-1.5 cursor-pointer shrink-0"
            >
              <div className="w-7 h-7 rounded-lg bg-gradient-to-tr from-emerald-600 to-teal-500 flex items-center justify-center text-white shadow-2xs">
                <Package className="w-4 h-4" />
              </div>
              <span className="font-extrabold text-xs text-slate-900">Drug Stock</span>
            </div>

            <span className="hidden sm:inline text-slate-300">|</span>

            <div className="flex items-center space-x-1.5 min-w-0">
              <CurrentIcon className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="text-xs sm:text-sm font-bold text-slate-800 truncate">
                {currentTab.label}
              </span>
            </div>
          </div>

          {/* Right Controls: Install App + Database Badge + Notification Center + User Profile + Logout */}
          <div className="flex items-center space-x-1.5 sm:space-x-2.5 shrink-0 ml-auto">

            {/* Install as Desktop App (PWA) button — hides automatically in standalone mode */}
            {!isStandalone && (
              <div className="relative shrink-0" ref={installGuideRef}>
                <button
                  type="button"
                  onClick={handleInstallDesktopApp}
                  title="ติดตั้งเป็นโปรแกรมหน้าจอเดสก์ท็อป (ไม่มีแถบ URL)"
                  className="flex items-center space-x-1 px-2 sm:px-2.5 py-1 rounded-full text-[10px] sm:text-xs font-bold border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-800 transition-colors shadow-2xs cursor-pointer"
                >
                  <MonitorDown className="w-3.5 h-3.5 shrink-0 text-teal-700" />
                  <span className="hidden md:inline whitespace-nowrap">ติดตั้งแอป</span>
                </button>

                {showInstallGuide && (
                  <div className="fixed sm:absolute right-2 sm:right-0 top-14 sm:top-auto sm:mt-2 w-[calc(100vw-1rem)] sm:w-80 bg-white rounded-2xl shadow-2xl border border-slate-200 z-50 p-3.5 space-y-2 text-xs text-slate-700">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-slate-900 flex items-center gap-1.5">
                        <MonitorDown className="w-4 h-4 text-teal-600" />
                        วิธีติดตั้งเป็นแอปเดสก์ท็อป
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowInstallGuide(false)}
                        className="text-slate-400 hover:text-slate-700 text-xs font-bold cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>
                    {isSecureContext ? (
                      <p className="leading-relaxed">
                        ใน <strong>Chrome / Edge</strong> กดเมนู <strong className="px-1 rounded bg-slate-100">⋮</strong> มุมขวาบน → <strong>บันทึกและแชร์</strong> (หรือแอป) → <strong>ติดตั้งหน้านี้เป็นแอป</strong> เพื่อเปิดใช้งานแบบหน้าต่างโปรแกรมไร้แถบ URL
                      </p>
                    ) : (
                      <p className="leading-relaxed">
                        ปุ่มติดตั้งอัตโนมัติของ Chrome จะใช้งานได้เมื่อเปิดผ่าน <strong>http://localhost:5050</strong> (บนเครื่องแม่ข่าย) — หรือกดเมนู <strong className="px-1 rounded bg-slate-100">⋮</strong> → <strong>บันทึกและแชร์</strong> → <strong>สร้างทางลัด</strong> และติ๊ก <strong>เปิดเป็นหน้าต่าง</strong>
                      </p>
                    )}
                    <div className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-2.5 py-1.5">
                      เมื่อเปิดผ่าน <strong>1-START.bat</strong> หรือ <strong>START_SILENT.vbs</strong> ระบบจะเปิดเป็นหน้าต่างแอปไร้แถบ URL ให้อัตโนมัติอยู่แล้ว
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* DB status pill */}
            <div
              onClick={() => setActiveTab('settings')}
              className={`cursor-pointer flex items-center space-x-1 sm:space-x-1.5 px-2 sm:px-2.5 py-1 rounded-full text-[10px] sm:text-xs font-semibold border transition-all shrink-0 shadow-2xs ${
                isLive
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                  : 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
              }`}
              title={isLive ? 'เชื่อมต่อฐานข้อมูล JHCIS สำเร็จ (คลิกเพื่อดูการตั้งค่า)' : 'กำลังใช้งานในโหมดจำลองข้อมูล รพ.สต. (คลิกเพื่อตั้งค่า JHCIS)'}
            >
              <span className={`w-2 h-2 rounded-full shrink-0 ${isLive ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
              <Database className="w-3 h-3 shrink-0 hidden sm:inline" />
              <span className="whitespace-nowrap font-bold hidden xs:inline">{isLive ? 'JHCIS: เชื่อมต่อแล้ว' : 'โหมดจำลอง'}</span>
              <span className="whitespace-nowrap font-bold xs:hidden">{isLive ? 'JHCIS' : 'จำลอง'}</span>
            </div>

            {/* Unified Notification Center Bell & Popover */}
            <div className="relative shrink-0" ref={notifRef}>
              <button
                type="button"
                onClick={() => {
                  if (typeof Notification !== 'undefined') {
                    setNotifPerm(Notification.permission);
                  }
                  setIsNotifOpen(prev => !prev);
                }}
                title="ศูนย์แจ้งเตือนคลังยา (ยาตีกัน, ยาหมดอายุ, ใกล้หมดอายุ, ยาเหลือน้อย)"
                className={`relative p-1.5 sm:p-2 rounded-xl border transition-colors cursor-pointer ${
                  isNotifOpen
                    ? 'bg-rose-50 border-rose-200 text-rose-700'
                    : totalAlertBadge > 0
                    ? 'bg-white border-slate-200 text-slate-700 hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700'
                    : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800'
                }`}
              >
                {totalAlertBadge > 0 ? (
                  <BellRing className="w-4 h-4 text-rose-600" />
                ) : (
                  <Bell className="w-4 h-4" />
                )}
                {totalAlertBadge > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-extrabold flex items-center justify-center shadow-xs border border-white">
                    {totalAlertBadge > 99 ? '99+' : totalAlertBadge}
                  </span>
                )}
              </button>

              {isNotifOpen && (
                <div className="fixed sm:absolute right-2 sm:right-0 top-14 sm:top-auto sm:mt-2 w-[calc(100vw-1rem)] sm:w-96 bg-white rounded-2xl shadow-2xl border border-slate-200 z-50 overflow-hidden">
                  {/* Popover Header */}
                  <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <BellRing className="w-4 h-4 text-amber-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-extrabold truncate">ศูนย์แจ้งเตือนคลังยา รพ.สต.</div>
                        <div className="text-[10px] text-slate-300">อัปเดตอัตโนมัติ (ยาตีกัน + สต็อกยา 3 หมวด)</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => window.dispatchEvent(new CustomEvent('jhcis:toggle-alert-sound'))}
                      className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold transition-colors cursor-pointer shrink-0"
                      title={soundEnabled ? 'คลิกเพื่อปิดเสียงเตือน' : 'คลิกเพื่อเปิดเสียงเตือน'}
                    >
                      {soundEnabled ? (
                        <>
                          <Volume2 className="w-3.5 h-3.5 text-emerald-300" />
                          <span>เปิดเสียง</span>
                        </>
                      ) : (
                        <>
                          <VolumeX className="w-3.5 h-3.5 text-rose-300" />
                          <span>ปิดเสียง</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Windows Desktop Notification Status Strip */}
                  <div className="px-3.5 py-2 border-b border-slate-100 bg-slate-50 text-[11px]">
                    {!isSecureContext ? (
                      <div className="flex items-start gap-2 text-slate-600">
                        <Info className="w-3.5 h-3.5 text-sky-600 shrink-0 mt-0.5" />
                        <span>
                          แจ้งเตือนมุมจอ <b>Windows Notify</b> ใช้งานได้เมื่อเปิดผ่าน <code className="font-mono text-slate-800">http://localhost:5050</code> (บน IP วงแลนยังเด้งเตือนมุมขวาในหน้าเว็บตามปกติ)
                        </span>
                      </div>
                    ) : notifPerm === 'granted' ? (
                      <div className="flex items-center justify-between gap-2 text-emerald-700 font-semibold">
                        <span className="flex items-center gap-1.5">
                          <MonitorCheck className="w-3.5 h-3.5 shrink-0" />
                          เชื่อมต่อแจ้งเตือนมุมจอ Windows แล้ว
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">ON</span>
                      </div>
                    ) : notifPerm === 'denied' ? (
                      <div className="flex items-start gap-2 text-amber-800">
                        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>เบราว์เซอร์บล็อก Windows Notify — กดไอคอนรูปกุญแจข้างแถบ URL เพื่ออนุญาตการแจ้งเตือน</span>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-700 font-semibold">ยังไม่ได้เปิดแจ้งเตือนมุมจอ Windows</span>
                        <button
                          type="button"
                          onClick={() => window.dispatchEvent(new CustomEvent('jhcis:request-desktop-notify'))}
                          className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-bold text-[11px] shadow-2xs cursor-pointer shrink-0"
                        >
                          เปิดใช้งาน
                        </button>
                      </div>
                    )}
                  </div>

                  {/* 4 Alert Category Rows */}
                  <div className="divide-y divide-slate-100 max-h-[340px] overflow-y-auto">
                    {/* 1. Clinical Safety Alerts */}
                    <button
                      type="button"
                      onClick={() => {
                        setIsNotifOpen(false);
                        setActiveTab('safety');
                      }}
                      className="w-full px-4 py-2.5 text-left hover:bg-slate-50 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0 mt-0.5">
                          <ShieldAlert className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900">เฝ้าระวังยาตีกัน / Triple Whammy</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {safetyAlertCount > 0 ? `ตรวจพบเคสเฝ้าระวัง ${safetyAlertCount} รายการ` : 'ไม่พบเคสสั่งยาซ้ำซ้อนวันนี้'}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-extrabold ${
                          safetyAlertCount > 0 ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-500'
                        }`}>
                          {safetyAlertCount}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                      </div>
                    </button>

                    {/* 2. Expired Drugs */}
                    <button
                      type="button"
                      onClick={() => {
                        setIsNotifOpen(false);
                        if (onNavigateDashboardFilter) onNavigateDashboardFilter('expired');
                      }}
                      className="w-full px-4 py-2.5 text-left hover:bg-rose-50/50 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-xl bg-red-100 text-red-700 flex items-center justify-center shrink-0 mt-0.5">
                          <AlertOctagon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900">ยาหมดอายุ (ห้ามจ่าย)</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {expiredCount > 0
                              ? stockAlerts?.expired?.items?.slice(0, 2).map(x => x.drugname).join(', ')
                              : 'ไม่พบยาหมดอายุในคลัง'}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-extrabold ${
                          expiredCount > 0 ? 'bg-red-600 text-white' : 'bg-slate-100 text-slate-500'
                        }`}>
                          {expiredCount}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                      </div>
                    </button>

                    {/* 3. Near Expiry Drugs */}
                    <button
                      type="button"
                      onClick={() => {
                        setIsNotifOpen(false);
                        if (onNavigateDashboardFilter) onNavigateDashboardFilter('near_expiry');
                      }}
                      className="w-full px-4 py-2.5 text-left hover:bg-amber-50/50 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 mt-0.5">
                          <CalendarClock className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900">ยาใกล้หมดอายุ (≤ 6 เดือน)</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {nearExpiryCount > 0
                              ? `${stockAlerts?.nearExpiry?.items?.[0]?.drugname || ''} (อีก ${stockAlerts?.nearExpiry?.items?.[0]?.nearestExpDays ?? '-'} วัน)`
                              : 'ไม่พบยาใกล้หมดอายุ'}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-extrabold ${
                          nearExpiryCount > 0 ? 'bg-amber-500 text-white' : 'bg-slate-100 text-slate-500'
                        }`}>
                          {nearExpiryCount}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                      </div>
                    </button>

                    {/* 4. Low Stock Drugs */}
                    <button
                      type="button"
                      onClick={() => {
                        setIsNotifOpen(false);
                        if (onNavigateDashboardFilter) onNavigateDashboardFilter('low_stock');
                      }}
                      className="w-full px-4 py-2.5 text-left hover:bg-orange-50/50 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-xl bg-orange-100 text-orange-700 flex items-center justify-center shrink-0 mt-0.5">
                          <TrendingDown className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900">ยาเหลือน้อย / เสี่ยงขาด</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {lowStockCount > 0
                              ? stockAlerts?.lowStock?.items?.slice(0, 2).map(x => x.drugname).join(', ')
                              : 'ปริมาณยาทุกรายการเพียงพอ'}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-extrabold ${
                          lowStockCount > 0 ? 'bg-orange-600 text-white' : 'bg-slate-100 text-slate-500'
                        }`}>
                          {lowStockCount}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                      </div>
                    </button>
                  </div>

                  {/* Quick Test Footer */}
                  <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsNotifOpen(false);
                        window.dispatchEvent(new CustomEvent('jhcis:test-stock-toast'));
                      }}
                      className="flex-1 py-1.5 px-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold transition-colors cursor-pointer text-center"
                    >
                      ทดสอบแจ้งเตือนสต็อกยา
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsNotifOpen(false);
                        window.dispatchEvent(new CustomEvent('jhcis:test-safety-toast'));
                      }}
                      className="flex-1 py-1.5 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold transition-colors cursor-pointer text-center"
                    >
                      ทดสอบเตือนยาตีกัน
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* User profile & Logout Button */}
            {user ? (
              <div className="flex items-center space-x-1.5 sm:space-x-2 pl-1.5 sm:pl-2 border-l border-slate-200 shrink-0">
                <div
                  className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 flex items-center justify-center font-bold text-xs shrink-0 shadow-2xs"
                  title={`ผู้ใช้งาน: ${user.officername || user.username} (${user.role || 'เจ้าหน้าที่ JHCIS'})`}
                >
                  <User className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-700" />
                </div>

                <div className="hidden sm:block text-left min-w-0 max-w-[90px] md:max-w-[120px] lg:max-w-[150px] xl:max-w-[180px]">
                  <div
                    className="text-xs font-bold text-slate-800 truncate leading-tight"
                    title={user.officername || user.username}
                  >
                    {user.officername || user.username}
                  </div>
                  <div
                    className="text-[10px] text-slate-500 truncate leading-tight mt-0.5"
                    title={user.role || 'เจ้าหน้าที่ JHCIS'}
                  >
                    {user.role || 'เจ้าหน้าที่ JHCIS'}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onLogout}
                  title="ออกจากระบบ (Logout)"
                  className="flex items-center space-x-1 px-2 sm:px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 active:bg-rose-200 text-rose-700 hover:text-rose-900 border border-rose-200 hover:border-rose-300 rounded-lg text-xs font-bold transition-all shadow-2xs shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5 shrink-0 text-rose-600" />
                  <span className="hidden sm:inline">ออกจากระบบ</span>
                  <span className="sm:hidden">ออก</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </header>
  );
}
