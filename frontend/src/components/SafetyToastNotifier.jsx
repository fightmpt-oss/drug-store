import React, { useState, useEffect, useRef } from 'react';
import {
  ShieldAlert,
  AlertTriangle,
  AlertOctagon,
  Bell,
  BellRing,
  Volume2,
  VolumeX,
  X,
  Zap,
  ArrowRight,
  Clock,
  CalendarClock,
  TrendingDown
} from 'lucide-react';
import { api } from '../services/api';

const STOCK_ALERT_SESSION_KEY = 'jhcis_stock_alert_seen_v1';

/**
 * Web Audio API synthesized alert chime
 * สร้างเสียงเตือน 2-Tone ทางการแพทย์ โดยไม่ต้องพึ่งพาไฟล์เสียงภายนอก
 */
function playAudioChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      ctx.resume();
    }
    const now = ctx.currentTime;

    // Tone 1: 880 Hz (A5)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(880, now);
    gain1.gain.setValueAtTime(0.2, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.3);

    // Tone 2: 587.33 Hz (D5) - warning harmonic
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(587.33, now + 0.15);
    gain2.gain.setValueAtTime(0.25, now + 0.15);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.15);
    osc2.stop(now + 0.45);
  } catch (err) {
    console.warn('Audio chime playback ignored:', err);
  }
}

/**
 * Softer chime สำหรับแจ้งเตือนสต็อกยา (หมดอายุ / ใกล้หมดอายุ / เหลือน้อย)
 */
function playStockAlertChime(isUrgent = false) {
  if (isUrgent) {
    playAudioChime();
    return;
  }
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      ctx.resume();
    }
    const now = ctx.currentTime;

    // Soft Tone 1: 659.25 Hz (E5)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(659.25, now);
    gain1.gain.setValueAtTime(0.14, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.25);

    // Soft Tone 2: 783.99 Hz (G5)
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(783.99, now + 0.14);
    gain2.gain.setValueAtTime(0.16, now + 0.14);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.14);
    osc2.stop(now + 0.42);
  } catch (err) {
    console.warn('Stock alert chime ignored:', err);
  }
}

/**
 * Native Windows Desktop Notification สำหรับเฝ้าระวังยาตีกัน / Triple Whammy
 */
function triggerDesktopNotification(alert, onClick) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    let title = '🚨 แจ้งเตือนความปลอดภัยด้านยา (JHCIS Drug Alert)';
    if (alert.isTripleWhammy) {
      title = '🚨 ตรวจพบภาวะ Triple Whammy (เสี่ยงไตวายฉุกเฉิน AKI)';
    } else if (alert.hasConflictPairs) {
      title = '⚠️ ตรวจพบยาที่ไม่ควรจ่ายร่วมกัน (Drug Conflict)';
    }

    let bodyText = `ผู้สั่งยา: ${alert.username || '-'}\nผู้ป่วย: ${alert.patientNameMasked || 'ผู้รับบริการ'} (HN: ${alert.hn || alert.pid || '-'})\n`;
    if (alert.conflictPairs && alert.conflictPairs.length > 0) {
      const p = alert.conflictPairs[0];
      bodyText += `ยาตีกัน: ${p.drugA?.drugname || ''} ⚡ ${p.drugB?.drugname || ''}`;
    } else if (alert.isTripleWhammy) {
      bodyText += `จ่าย 3 กลุ่มพร้อมกัน: NSAID + Diuretic + ACEi/ARB`;
    }

    const n = new Notification(title, {
      body: bodyText,
      icon: '/drug-store.ico',
      tag: `jhcis-safety-${alert.visitno}-${Date.now()}`,
      requireInteraction: true
    });

    n.onclick = () => {
      window.focus();
      if (typeof onClick === 'function') onClick();
      n.close();
    };
  } catch (e) {
    console.warn('Desktop notification error:', e);
  }
}

/**
 * Native Windows Desktop Notification สำหรับสต็อกยา (ยาหมดอายุ / ใกล้หมดอายุ / เหลือน้อย)
 * ถ้ามีหลายหมวดพร้อมกัน จะรวมเป็น 1 Notification ที่กระชับเพื่อให้ Windows ไม่ตัดทิ้ง
 */
function triggerStockDesktopNotification(categories, onClickCategory) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  if (!Array.isArray(categories) || categories.length === 0) return;

  try {
    let title = '';
    let bodyText = '';
    const primaryFilterKey = categories[0].filterKey;

    if (categories.length === 1) {
      const c = categories[0];
      if (c.categoryKey === 'expired') {
        title = `🚨 พบยาหมดอายุในคลัง (${c.count} รายการ)`;
      } else if (c.categoryKey === 'near_expiry') {
        title = `⏰ แจ้งเตือนยาใกล้หมดอายุ (${c.count} รายการ)`;
      } else {
        title = `📉 แจ้งเตือนยาเหลือน้อย (${c.count} รายการ)`;
      }

      const lines = (c.items || []).slice(0, 3).map((item) => {
        if (c.categoryKey === 'expired') {
          const overdue = Math.abs(Number(item.nearestExpDays) || 0);
          return `• ${item.drugname} (หมดอายุแล้ว ${overdue} วัน)`;
        }
        if (c.categoryKey === 'near_expiry') {
          return `• ${item.drugname} (อีก ${item.nearestExpDays} วัน • exp ${item.nearestExpDate || '-'})`;
        }
        const runwayText = item.runwayDays !== null && item.runwayDays !== undefined && item.runwayDays < 999
          ? `พอใช้ ~${item.runwayDays} วัน`
          : `เหลือ ${Number(item.currentBalance || 0).toLocaleString()} ${item.drugunit || ''}`;
        return `• ${item.drugname} (${runwayText})`;
      });
      if (c.count > 3) {
        lines.push(`และอีก ${c.count - 3} รายการ — คลิกเพื่อดูทั้งหมด`);
      }
      bodyText = lines.join('\n');
    } else {
      title = `📦 แจ้งเตือนคลังยา รพ.สต. (${categories.length} หมวดสำคัญ)`;
      bodyText = categories.map((c) => {
        const first = c.items?.[0];
        const firstLabel = first ? ` เช่น ${first.drugname}` : '';
        if (c.categoryKey === 'expired') return `🚨 ยาหมดอายุ: ${c.count} รายการ${firstLabel}`;
        if (c.categoryKey === 'near_expiry') return `⏰ ยาใกล้หมดอายุ: ${c.count} รายการ${firstLabel}`;
        return `📉 ยาเหลือน้อย: ${c.count} รายการ${firstLabel}`;
      }).join('\n') + '\nคลิกเพื่อเปิดดูรายการในแดชบอร์ด';
    }

    const n = new Notification(title, {
      body: bodyText,
      icon: '/drug-store.ico',
      tag: `jhcis-stock-${categories.map(c => c.categoryKey).join('-')}`,
      requireInteraction: true
    });

    n.onclick = () => {
      window.focus();
      if (typeof onClickCategory === 'function') onClickCategory(primaryFilterKey);
      n.close();
    };
  } catch (e) {
    console.warn('Stock desktop notification error:', e);
  }
}

function buildStockToastCategory(categoryKey, payload) {
  if (categoryKey === 'expired') {
    return {
      categoryKey: 'expired',
      filterKey: 'expired',
      title: `🚨 พบยาหมดอายุในคลัง (${payload.count} รายการ)`,
      subtitle: 'ห้ามจ่ายให้ผู้ป่วย — กรุณาตรวจสอบและตัดจำหน่าย',
      count: payload.count,
      items: payload.items || [],
      totalSeconds: 18
    };
  }
  if (categoryKey === 'near_expiry') {
    return {
      categoryKey: 'near_expiry',
      filterKey: 'near_expiry',
      title: `⏰ ยาใกล้หมดอายุ (${payload.count} รายการ)`,
      subtitle: payload.criticalCount > 0
        ? `เร่งด่วน ≤3 เดือน (${payload.criticalCount}) • เตือน ≤6 เดือน (${payload.warningCount || 0})`
        : 'ใกล้หมดอายุภายใน 6 เดือน — ควรวางแผนจ่ายตาม FEFO',
      count: payload.count,
      criticalCount: payload.criticalCount || 0,
      warningCount: payload.warningCount || 0,
      items: payload.items || [],
      totalSeconds: 18
    };
  }
  return {
    categoryKey: 'low_stock',
    filterKey: 'low_stock',
    title: `📉 ยาเหลือน้อย / เสี่ยงขาด (${payload.count} รายการ)`,
    subtitle: 'คงเหลือต่ำกว่าเกณฑ์ หรือพอใช้ < 30 วัน',
    count: payload.count,
    items: payload.items || [],
    totalSeconds: 18
  };
}

function buildDemoStockAlerts() {
  return {
    checkedAt: new Date().toISOString(),
    expired: {
      count: 1,
      codes: ['DEMO-EXP'],
      items: [
        {
          drugcode: '0175',
          drugname: 'GEMFIBROZIL 600 MG (ตัวอย่าง)',
          drugunit: 'เม็ด',
          mainStoreBalance: 120,
          currentBalance: 120,
          nearestExpDate: '2026-11-15',
          nearestExpDays: -17
        }
      ]
    },
    nearExpiry: {
      count: 2,
      criticalCount: 1,
      warningCount: 1,
      codes: ['DEMO-NEAR1', 'DEMO-NEAR2'],
      items: [
        {
          drugcode: '0023',
          drugname: 'IBUPROFEN TAB 400 MG (ตัวอย่าง)',
          drugunit: 'เม็ด',
          isCritical: true,
          nearestExpDate: '2027-01-20',
          nearestExpDays: 49
        },
        {
          drugcode: '0422',
          drugname: 'PARACETAMOL TAB 500 MG (ตัวอย่าง)',
          drugunit: 'เม็ด',
          isCritical: false,
          nearestExpDate: '2027-04-30',
          nearestExpDays: 149
        }
      ]
    },
    lowStock: {
      count: 2,
      codes: ['DEMO-LOW1', 'DEMO-LOW2'],
      items: [
        {
          drugcode: '0005',
          drugname: 'OMEPRAZOLE 20 MG CAP (ตัวอย่าง)',
          drugunit: 'แคปซูล',
          currentBalance: 90,
          mainStoreBalance: 90,
          runwayDays: 12
        },
        {
          drugcode: '0585',
          drugname: 'VITAMIN B CO TAB (ตัวอย่าง)',
          drugunit: 'เม็ด',
          currentBalance: 150,
          mainStoreBalance: 150,
          runwayDays: 21
        }
      ]
    }
  };
}

export default function SafetyToastNotifier({
  user,
  onNavigateSafety,
  onCountChange,
  onNavigateDashboardFilter,
  onStockAlertsChange
}) {
  const [toasts, setToasts] = useState([]);
  const [hoveredToastId, setHoveredToastId] = useState(null);
  const [soundEnabled, setSoundEnabled] = useState(() => {
    try {
      return localStorage.getItem('jhcis_safety_sound') !== 'false';
    } catch (e) {
      return true;
    }
  });
  const [desktopPermission, setDesktopPermission] = useState(() => {
    return typeof Notification !== 'undefined' ? Notification.permission : 'default';
  });

  const soundEnabledRef = useRef(soundEnabled);
  const desktopPermissionRef = useRef(desktopPermission);
  const latestStockAlertsRef = useRef(null);
  const onCountChangeRef = useRef(onCountChange);
  const onStockAlertsChangeRef = useRef(onStockAlertsChange);
  const onNavigateSafetyRef = useRef(onNavigateSafety);
  const onNavigateDashboardFilterRef = useRef(onNavigateDashboardFilter);

  useEffect(() => { soundEnabledRef.current = soundEnabled; }, [soundEnabled]);
  useEffect(() => { desktopPermissionRef.current = desktopPermission; }, [desktopPermission]);
  useEffect(() => { onCountChangeRef.current = onCountChange; }, [onCountChange]);
  useEffect(() => { onStockAlertsChangeRef.current = onStockAlertsChange; }, [onStockAlertsChange]);
  useEffect(() => { onNavigateSafetyRef.current = onNavigateSafety; }, [onNavigateSafety]);
  useEffect(() => { onNavigateDashboardFilterRef.current = onNavigateDashboardFilter; }, [onNavigateDashboardFilter]);

  // เก็บ visitno และ signature ที่เคยแจ้งเตือนแล้วเพื่อป้องกันการแจ้งซ้ำ
  const seenVisitsRef = useRef(new Map());
  const isFirstSafetyRunRef = useRef(true);

  const isSecure = typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true;

  // ขอสิทธิ์แสดง Native Desktop Notification ของระบบ Windows
  const requestNotificationPermission = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      alert('เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือนมุมจอ Windows');
      return;
    }
    if (!window.isSecureContext) {
      alert('ระบบแจ้งเตือนมุมจอ Windows รองรับเฉพาะการเปิดผ่าน http://localhost:5050 หรือ HTTPS\n(การเปิดผ่าน IP วงแลน HTTP ยังคงแสดงกล่องแจ้งเตือนมุมขวาในหน้าเว็บ + เสียงเตือนได้ตามปกติ)');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      setDesktopPermission(perm);
      desktopPermissionRef.current = perm;
      window.dispatchEvent(new CustomEvent('jhcis:desktop-permission-changed', { detail: { permission: perm } }));
      if (perm === 'granted') {
        new Notification('🔔 เปิดการแจ้งเตือนมุมจอสำเร็จ', {
          body: 'ระบบจะเด้งเตือนมุมขวาล่างของ Windows ทันทีเมื่อพบยาตีกัน, ยาหมดอายุ, ใกล้หมดอายุ หรือยาเหลือน้อย',
          icon: '/drug-store.ico'
        });
      }
    } catch (err) {
      console.warn('Permission request error:', err);
    }
  };

  // สลับเปิด/ปิดเสียงเตือน
  const toggleSound = () => {
    const next = !soundEnabledRef.current;
    setSoundEnabled(next);
    soundEnabledRef.current = next;
    try {
      localStorage.setItem('jhcis_safety_sound', String(next));
    } catch (e) {}
    window.dispatchEvent(new CustomEvent('jhcis:alert-sound-changed', { detail: { enabled: next } }));
    if (next) {
      playAudioChime();
    }
  };

  const dismissToast = (id) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };

  const dismissAllToasts = () => {
    setToasts([]);
  };

  // ยิง Toast เตือนความปลอดภัย (Drug Conflict / Triple Whammy)
  const triggerAlertToast = (alert, isTest = false) => {
    const toastId = `safety_${alert.visitno || 'test'}_${Date.now()}_${Math.random()}`;
    const newToast = {
      id: toastId,
      kind: 'safety',
      alert,
      isTest,
      timestamp: new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      totalSeconds: 15,
      remainingSeconds: 15
    };

    setToasts(prev => [newToast, ...prev].slice(0, 4));

    if (soundEnabledRef.current) {
      playAudioChime();
    }

    if (desktopPermissionRef.current === 'granted') {
      triggerDesktopNotification(alert, () => {
        if (onNavigateSafetyRef.current) onNavigateSafetyRef.current();
      });
    }
  };

  // ยิง Toast แจ้งเตือนสต็อกยา (หมดอายุ / ใกล้หมดอายุ / เหลือน้อย) + Windows Notification
  const triggerStockAlertToasts = (categories, isTest = false) => {
    if (!Array.isArray(categories) || categories.length === 0) return;

    const tsLabel = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const newToasts = categories.map((cat) => ({
      id: `stock_${cat.categoryKey}_${Date.now()}_${Math.random()}`,
      kind: 'stock',
      stock: cat,
      isTest,
      timestamp: tsLabel,
      totalSeconds: cat.totalSeconds || 18,
      remainingSeconds: cat.totalSeconds || 18
    }));

    setToasts(prev => [...newToasts, ...prev].slice(0, 4));

    if (soundEnabledRef.current) {
      const hasUrgent = categories.some(c => c.categoryKey === 'expired');
      playStockAlertChime(hasUrgent);
    }

    if (desktopPermissionRef.current === 'granted') {
      triggerStockDesktopNotification(categories, (filterKey) => {
        if (onNavigateDashboardFilterRef.current) onNavigateDashboardFilterRef.current(filterKey);
      });
    }
  };

  // 1) Fast Poller ตรวจจับการคีย์ยาใน JHCIS ทุก 4 วินาที
  useEffect(() => {
    if (!user) return;
    let isMounted = true;

    const pollSafety = async () => {
      try {
        const res = await api.getLiveSafetyAlerts();
        if (!isMounted || !res.success || !res.data) return;

        const alerts = res.data.alerts || [];
        const criticalTotal = (res.data.tripleCount || 0) + (res.data.conflictPairCount || 0);

        if (onCountChangeRef.current) {
          onCountChangeRef.current(criticalTotal);
        }

        if (isFirstSafetyRunRef.current) {
          alerts.forEach(a => {
            const sig = `${a.visitno}_${a.totalPrescribed || 0}_${a.conflictPairs?.length || 0}_${a.isTripleWhammy ? '1' : '0'}`;
            seenVisitsRef.current.set(String(a.visitno), sig);
          });
          isFirstSafetyRunRef.current = false;
          return;
        }

        alerts.forEach(a => {
          const vKey = String(a.visitno);
          const sig = `${a.visitno}_${a.totalPrescribed || 0}_${a.conflictPairs?.length || 0}_${a.isTripleWhammy ? '1' : '0'}`;
          const prevSig = seenVisitsRef.current.get(vKey);

          if (!prevSig || prevSig !== sig) {
            seenVisitsRef.current.set(vKey, sig);
            triggerAlertToast(a, false);
          }
        });
      } catch (err) {
        // เงียบไว้ใน polling เพื่อไม่ให้ขัดจังหวะการทำงาน
      }
    };

    pollSafety();
    const interval = setInterval(pollSafety, 4000);

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [user]);

  // 2) Stock Alerts Poller (ยาหมดอายุ / ใกล้หมดอายุ / เหลือน้อย) ทันทีเมื่อเข้าใช้และทุก 60 วินาที
  useEffect(() => {
    if (!user) return;
    let isMounted = true;

    const pollStockAlerts = async () => {
      try {
        const res = await api.getStockAlerts();
        if (!isMounted || !res.success || !res.data) return;

        const data = res.data;
        latestStockAlertsRef.current = data;
        if (onStockAlertsChangeRef.current) {
          onStockAlertsChangeRef.current(data);
        }

        const currentCodes = {
          expired: data.expired?.codes || [],
          nearExpiry: data.nearExpiry?.codes || [],
          lowStock: data.lowStock?.codes || []
        };

        let prevSeen = null;
        try {
          const raw = sessionStorage.getItem(STOCK_ALERT_SESSION_KEY);
          if (raw) prevSeen = JSON.parse(raw);
        } catch (e) {}

        const categoriesToNotify = [];

        if (!prevSeen) {
          // โหลดครั้งแรกของ Session: แจ้งเตือนสรุปทุกหมวดที่พบปัญหา
          if ((data.expired?.count || 0) > 0) {
            categoriesToNotify.push(buildStockToastCategory('expired', data.expired));
          }
          if ((data.nearExpiry?.count || 0) > 0) {
            categoriesToNotify.push(buildStockToastCategory('near_expiry', data.nearExpiry));
          }
          if ((data.lowStock?.count || 0) > 0) {
            categoriesToNotify.push(buildStockToastCategory('low_stock', data.lowStock));
          }
        } else {
          // โพลรอบถัดไป: เด้งเตือนเฉพาะหมวดที่มีรายการยาใหม่เพิ่มเข้ามา
          const prevExp = new Set(prevSeen.expired || []);
          const newExpCount = currentCodes.expired.filter(c => !prevExp.has(c)).length;
          if (newExpCount > 0 && (data.expired?.count || 0) > 0) {
            categoriesToNotify.push(buildStockToastCategory('expired', data.expired));
          }

          const prevNear = new Set(prevSeen.nearExpiry || []);
          const newNearCount = currentCodes.nearExpiry.filter(c => !prevNear.has(c)).length;
          if (newNearCount > 0 && (data.nearExpiry?.count || 0) > 0) {
            categoriesToNotify.push(buildStockToastCategory('near_expiry', data.nearExpiry));
          }

          const prevLow = new Set(prevSeen.lowStock || []);
          const newLowCount = currentCodes.lowStock.filter(c => !prevLow.has(c)).length;
          if (newLowCount > 0 && (data.lowStock?.count || 0) > 0) {
            categoriesToNotify.push(buildStockToastCategory('low_stock', data.lowStock));
          }
        }

        try {
          sessionStorage.setItem(STOCK_ALERT_SESSION_KEY, JSON.stringify(currentCodes));
        } catch (e) {}

        if (categoriesToNotify.length > 0) {
          triggerStockAlertToasts(categoriesToNotify, false);
        }
      } catch (err) {
        // เงียบไว้ระหว่าง polling
      }
    };

    pollStockAlerts();
    const interval = setInterval(pollStockAlerts, 60000);

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [user]);

  // 3) Custom Events: ทดสอบแจ้งเตือน / ขอสิทธิ์ Windows / สลับเสียง
  useEffect(() => {
    const handleTestSafety = (e) => {
      const mockAlert = e.detail || {
        visitno: '99010045',
        patientNameMasked: 'นาย สมนึก ใจดี',
        pid: '1024',
        hn: '1024',
        pidMasked: '1024',
        username: user?.username || '1Palawat',
        severity: 'CRITICAL',
        isTripleWhammy: false,
        hasConflictPairs: true,
        title: '⚠️ ตรวจพบยาที่ไม่ควรจ่ายร่วมกัน (2-Drug Conflict)',
        conflictPairs: [
          {
            drugA: { drugcode: '0639', drugname: 'DICLOFENAC TAB 25 mg.' },
            drugB: { drugcode: '0023', drugname: 'IBUPROFEN TAB 400 MG' },
            reason: 'ซ้ำซ้อนกลุ่ม NSAIDs เสี่ยงแผลในกระเพาะอาหาร เลือดออก และไตวายเฉียบพลัน (Acute Kidney Injury: AKI)'
          }
        ]
      };
      triggerAlertToast(mockAlert, true);
    };

    const handleTestStock = () => {
      const live = latestStockAlertsRef.current;
      const hasLive = live && (
        (live.expired?.count || 0) > 0 ||
        (live.nearExpiry?.count || 0) > 0 ||
        (live.lowStock?.count || 0) > 0
      );
      const source = hasLive ? live : buildDemoStockAlerts();
      const cats = [];
      if ((source.expired?.count || 0) > 0) cats.push(buildStockToastCategory('expired', source.expired));
      if ((source.nearExpiry?.count || 0) > 0) cats.push(buildStockToastCategory('near_expiry', source.nearExpiry));
      if ((source.lowStock?.count || 0) > 0) cats.push(buildStockToastCategory('low_stock', source.lowStock));
      triggerStockAlertToasts(cats, !hasLive);
    };

    const handleRequestPermission = () => {
      requestNotificationPermission();
    };

    const handleToggleSound = () => {
      toggleSound();
    };

    window.addEventListener('jhcis:test-safety-toast', handleTestSafety);
    window.addEventListener('jhcis:test-stock-toast', handleTestStock);
    window.addEventListener('jhcis:request-desktop-notify', handleRequestPermission);
    window.addEventListener('jhcis:toggle-alert-sound', handleToggleSound);

    return () => {
      window.removeEventListener('jhcis:test-safety-toast', handleTestSafety);
      window.removeEventListener('jhcis:test-stock-toast', handleTestStock);
      window.removeEventListener('jhcis:request-desktop-notify', handleRequestPermission);
      window.removeEventListener('jhcis:toggle-alert-sound', handleToggleSound);
    };
  }, [user]);

  // นับเวลาถอยหลังเพื่อปิด Toast อัตโนมัติ (หยุดนับเมื่อเอาเมาส์ชี้ค้างไว้)
  useEffect(() => {
    if (toasts.length === 0) return;
    const timer = setInterval(() => {
      setToasts(prev =>
        prev
          .map(t => (t.id === hoveredToastId ? t : { ...t, remainingSeconds: t.remainingSeconds - 1 }))
          .filter(t => t.remainingSeconds > 0)
      );
    }, 1000);
    return () => clearInterval(timer);
  }, [toasts.length, hoveredToastId]);

  const renderStockToast = (toast) => {
    const { id, stock, isTest, timestamp, remainingSeconds, totalSeconds } = toast;
    const isExpired = stock.categoryKey === 'expired';
    const isNearExpiry = stock.categoryKey === 'near_expiry';

    const borderClass = isExpired
      ? 'border-red-600 shadow-red-950/20'
      : isNearExpiry
      ? 'border-amber-500 shadow-amber-950/20'
      : 'border-orange-500 shadow-orange-950/20';

    const headerBgClass = isExpired
      ? 'bg-gradient-to-r from-red-600 to-rose-700'
      : isNearExpiry
      ? 'bg-gradient-to-r from-amber-500 to-orange-600'
      : 'bg-gradient-to-r from-orange-600 to-rose-600';

    const boxBgClass = isExpired
      ? 'bg-rose-50/85 border-rose-200'
      : isNearExpiry
      ? 'bg-amber-50/85 border-amber-200'
      : 'bg-orange-50/85 border-orange-200';

    const buttonBgClass = isExpired
      ? 'bg-red-600 hover:bg-red-700'
      : isNearExpiry
      ? 'bg-amber-600 hover:bg-amber-700'
      : 'bg-orange-600 hover:bg-orange-700';

    const progressBgClass = isExpired
      ? 'bg-red-500'
      : isNearExpiry
      ? 'bg-amber-500'
      : 'bg-orange-500';

    const HeaderIcon = isExpired ? AlertOctagon : isNearExpiry ? CalendarClock : TrendingDown;

    return (
      <div
        key={id}
        onMouseEnter={() => setHoveredToastId(id)}
        onMouseLeave={() => setHoveredToastId(prev => (prev === id ? null : prev))}
        className={`pointer-events-auto rounded-2xl bg-white/95 backdrop-blur-md shadow-2xl border-2 transition-all duration-300 ease-out overflow-hidden transform hover:scale-[1.01] ${borderClass}`}
      >
        {/* Top Header Strip */}
        <div className={`px-4 py-2.5 flex items-center justify-between text-white ${headerBgClass}`}>
          <div className="flex items-center gap-2 min-w-0">
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-white"></span>
            </span>
            <div className="font-extrabold text-xs sm:text-sm tracking-wide flex items-center gap-1.5 truncate">
              <HeaderIcon className="w-4 h-4 shrink-0" />
              <span className="truncate">{stock.title}</span>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={toggleSound}
              className="p-1 rounded-md hover:bg-white/20 text-white/90 hover:text-white transition-colors cursor-pointer"
              title={soundEnabled ? 'ปิดเสียงเตือน' : 'เปิดเสียงเตือน'}
            >
              {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5 text-rose-100" />}
            </button>
            <button
              type="button"
              onClick={() => dismissToast(id)}
              className="p-1 rounded-md hover:bg-white/20 text-white/90 hover:text-white transition-colors cursor-pointer"
              title="ปิดการแจ้งเตือนนี้"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-3.5 sm:p-4 text-slate-800 space-y-2.5 text-xs">
          <div className="flex items-center justify-between text-[11px] text-slate-500 border-b border-slate-100 pb-1.5 gap-2">
            <span className="font-semibold text-slate-700 truncate">{stock.subtitle}</span>
            <div className="flex items-center gap-1 shrink-0 text-slate-400 font-mono text-[10px]">
              <Clock className="w-3 h-3" />
              <span>{timestamp}</span>
              {isTest && <span className="bg-emerald-100 text-emerald-800 px-1 rounded text-[9px] font-bold">DEMO</span>}
            </div>
          </div>

          <div className={`rounded-xl border p-2.5 space-y-1.5 ${boxBgClass}`}>
            {(stock.items || []).slice(0, 3).map((item, idx) => (
              <div
                key={`${item.drugcode}-${idx}`}
                className="flex items-center justify-between gap-2 bg-white/90 rounded-lg px-2.5 py-1.5 border border-white shadow-2xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-slate-900 truncate text-[11px] sm:text-xs">
                    {item.drugname}
                  </div>
                  <div className="text-[10px] text-slate-500 truncate">
                    รหัส {item.drugcode}
                    {item.lotno ? ` • Lot ${item.lotno}` : ''}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  {isExpired ? (
                    <span className="inline-flex flex-col items-end">
                      <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-800 font-extrabold text-[10px]">
                        หมดอายุแล้ว {Math.abs(Number(item.nearestExpDays) || 0)} วัน
                      </span>
                      <span className="text-[9px] text-slate-500 font-mono mt-0.5">exp {item.nearestExpDate || '-'}</span>
                    </span>
                  ) : isNearExpiry ? (
                    <span className="inline-flex flex-col items-end">
                      <span className={`px-1.5 py-0.5 rounded font-extrabold text-[10px] ${
                        item.isCritical ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'
                      }`}>
                        อีก {item.nearestExpDays} วัน
                      </span>
                      <span className="text-[9px] text-slate-500 font-mono mt-0.5">exp {item.nearestExpDate || '-'}</span>
                    </span>
                  ) : (
                    <span className="inline-flex flex-col items-end">
                      <span className="px-1.5 py-0.5 rounded bg-orange-100 text-orange-900 font-extrabold text-[10px]">
                        เหลือ {Number(item.currentBalance || 0).toLocaleString()} {item.drugunit || ''}
                      </span>
                      <span className="text-[9px] text-slate-500 mt-0.5">
                        {item.runwayDays !== null && item.runwayDays !== undefined && item.runwayDays < 999
                          ? `พอใช้ ~${item.runwayDays} วัน`
                          : item.minstock ? `เกณฑ์ต่ำสุด ${Number(item.minstock).toLocaleString()}` : 'เสี่ยงขาด'}
                      </span>
                    </span>
                  )}
                </div>
              </div>
            ))}

            {stock.count > 3 && (
              <div className="text-center text-[11px] font-semibold text-slate-600 pt-0.5">
                และอีก {(stock.count - 3).toLocaleString()} รายการในคลังยา
              </div>
            )}
          </div>

          <div className="flex items-center justify-between pt-0.5 gap-2">
            <span className="text-[10px] text-slate-400">
              {hoveredToastId === id ? 'หยุดนับเวลาชั่วคราว' : `ปิดอัตโนมัติใน ${remainingSeconds} วิ`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => dismissToast(id)}
                className="px-2.5 py-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
              >
                รับทราบ
              </button>
              <button
                type="button"
                onClick={() => {
                  dismissToast(id);
                  if (onNavigateDashboardFilterRef.current) {
                    onNavigateDashboardFilterRef.current(stock.filterKey);
                  }
                }}
                className={`flex items-center gap-1 px-3 py-1 text-white rounded-lg text-xs font-bold shadow-xs transition-transform active:scale-95 cursor-pointer ${buttonBgClass}`}
              >
                <span>ดูรายการทั้งหมด</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="h-1 bg-slate-100 w-full overflow-hidden">
          <div
            className={`h-full transition-all duration-1000 ease-linear ${progressBgClass}`}
            style={{ width: `${(remainingSeconds / (totalSeconds || 18)) * 100}%` }}
          />
        </div>
      </div>
    );
  };

  return (
    <>
      {/* แถบ Banner ขอสิทธิ์ Windows Desktop Notification (แสดงเฉพาะเมื่อ browser อยู่ใน Secure Context เช่น localhost) */}
      {desktopPermission === 'default' && isSecure && (
        <div className="fixed top-16 right-4 z-40 max-w-sm bg-gradient-to-r from-amber-500 to-orange-500 text-white p-3 rounded-xl shadow-xl border border-amber-300 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <BellRing className="w-4 h-4 shrink-0 animate-bounce" />
            <span>เปิดแจ้งเตือนมุมจอ Windows (ยาตีกัน, ยาหมดอายุ, ใกล้หมดอายุ, ยาเหลือน้อย) หรือไม่?</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={requestNotificationPermission}
              className="bg-white text-amber-900 font-bold px-2 py-1 rounded-lg hover:bg-amber-50 text-[11px] shadow-xs cursor-pointer"
            >
              เปิดใช้งาน
            </button>
            <button
              type="button"
              onClick={() => {
                setDesktopPermission('dismissed');
                desktopPermissionRef.current = 'dismissed';
              }}
              className="text-white/80 hover:text-white p-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Floating Facebook-Style Toast Notifications Container (Fixed Bottom-Right Corner) */}
      <div
        className="fixed bottom-5 right-5 z-[9999] flex flex-col gap-3 max-w-sm sm:max-w-md w-[calc(100vw-2.5rem)] pointer-events-none"
        aria-live="assertive"
      >
        {toasts.map((toast) => {
          if (toast.kind === 'stock') {
            return renderStockToast(toast);
          }

          const { id, alert, isTest, timestamp, remainingSeconds, totalSeconds } = toast;
          const isCritical = alert.severity === 'CRITICAL' || alert.isTripleWhammy;
          const conflict = alert.conflictPairs && alert.conflictPairs[0];

          return (
            <div
              key={id}
              onMouseEnter={() => setHoveredToastId(id)}
              onMouseLeave={() => setHoveredToastId(prev => (prev === id ? null : prev))}
              className={`pointer-events-auto rounded-2xl bg-white/95 backdrop-blur-md shadow-2xl border-2 transition-all duration-300 ease-out overflow-hidden transform hover:scale-[1.01] ${
                isCritical
                  ? 'border-rose-500 shadow-rose-950/20'
                  : 'border-amber-500 shadow-amber-950/20'
              }`}
            >
              {/* Top Header Strip */}
              <div className={`px-4 py-2.5 flex items-center justify-between text-white ${
                isCritical
                  ? 'bg-gradient-to-r from-rose-600 to-red-600'
                  : 'bg-gradient-to-r from-amber-600 to-orange-600'
              }`}>
                <div className="flex items-center gap-2 min-w-0">
                  <span className="relative flex h-3 w-3 shrink-0">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-white"></span>
                  </span>
                  <div className="font-extrabold text-xs sm:text-sm tracking-wide flex items-center gap-1.5 truncate">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>
                      {alert.isTripleWhammy
                        ? '🚨 ตรวจพบภาวะ Triple Whammy!'
                        : alert.hasConflictPairs
                        ? '⚠️ ตรวจพบยาที่ไม่ควรจ่ายร่วมกัน'
                        : '⚠️ คำเตือนความปลอดภัยด้านยา'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={toggleSound}
                    className="p-1 rounded-md hover:bg-white/20 text-white/90 hover:text-white transition-colors cursor-pointer"
                    title={soundEnabled ? 'ปิดเสียงเตือน' : 'เปิดเสียงเตือน'}
                  >
                    {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5 text-rose-200" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => dismissToast(id)}
                    className="p-1 rounded-md hover:bg-white/20 text-white/90 hover:text-white transition-colors cursor-pointer"
                    title="ปิดการแจ้งเตือนนี้"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Toast Body Content */}
              <div className="p-3.5 sm:p-4 text-slate-800 space-y-2.5 text-xs sm:text-sm">
                <div className="flex items-center justify-between text-[11px] text-slate-500 border-b border-slate-100 pb-2">
                  <div className="flex items-center gap-1 font-semibold text-slate-700 truncate">
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-mono text-[10px]">
                      ผู้สั่ง: {alert.username || '-'}
                    </span>
                    <span className="text-slate-400">•</span>
                    <span className="truncate">
                      ผู้ป่วย: <strong className="text-slate-900">{alert.patientNameMasked || 'ผู้รับบริการ'}</strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0 text-slate-400 font-mono text-[10px]">
                    <Clock className="w-3 h-3" />
                    <span>{timestamp}</span>
                    {isTest && <span className="bg-emerald-100 text-emerald-800 px-1 rounded text-[9px] font-bold">TEST</span>}
                  </div>
                </div>

                {conflict ? (
                  <div className="bg-rose-50/80 border border-rose-200/80 rounded-xl p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-bold text-rose-800">
                      <span className="flex items-center gap-1">
                        <Zap className="w-3.5 h-3.5 text-rose-600 fill-rose-600 animate-pulse" />
                        คู่ยาที่ขัดแย้ง (ตรวจพบในใบสั่งยาเดียวกัน):
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 font-semibold text-xs">
                      <span className="px-2 py-1 bg-white rounded-lg border border-rose-300 text-rose-900 shadow-2xs font-mono">
                        💊 {conflict.drugA?.drugname || conflict.drugA?.drugcode}
                      </span>
                      <span className="text-rose-600 font-black text-sm">⚡</span>
                      <span className="px-2 py-1 bg-white rounded-lg border border-rose-300 text-rose-900 shadow-2xs font-mono">
                        💊 {conflict.drugB?.drugname || conflict.drugB?.drugcode}
                      </span>
                    </div>

                    <p className="text-[11px] text-rose-700 leading-relaxed font-normal">
                      <strong>ผลกระทบ:</strong> {conflict.reason}
                    </p>
                  </div>
                ) : alert.isTripleWhammy ? (
                  <div className="bg-rose-50/80 border border-rose-200/80 rounded-xl p-2.5 space-y-1.5">
                    <div className="text-[11px] font-bold text-rose-900 flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                      การสั่งใช้ยา 3 กลุ่มเสี่ยงไตวายฉุกเฉิน (AKI):
                    </div>
                    <div className="grid grid-cols-1 gap-1 text-[11px]">
                      {alert.nsaids && alert.nsaids.length > 0 && (
                        <div className="text-slate-700 flex items-center">
                          <span className="w-2 h-2 rounded-full bg-rose-500 mr-1.5 shrink-0" />
                          <span><strong>NSAID:</strong> {alert.nsaids.map(d => d.drugname).join(', ')}</span>
                        </div>
                      )}
                      {alert.diuretics && alert.diuretics.length > 0 && (
                        <div className="text-slate-700 flex items-center">
                          <span className="w-2 h-2 rounded-full bg-sky-500 mr-1.5 shrink-0" />
                          <span><strong>Diuretic:</strong> {alert.diuretics.map(d => d.drugname).join(', ')}</span>
                        </div>
                      )}
                      {alert.aceiArbs && alert.aceiArbs.length > 0 && (
                        <div className="text-slate-700 flex items-center">
                          <span className="w-2 h-2 rounded-full bg-purple-500 mr-1.5 shrink-0" />
                          <span><strong>ACEi/ARB:</strong> {alert.aceiArbs.map(d => d.drugname).join(', ')}</span>
                        </div>
                      )}
                    </div>
                    <p className="text-[11px] text-rose-700 leading-relaxed">
                      กลไก: เลือดเข้าไตลดลง + แรงดันต้านออกหายไป + ปริมาตรเลือดรวมลดลง ทำให้แรงดันการกรองตกดิ่งฉับพลัน
                    </p>
                  </div>
                ) : (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 text-[11px] text-amber-900">
                    {alert.title || 'พบความเสี่ยงจากการสั่งใช้ยาร่วมกัน'}
                  </div>
                )}

                <div className="flex items-center justify-between pt-1 gap-2">
                  <span className="text-[10px] text-slate-400">
                    {hoveredToastId === id ? 'หยุดนับเวลาชั่วคราว' : `ปิดอัตโนมัติใน ${remainingSeconds} วิ`}
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => dismissToast(id)}
                      className="px-2.5 py-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                    >
                      รับทราบ
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        dismissToast(id);
                        if (onNavigateSafetyRef.current) onNavigateSafetyRef.current();
                      }}
                      className={`flex items-center gap-1 px-3 py-1 text-white rounded-lg text-xs font-bold shadow-xs transition-transform active:scale-95 cursor-pointer ${
                        isCritical
                          ? 'bg-rose-600 hover:bg-rose-700'
                          : 'bg-amber-600 hover:bg-amber-700'
                      }`}
                    >
                      <span>ดูรายละเอียด</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="h-1 bg-slate-100 w-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-1000 ease-linear ${
                    isCritical ? 'bg-rose-500' : 'bg-amber-500'
                  }`}
                  style={{ width: `${(remainingSeconds / (totalSeconds || 15)) * 100}%` }}
                />
              </div>
            </div>
          );
        })}

        {/* ปุ่มลบทั้งหมด (แสดงเมื่อมีตั้งแต่ 2 ใบขึ้นไป) */}
        {toasts.length > 1 && (
          <div className="flex justify-end pointer-events-auto">
            <button
              type="button"
              onClick={dismissAllToasts}
              className="px-3 py-1 bg-slate-800/80 hover:bg-slate-900 text-white text-[11px] font-bold rounded-full shadow-lg backdrop-blur-xs transition-colors cursor-pointer"
            >
              ปิดการแจ้งเตือนทั้งหมด ({toasts.length})
            </button>
          </div>
        )}
      </div>
    </>
  );
}
