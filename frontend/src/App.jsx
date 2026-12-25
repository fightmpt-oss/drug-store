import React, { useState, useEffect } from 'react';
import Navbar from './components/Navbar';
import Sidebar from './components/Sidebar';
import DashboardView from './components/DashboardView';
import ExcelImportView from './components/ExcelImportView';
import DrugMappingView from './components/DrugMappingView';
import DrugCatalogueView from './components/DrugCatalogueView';
import DrugUsageReportView from './components/DrugUsageReportView';
import InitialStockCountView from './components/InitialStockCountView';
import SettingsView from './components/SettingsView';
import DrugSafetyView from './components/DrugSafetyView';
import StockAuditView from './components/StockAuditView';
import SubstockQrView from './components/SubstockQrView';
import MobileSubstockView from './components/MobileSubstockView';
import StockCardModal from './components/StockCardModal';
import PatientDispenseModal from './components/PatientDispenseModal';
import LoginModal from './components/LoginModal';
import SafetyToastNotifier from './components/SafetyToastNotifier';
import { api } from './services/api';

const TAB_TO_PATH = {
  dashboard: '/dashboard',
  safety: '/safety',
  'stock-audit': '/stock-audit',
  'initial-count': '/initial-count',
  import: '/import',
  'substock-qr': '/drug-qr',
  report: '/report',
  mapping: '/mapping',
  catalogue: '/catalogue',
  settings: '/settings'
};

const PATH_TO_TAB = {
  '/': 'dashboard',
  '/index': 'dashboard',
  '/home': 'dashboard',
  '/dashboard': 'dashboard',
  '/safety': 'safety',
  '/stock-audit': 'stock-audit',
  '/audit': 'stock-audit',
  '/initial-count': 'initial-count',
  '/count': 'initial-count',
  '/stock-count': 'initial-count',
  '/import': 'import',
  '/receipts': 'import',
  '/drug-qr': 'substock-qr',
  '/substock-qr': 'substock-qr',
  '/substock': 'substock-qr',
  '/report': 'report',
  '/reports': 'report',
  '/dispense': 'report',
  '/mapping': 'mapping',
  '/mappings': 'mapping',
  '/catalogue': 'catalogue',
  '/drug-catalogue': 'catalogue',
  '/settings': 'settings'
};

function parseRouteFromLocation() {
  try {
    const rawPath = (typeof window !== 'undefined' ? window.location.pathname : '/') || '/';
    const cleanPath = rawPath.length > 1 ? rawPath.replace(/\/+$/, '').toLowerCase() : '/';
    const params = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');

    // Mobile Kiosk Mode: เฉพาะเมื่อ URL ระบุชัดว่าเป็นโหมดมือถือ (/m, /m/:code, /substock/m, ?mobile=1, ?mobile_token=..., ?scan=..., ?drug=...)
    const mMatch = rawPath.match(/^\/(?:m|substock\/m)(?:\/([^/?#]+))?/i);
    const scanParam = params.get('scan') || params.get('drug');
    const hasMobileUrlFlag = Boolean(
      mMatch ||
      params.get('mobile_token') ||
      params.get('mobile') === '1' ||
      scanParam ||
      params.get('tab') === 'substock-mobile' ||
      (params.get('tab') === 'substock-qr' && params.has('mobile_token'))
    );

    if (hasMobileUrlFlag) {
      const drugCode = (mMatch && mMatch[1]) ? decodeURIComponent(mMatch[1]) : (scanParam || null);
      return { isMobile: true, tab: 'substock-qr', drugCode };
    }

    const tabParam = params.get('tab');
    if (tabParam && TAB_TO_PATH[tabParam]) {
      return { isMobile: false, tab: tabParam, drugCode: null };
    }

    const mappedTab = PATH_TO_TAB[cleanPath] || 'dashboard';
    return { isMobile: false, tab: mappedTab, drugCode: null };
  } catch (e) {
    return { isMobile: false, tab: 'dashboard', drugCode: null };
  }
}

export default function App() {
  const [initialRoute] = useState(() => parseRouteFromLocation());
  const [activeTab, setActiveTab] = useState(initialRoute.tab);
  const [user, setUser] = useState(null);
  const [dbConfig, setDbConfig] = useState(null);
  const [activeStockCardCode, setActiveStockCardCode] = useState(null);
  const [stockCardDateRange, setStockCardDateRange] = useState(null);
  const [substockDrugCode, setSubstockDrugCode] = useState(initialRoute.drugCode);
  const [safetyAlertCount, setSafetyAlertCount] = useState(0);
  const [stockAlerts, setStockAlerts] = useState(null);
  const [dashboardFilterRequest, setDashboardFilterRequest] = useState(null);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [dismissedUpdateTag, setDismissedUpdateTag] = useState(() => {
    try { return sessionStorage.getItem('jhcis_dismissed_update_tag') || ''; } catch (e) { return ''; }
  });
  const [seenUpdatedVer, setSeenUpdatedVer] = useState(() => {
    try { return localStorage.getItem('jhcis_seen_updated_ver') || ''; } catch (e) { return ''; }
  });
  const [mobileSessionReady, setMobileSessionReady] = useState(() => {
    try {
      return Boolean(typeof window !== 'undefined' && localStorage.getItem('jhcis_token'));
    } catch (e) {
      return false;
    }
  });

  // ตรวจจับโหมดมือถือสแกนเบิกยาคลังใน (Mobile Kiosk Mode — ไม่จำค้างใน localStorage เพื่อให้เปิด / แล้วเข้า Dashboard เสมอ)
  const [isMobileMode, setIsMobileMode] = useState(initialRoute.isMobile);

  const navigateToTab = (nextTab, { replace = false } = {}) => {
    const tab = TAB_TO_PATH[nextTab] ? nextTab : 'dashboard';
    setActiveTab(tab);
    try {
      const targetPath = TAB_TO_PATH[tab];
      if (window.location.pathname !== targetPath || window.location.search) {
        window.history[replace ? 'replaceState' : 'pushState']({ tab }, '', targetPath);
      }
    } catch (e) {}
  };

  // Sidebar Pinned & Mobile Open States
  const [isSidebarPinned, setIsSidebarPinned] = useState(() => {
    try {
      return localStorage.getItem('jhcis_sidebar_pinned') === 'true';
    } catch (e) {
      return false;
    }
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Patient Dispense History State
  const [patientDispenseState, setPatientDispenseState] = useState(null);

  // ซิงค์ URL เมื่อกด Back / Forward ในเบราว์เซอร์
  useEffect(() => {
    const handlePopState = () => {
      const next = parseRouteFromLocation();
      setIsMobileMode(next.isMobile);
      setActiveTab(next.tab);
      setSubstockDrugCode(next.drugCode);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Route guard: ถ้าไม่มี user (session) — แสดงหน้า login อย่างเดียว ไม่เรนเดอร์เนื้อหา
  useEffect(() => {
    (async () => {
      // ตรวจสอบพารามิเตอร์จาก QR Code เชื่อมต่อมือถือ (?mobile_token=...&tab=substock-qr&scan=...)
      let detectedMobile = false;
      try {
        const params = new URLSearchParams(window.location.search);
        const mobileToken = params.get('mobile_token');
        const tabParam = params.get('tab');
        const scanParam = params.get('scan') || params.get('drug');
        const isMobileParam = params.get('mobile') === '1';

        if (mobileToken || isMobileParam || scanParam || params.get('tab') === 'substock-mobile' || (tabParam === 'substock-qr' && mobileToken)) {
          detectedMobile = true;
          setIsMobileMode(true);
          if (mobileToken) {
            localStorage.setItem('jhcis_token', mobileToken);
          }
          if (scanParam) {
            setSubstockDrugCode(scanParam);
          }
          const targetMobilePath = scanParam ? `/m/${encodeURIComponent(scanParam)}` : '/m';
          window.history.replaceState({}, document.title, targetMobilePath);
        } else {
          // ล้างค่าค้างเดิม (legacy) เพื่อไม่ให้หน้า / ถูกขังอยู่ในโหมดมือถือ
          try { localStorage.removeItem('jhcis_mobile_mode'); } catch (e) {}
          if (tabParam && TAB_TO_PATH[tabParam]) {
            setActiveTab(tabParam);
            window.history.replaceState({ tab: tabParam }, '', TAB_TO_PATH[tabParam]);
          } else if (scanParam) {
            setSubstockDrugCode(scanParam);
            setActiveTab('substock-qr');
          }
        }
      } catch (e) {}

      // หากเข้ามาในโหมดมือถือ แต่ยังไม่มี session ในเครื่องมือถือ ให้ดึง Mobile Kiosk Session ทันที
      if ((initialRoute.isMobile || detectedMobile) && !localStorage.getItem('jhcis_token')) {
        try {
          const res = await fetch('/api/auth/mobile-kiosk-session');
          const data = await res.json();
          if (data.success && data.token) {
            localStorage.setItem('jhcis_token', data.token);
            setUser(data.user);
          }
        } catch (e) {} finally {
          setMobileSessionReady(true);
        }
      } else {
        setMobileSessionReady(true);
      }

      // สถานะสาธารณะก่อน login (/api/health ไม่ต้องยืนยันตัวตน — ไม่เปิดเผยข้อมูลละเอียดอ่อนไหว)
      await loadPublicStatus();

      const token = localStorage.getItem('jhcis_token');
      if (token) {
        const me = await api.getMe();
        if (me.success) {
          if (!(initialRoute.isMobile || detectedMobile) && me.user?.username === 'mobile_kiosk') {
            try {
              localStorage.removeItem('jhcis_token');
              localStorage.removeItem('jhcis_user');
            } catch (e) {}
            setUser(null);
          } else {
            const saved = (() => { try { return JSON.parse(localStorage.getItem('jhcis_user') || 'null'); } catch (e) { return null; } })();
            setUser(saved || me.user);
          }
        } else {
          setUser(null);
        }
      }
    })();

    const onAuthExpired = () => setUser(null);
    window.addEventListener('jhcis:auth-expired', onAuthExpired);
    return () => window.removeEventListener('jhcis:auth-expired', onAuthExpired);
  }, []);

  // สถานะก่อน login: รู้แค่โหมด + รหัสหน่วย (public) เพียงพอสำหรับหน้า login/ตั้งค่าเริ่มต้น
  const loadPublicStatus = async () => {
    try {
      const res = await fetch('/api/health');
      const h = await res.json();
      if (h && h.status === 'ok') {
        setDbConfig(prev => ({
          ...(prev || {}),
          version: h.version || prev?.version,
          pcucode: h.pcucode || prev?.pcucode,
          mode: h.configuredMode,
          isConnected: h.isConnected,
          _mode: h.mode // 'live' | 'live_unavailable' | 'demo'
        }));
      }
    } catch (e) {}
  };

  const loadSettings = async () => {
    try {
      const res = await api.getSettings();
      if (res.success) {
        setDbConfig({ ...res.data, _mode: res.mode, _schema: res.schema });
        if (res.data.isConnected) {
          // Live mode: refresh ชื่อจริงจาก JHCIS (session จะ refresh อัตโนมัติทุก 12 ชม.)
          try {
            const me = await api.getMe();
            if (me.success) {
              setUser(prev => prev ? { ...prev, ...me.user } : me.user);
            }
          } catch (e) {}
        }
      }
    } catch (e) {}
  };

  const handleLoginSuccess = (userData) => {
    setUser(userData);
    localStorage.setItem('jhcis_user', JSON.stringify(userData));
    loadSettings();
  };

  const handleLogout = async () => {
    try { await api.logout(); } catch (e) {}
    setUser(null);
    localStorage.removeItem('jhcis_user');
    try { sessionStorage.removeItem('jhcis_stock_alert_seen_v1'); } catch (e) {}
    setSafetyAlertCount(0);
    setStockAlerts(null);
  };

  const handleNavigateDashboardFilter = (status) => {
    setDashboardFilterRequest({ status, ts: Date.now() });
    navigateToTab('dashboard');
  };

  // Live polling สำหรับเตือน Triple Whammy ทันทีที่เมนูด้านข้าง
  useEffect(() => {
    if (!user) return;
    let isMounted = true;
    const fetchSafetyBadge = async () => {
      try {
        const res = await api.getLiveSafetyAlerts();
        if (isMounted && res.success && res.data) {
          setSafetyAlertCount(res.data.tripleCount || 0);
        }
      } catch (e) {}
    };
    fetchSafetyBadge();
    const interval = setInterval(fetchSafetyBadge, 30000); // อัปเดตทุก 30 วินาที
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [user]);

  // ตรวจสอบสถานะอัปเดตเวอร์ชันจาก GitHub (ไม่บล็อกหน้าจอ หากออฟไลน์จะเงียบ)
  useEffect(() => {
    if (!user) return;
    let isMounted = true;
    api.getUpdateStatus()
      .then((res) => {
        if (isMounted && res && res.currentVersion) {
          setUpdateInfo(res);
        }
      })
      .catch(() => {});
    return () => { isMounted = false; };
  }, [user]);

  const handleOpenStockCard = (drugcode, dateRange) => {
    setActiveStockCardCode(drugcode);
    setStockCardDateRange(dateRange);
  };

  const handleCloseStockCard = () => {
    setActiveStockCardCode(null);
  };

  const handleOpenSubstockQr = (drugcode = null) => {
    setSubstockDrugCode(drugcode || null);
    setActiveStockCardCode(null);
    navigateToTab('substock-qr');
  };

  const handleOpenPatientDispense = (drugcode, drugname, dateRange) => {
    setPatientDispenseState({ drugcode, drugname, dateRange });
  };

  const handleClosePatientDispense = () => {
    setPatientDispenseState(null);
  };

  const handleImportSuccess = () => {
    navigateToTab('dashboard');
  };

  const handleRequireRelogin = () => {
    handleLogout();
    loadSettings();
  };

  const handleExitMobileMode = () => {
    try { localStorage.removeItem('jhcis_mobile_mode'); } catch (e) {}
    setIsMobileMode(false);
    setSubstockDrugCode(null);
    setActiveTab('dashboard');
    try { window.history.pushState({ tab: 'dashboard' }, '', '/dashboard'); } catch (e) {}
    // ถ้า session ปัจจุบันเป็น mobile_kiosk แบบไม่ต้องรหัสผ่าน ให้ล้างออกเพื่อเข้าสู่หน้า Login ปกติ
    if (user?.username === 'mobile_kiosk') {
      try {
        localStorage.removeItem('jhcis_token');
        localStorage.removeItem('jhcis_user');
      } catch (e) {}
      setUser(null);
    }
  };

  const isLive = dbConfig?._mode === 'live';
  const isDemo = dbConfig?._mode === 'demo';
  const dbDown = dbConfig?._mode === 'live_unavailable';

  // ===== 1. Dedicated Mobile Kiosk Mode: แสดงเฉพาะหน้าจอสแกนเบิกยาคลังใน ไม่แสดงเมนูอื่นใด =====
  if (isMobileMode) {
    if (!mobileSessionReady) {
      return (
        <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 shadow-sm text-center space-y-2 border border-slate-200">
            <div className="w-7 h-7 border-3 border-emerald-600 border-t-transparent rounded-full animate-spin mx-auto" />
            <div className="text-xs sm:text-sm font-bold text-slate-700">กำลังเตรียมหน้าสแกนเบิกยาคลังใน...</div>
          </div>
        </div>
      );
    }
    return (
      <MobileSubstockView
        initialDrugCode={substockDrugCode}
        onExitMobileMode={handleExitMobileMode}
      />
    );
  }

  // ===== 2. Login Gate: แสดงเฉพาะหน้า login จนกว่าจะมี session =====
  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <LoginModal
          onLoginSuccess={handleLoginSuccess}
          isLive={isLive}
          pcucode={dbConfig?.pcucode}
          onConnectionChanged={loadPublicStatus}
        />
        <footer className="py-4 text-center text-xs text-slate-400">
          ระบบบริหารคลังยาและ Drug Stock สำหรับโรงพยาบาลส่งเสริมสุขภาพตำบล (รพ.สต.)
        </footer>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex selection:bg-emerald-100 selection:text-emerald-900">

      {/* Left Auto-Hide Sidebar */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={navigateToTab}
        isPinned={isSidebarPinned}
        setIsPinned={setIsSidebarPinned}
        mobileOpen={mobileMenuOpen}
        setMobileOpen={setMobileMenuOpen}
        user={user}
        onLogout={handleLogout}
        dbConfig={dbConfig}
        safetyAlertCount={safetyAlertCount}
      />

      {/* Right Content Area (Adaptive padding: md:pl-16 when auto-hide, md:pl-[268px] / lg:pl-[288px] when pinned) */}
      <div className={`flex-1 flex flex-col min-w-0 transition-all duration-300 ${
        isSidebarPinned ? 'md:pl-[268px] lg:pl-[288px]' : 'md:pl-16'
      }`}>

        {/* Top Slim Navbar */}
        <Navbar
          activeTab={activeTab}
          setActiveTab={navigateToTab}
          user={user}
          onLogout={handleLogout}
          dbConfig={dbConfig}
          onToggleMobileMenu={() => setMobileMenuOpen(prev => !prev)}
          isSidebarPinned={isSidebarPinned}
          onTogglePin={() => {
            const next = !isSidebarPinned;
            setIsSidebarPinned(next);
            try { localStorage.setItem('jhcis_sidebar_pinned', String(next)); } catch (e) {}
          }}
          safetyAlertCount={safetyAlertCount}
          stockAlerts={stockAlerts}
          onNavigateDashboardFilter={handleNavigateDashboardFilter}
        />

        {/* คำเตือนโหมดจำลอง / DB หลุด — แสดงตลอดเพื่อไม่ให้เข้าใจผิดว่าเป็นข้อมูลจริง */}
        {(isDemo || dbDown) && (
          <div className={`px-4 sm:px-8 py-2.5 text-xs sm:text-sm font-semibold text-center border-b no-print ${
            dbDown ? 'bg-rose-600 text-white border-rose-700' : 'bg-amber-100 text-amber-900 border-amber-300'
          }`}>
            {dbDown
              ? '⚠️ เชื่อมต่อฐานข้อมูล JHCIS ไม่สำเร็จ — ข้อมูลสต็อก/ประวัติจ่ายยาไม่พร้อมใช้งาน (ระบบไม่สลับไปข้อมูลจำลองอัตโนมัติ) กรุณาแจ้งผู้ดูแลระบบ'
              : '🧪 โหมดจำลองข้อมูล (DEMO) — ทุกตัวเลขบนหน้าจอเป็นข้อมูลตัวอย่าง ไม่ใช่สต็อกจริงของหน่วยงาน'}
          </div>
        )}

        {/* แถบแจ้งเตือนเวอร์ชันใหม่บน GitHub / อัปเดตสำเร็จ */}
        {(() => {
          const latestKey = `${updateInfo?.latestVersion || ''}#${updateInfo?.latestBuildNumber || updateInfo?.latestGitSha || 0}`;
          const currentKey = `${updateInfo?.currentVersion || ''}#${updateInfo?.currentBuildNumber || updateInfo?.lastUpdateNotice?.buildNumber || 0}`;
          const noticeKey = updateInfo?.lastUpdateNotice?.toVersion
            ? `${updateInfo.lastUpdateNotice.toVersion}#${updateInfo.lastUpdateNotice.buildNumber || 0}`
            : '';
          const latestBuildLabel = updateInfo?.latestBuildNumber ? ` (Build #${updateInfo.latestBuildNumber})` : '';
          const currentBuildLabel = updateInfo?.currentBuildNumber ? ` (Build #${updateInfo.currentBuildNumber})` : '';

          if (updateInfo?.hasUpdate && dismissedUpdateTag !== latestKey) {
            return (
              <div className="px-4 sm:px-8 py-2 bg-indigo-50 border-b border-indigo-200 text-indigo-900 text-xs flex flex-wrap items-center justify-between gap-2 no-print">
                <div className="flex items-center space-x-2">
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-600 text-white">อัปเดตใหม่</span>
                  <span>
                    พบเวอร์ชันใหม่ <b>v{updateInfo.latestVersion}{latestBuildLabel}</b> บน GitHub (ปัจจุบัน v{updateInfo.currentVersion}{currentBuildLabel}) — ข้อมูลคลังยาเดิมของหน่วยบริการจะไม่สูญหาย
                  </span>
                </div>
                <div className="flex items-center space-x-2">
                  <button
                    type="button"
                    onClick={() => navigateToTab('settings')}
                    className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] transition-colors"
                  >
                    ดูรายละเอียด / อัปเดต
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDismissedUpdateTag(latestKey);
                      try { sessionStorage.setItem('jhcis_dismissed_update_tag', latestKey); } catch (e) {}
                    }}
                    className="text-indigo-400 hover:text-indigo-700 px-1.5 py-0.5 text-xs font-bold"
                    title="ซ่อนชั่วคราว"
                  >
                    ✕
                  </button>
                </div>
              </div>
            );
          }

          if (!updateInfo?.hasUpdate && noticeKey && noticeKey === currentKey && seenUpdatedVer !== noticeKey) {
            return (
              <div className="px-4 sm:px-8 py-2 bg-emerald-50 border-b border-emerald-200 text-emerald-900 text-xs flex items-center justify-between gap-2 no-print">
                <div>
                  ✅ อัปเดตระบบเป็นเวอร์ชัน <b>v{updateInfo.currentVersion}{currentBuildLabel}</b> เรียบร้อยแล้ว (สำรองข้อมูลก่อนอัปเดตอัตโนมัติไว้ในโฟลเดอร์ <code className="font-mono">backup/</code>)
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSeenUpdatedVer(noticeKey);
                    try { localStorage.setItem('jhcis_seen_updated_ver', noticeKey); } catch (e) {}
                  }}
                  className="text-emerald-600 hover:text-emerald-900 px-2 py-0.5 text-xs font-bold"
                >
                  รับทราบ ✕
                </button>
              </div>
            );
          }
          return null;
        })()}

        {/* Main View Area */}
        <main className="flex-1 pb-16">
          {activeTab === 'dashboard' && (
            <DashboardView
              user={user}
              onLogout={handleLogout}
              onOpenStockCard={handleOpenStockCard}
              onOpenPatientDispense={handleOpenPatientDispense}
              onNavigateToImport={() => navigateToTab('import')}
              onNavigateToCount={() => navigateToTab('initial-count')}
              onOpenSubstockQr={handleOpenSubstockQr}
              isSidebarPinned={isSidebarPinned}
              externalFilterRequest={dashboardFilterRequest}
            />
          )}

          {activeTab === 'substock-qr' && (
            <SubstockQrView
              initialDrugCode={substockDrugCode}
              onOpenStockCard={handleOpenStockCard}
              user={user}
            />
          )}

          {activeTab === 'safety' && (
            <DrugSafetyView
              dbConfig={dbConfig}
              onLiveCountChange={(count) => setSafetyAlertCount(count)}
            />
          )}

          {activeTab === 'stock-audit' && (
            <StockAuditView
              onOpenStockCard={handleOpenStockCard}
              onOpenPatientDispense={handleOpenPatientDispense}
              onOpenSubstockQr={handleOpenSubstockQr}
              onNavigateToCount={() => navigateToTab('initial-count')}
              onNavigateToImport={() => navigateToTab('import')}
            />
          )}

          {activeTab === 'initial-count' && (
            <InitialStockCountView
              user={user}
              onCountUpdated={() => {}}
            />
          )}

          {activeTab === 'import' && (
            <ExcelImportView
              onImportSuccess={handleImportSuccess}
            />
          )}

          {activeTab === 'report' && (
            <DrugUsageReportView dbConfig={dbConfig} />
          )}

          {activeTab === 'mapping' && (
            <DrugMappingView />
          )}

          {activeTab === 'catalogue' && (
            <DrugCatalogueView />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              onConfigUpdated={(cfg) => setDbConfig(cfg)}
              onRequireRelogin={handleRequireRelogin}
              user={user}
            />
          )}
        </main>

        {/* System Footer */}
        <footer className="border-t border-slate-200 bg-white py-4 text-center text-xs text-slate-400 no-print">
          <span>
            ระบบบริหารคลังยาและ Drug Stock สำหรับโรงพยาบาลส่งเสริมสุขภาพตำบล (รพ.สต.) • v{updateInfo?.currentVersion || dbConfig?.version || '1.1.0'} •
            {isLive ? ' เชื่อมต่อฐานข้อมูล JHCIS (โหมดอ่านอย่างเดียว — ข้อมูลบันทึกของระบบเก็บในเครื่องนี้)' : isDemo ? ' โหมดจำลองข้อมูล รพ.สต.' : ' ไม่พร้อมใช้งาน (ฐานข้อมูล JHCIS หลุด)'}
          </span>
        </footer>

      </div>

      {/* Stock Card Drill-down Modal */}
      {activeStockCardCode && (
        <StockCardModal
          drugcode={activeStockCardCode}
          initialDateRange={stockCardDateRange}
          onClose={handleCloseStockCard}
          onOpenSubstockQr={handleOpenSubstockQr}
        />
      )}

      {/* Patient Dispensing History Modal */}
      {patientDispenseState && (
        <PatientDispenseModal
          drugcode={patientDispenseState.drugcode}
          drugname={patientDispenseState.drugname}
          initialDateRange={patientDispenseState.dateRange}
          onClose={handleClosePatientDispense}
        />
      )}

      {/* Real-time Safety & Stock Alerts Toast Notifier (corner toast + Windows desktop notification) */}
      <SafetyToastNotifier
        user={user}
        onNavigateSafety={() => navigateToTab('safety')}
        onCountChange={(count) => setSafetyAlertCount(count)}
        onNavigateDashboardFilter={handleNavigateDashboardFilter}
        onStockAlertsChange={setStockAlerts}
      />

    </div>
  );
}
