import React, { useState, useEffect, useRef, useMemo } from 'react';
import jsQR from 'jsqr';
import {
  QrCode,
  Camera,
  Search,
  Package,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Printer,
  History,
  Trash2,
  FileText,
  RefreshCw,
  Layers,
  Sparkles,
  X,
  Check,
  ScanLine,
  Smartphone,
  Wifi,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Calendar,
  Eye
} from 'lucide-react';
import { api } from '../services/api';
import { decodeQrFromImageFile } from '../utils/qrPhotoDecoder';
import { LABEL_PRESETS, printDrugStickers } from '../utils/thermalLabelPrinter';

function formatThaiDateBe(isoStr) {
  if (!isoStr) return '';
  const parts = String(isoStr).slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return isoStr;
  const [y, m, d] = parts;
  const months = ['', 'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `${d} ${months[m] || m} ${y + 543}`;
}

const QR_LABEL_CATEGORIES = [
  { id: '01', label: 'ยาแผนปัจจุบัน', shortCode: '01' },
  { id: '10', label: 'ยาสมุนไพร', shortCode: '10' },
  { id: '03_11', label: 'เวชภัณฑ์มิใช่ยา/วัสดุ', shortCode: '03,11' },
  { id: '05', label: 'วัคซีน', shortCode: '05' },
  { id: '04', label: 'คุมกำเนิด', shortCode: '04' },
  { id: 'other', label: 'อื่นๆ (หัตถการ/บริการ)', shortCode: 'อื่นๆ' }
];

export default function SubstockQrView({ initialDrugCode, onOpenStockCard, user }) {
  const [activeSubTab, setActiveSubTab] = useState('scan'); // 'scan' | 'labels' | 'history'
  const [scanInput, setScanInput] = useState('');
  const [allDrugs, setAllDrugs] = useState([]);
  const [showDropdown, setShowDropdown] = useState(false);

  // Scanned drug state
  const [drugInfo, setDrugInfo] = useState(null);
  const [loadingDrug, setLoadingDrug] = useState(false);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);
  const [closingBottle, setClosingBottle] = useState(false);

  // Withdrawal form state (จำวันที่เบิกไว้ใน sessionStorage เพื่อรองรับการสแกน QR คีย์ย้อนหลังหลายตัวต่อเนื่อง)
  const [selectedLot, setSelectedLot] = useState('');
  const [selectedExp, setSelectedExp] = useState('');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const getLocalTodayIso = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const getIsoWeekday = (isoStr) => {
    if (!isoStr || !/^\d{4}-\d{2}-\d{2}$/.test(String(isoStr).trim())) return null;
    const [y, m, d] = String(isoStr).trim().split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return isNaN(dt.getTime()) ? null : dt.getDay();
  };
  const formatLocalIso = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  const THAI_WEEKDAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
  const getLatestAllowedDate = (allowedDays, fromIso = getLocalTodayIso()) => {
    const valid = Array.isArray(allowedDays) && allowedDays.length > 0 ? allowedDays : [1];
    const [y, m, d] = fromIso.split('-').map(Number);
    const base = new Date(y, m - 1, d);
    for (let i = 0; i < 8; i++) {
      const cand = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i);
      if (valid.includes(cand.getDay())) return formatLocalIso(cand);
    }
    return fromIso;
  };
  const shiftToAllowedDate = (isoStr, allowedDays, step) => {
    const base = isoStr && /^\d{4}-\d{2}-\d{2}$/.test(isoStr)
      ? (() => { const [y, m, d] = isoStr.split('-').map(Number); return new Date(y, m - 1, d); })()
      : new Date();
    const valid = Array.isArray(allowedDays) && allowedDays.length > 0 ? allowedDays : null;
    if (!valid) {
      base.setDate(base.getDate() + step);
      return formatLocalIso(base);
    }
    for (let i = 1; i <= 14; i++) {
      const cand = new Date(base.getFullYear(), base.getMonth(), base.getDate() + (step > 0 ? i : -i));
      if (valid.includes(cand.getDay())) return formatLocalIso(cand);
    }
    return formatLocalIso(base);
  };

  const [withdrawalPolicy, setWithdrawalPolicy] = useState({
    lockDaysEnabled: true,
    allowedDays: [1],
    allowedDayNames: ['จันทร์'],
    latestAllowedDate: getLatestAllowedDate([1])
  });

  const [withdrawDate, setWithdrawDate] = useState(() => {
    try {
      const saved = sessionStorage.getItem('jhcis_substock_withdraw_date');
      if (saved && /^\d{4}-\d{2}-\d{2}$/.test(saved)) return saved;
    } catch (e) {}
    return getLocalTodayIso();
  });
  const updateWithdrawDate = (newDate) => {
    setWithdrawDate(newDate);
    try {
      if (newDate) sessionStorage.setItem('jhcis_substock_withdraw_date', newDate);
    } catch (e) {}
  };
  const shiftWithdrawDate = (deltaDays) => {
    const nextIso = withdrawalPolicy.lockDaysEnabled
      ? shiftToAllowedDate(withdrawDate, withdrawalPolicy.allowedDays, deltaDays)
      : shiftToAllowedDate(withdrawDate, null, deltaDays);
    updateWithdrawDate(nextIso);
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await api.getSubstockPolicy();
        if (active && res?.success && res.data) {
          setWithdrawalPolicy(res.data);
          if (res.data.lockDaysEnabled && Array.isArray(res.data.allowedDays) && res.data.allowedDays.length > 0) {
            const dow = getIsoWeekday(withdrawDate);
            if (dow !== null && !res.data.allowedDays.includes(dow) && res.data.latestAllowedDate) {
              updateWithdrawDate(res.data.latestAllowedDate);
            }
          }
        }
      } catch (e) {}
    })();
    return () => { active = false; };
  }, []);

  const todayIso = getLocalTodayIso();
  const isBackdatedMode = Boolean(withdrawDate && withdrawDate < todayIso);
  const withdrawDow = getIsoWeekday(withdrawDate);
  const isDisallowedDay = Boolean(
    withdrawalPolicy.lockDaysEnabled &&
    Array.isArray(withdrawalPolicy.allowedDays) &&
    withdrawalPolicy.allowedDays.length > 0 &&
    withdrawDow !== null &&
    !withdrawalPolicy.allowedDays.includes(withdrawDow)
  );
  const [withdrawNote, setWithdrawNote] = useState('เบิกยาจากคลังในไปวางจุดจ่ายยาหน้าเคาน์เตอร์');
  const [excludeSameDayDispense, setExcludeSameDayDispense] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Camera Scanner State (Universal jsQR + BarcodeDetector + Photo Capture Fallback)
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState(null);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const fileInputRef = useRef(null);
  const scanTimerRef = useRef(null);
  const inputRef = useRef(null);

  // Mobile Bridge State (LAN Wi-Fi วงแลนเดียวกัน)
  const [showMobileModal, setShowMobileModal] = useState(false);
  const [mobileBridge, setMobileBridge] = useState(null);
  const [loadingBridge, setLoadingBridge] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // QR Labels state
  const [qrList, setQrList] = useState([]);
  const [loadingQr, setLoadingQr] = useState(false);
  const [qrSearch, setQrSearch] = useState('');
  const [onlyWithStock, setOnlyWithStock] = useState(false);
  const [qrFormat, setQrFormat] = useState('lan_url'); // 'lan_url' | 'standard'
  const [selectedQrCategories, setSelectedQrCategories] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('jhcis_qr_categories_v1') || 'null');
      if (Array.isArray(saved)) return saved;
    } catch (e) {}
    return ['01'];
  });
  const [qrCategoryCounts, setQrCategoryCounts] = useState({
    '01': 0,
    '10': 0,
    '03_11': 0,
    '05': 0,
    '04': 0,
    other: 0,
    activeTotal: 0
  });
  const [enlargedQr, setEnlargedQr] = useState(null);
  const [labelPreset, setLabelPreset] = useState(() => {
    try { return localStorage.getItem('jhcis_qr_label_preset') || 'thermal_50x25'; } catch (e) { return 'thermal_50x25'; }
  });
  const [printCopies, setPrintCopies] = useState(1);
  const [selectedQrCodes, setSelectedQrCodes] = useState(() => new Set());
  const [showPrintPreview, setShowPrintPreview] = useState(false);

  // Transfer History state
  const [transfers, setTransfers] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historySearch, setHistorySearch] = useState('');

  useEffect(() => {
    loadDrugList();
    loadTransferHistory();
    loadMobileBridge();
    return () => stopCamera();
  }, []);

  useEffect(() => {
    if (initialDrugCode) {
      setActiveSubTab('scan');
      handleLookupDrug(initialDrugCode);
    }
  }, [initialDrugCode]);

  useEffect(() => {
    if (activeSubTab === 'labels') {
      loadQrCodes(qrSearch, qrFormat, selectedQrCategories);
    } else if (activeSubTab === 'history') {
      loadTransferHistory();
    }
  }, [activeSubTab, qrFormat, selectedQrCategories]);

  const loadMobileBridge = async (drugcode = null) => {
    try {
      setLoadingBridge(true);
      const res = await api.getMobileBridge(drugcode ? { drugcode } : {});
      if (res.success && res.data) {
        setMobileBridge(res.data);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingBridge(false);
    }
  };

  const handleCopyUrl = (url) => {
    if (!url) return;
    navigator.clipboard?.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const loadDrugList = async () => {
    try {
      const res = await api.getAllDrugs();
      if (res.success && Array.isArray(res.data)) {
        setAllDrugs(res.data);
      }
    } catch (e) {}
  };

  const loadQrCodes = async (searchVal = qrSearch, formatVal = qrFormat, categoriesVal = selectedQrCategories) => {
    try {
      setLoadingQr(true);
      const cats = Array.isArray(categoriesVal) ? categoriesVal : selectedQrCategories;
      const res = await api.getSubstockQrCodes({
        search: searchVal,
        limit: 500,
        qrFormat: formatVal,
        drugFlagFilter: '1',
        drugTypeFilter: cats.length > 0 ? cats.join(',') : 'none'
      });
      if (res.success) {
        setQrList(res.data || []);
        if (res.categoryCounts) setQrCategoryCounts(res.categoryCounts);
        if (res.bridge) setMobileBridge(prev => ({ ...(prev || {}), ...res.bridge }));
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingQr(false);
    }
  };

  const loadTransferHistory = async () => {
    try {
      setLoadingHistory(true);
      const res = await api.getSubstockTransfers({ limit: 200 });
      if (res.success) {
        setTransfers(res.data || []);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingHistory(false);
    }
  };

  const handleLookupDrug = async (codeToLookup) => {
    const clean = String(codeToLookup || scanInput || '').trim();
    if (!clean) return;
    try {
      setLoadingDrug(true);
      setError(null);
      setSuccessMsg(null);
      setShowDropdown(false);
      const res = await api.getSubstockDrug(clean);
      if (res.success && res.data) {
        setDrugInfo(res.data);
        if (res.data.withdrawalPolicy) {
          setWithdrawalPolicy(res.data.withdrawalPolicy);
        }
        setScanInput('');
        setExcludeSameDayDispense(false);
        // เลือก Lot ที่มียอดคงเหลือ > 0 และหมดอายุเร็วที่สุด (FEFO) อัตโนมัติ
        const lots = res.data.mainStoreLots || [];
        const firstAvailable = lots.find(l => Number(l.remaining) > 0) || lots[0];
        if (firstAvailable) {
          setSelectedLot(firstAvailable.lotno || 'N/A');
          setSelectedExp(firstAvailable.dateexpire && firstAvailable.dateexpire !== 'ไม่ระบุ' ? firstAvailable.dateexpire : '');
        } else {
          setSelectedLot('N/A');
          setSelectedExp('');
        }
        setWithdrawAmount('');
      } else {
        setError(res.message || `ไม่พบรหัสยา "${clean}"`);
      }
    } catch (err) {
      setError(err.message || 'เกิดข้อผิดพลาดในการค้นหายา');
    } finally {
      setLoadingDrug(false);
    }
  };

  // Universal Camera QR Scanner (jsQR + BarcodeDetector)
  const startCamera = async () => {
    setCameraError(null);

    // บน Safari iOS เมื่อต่อผ่าน HTTP วงแลน navigator.mediaDevices จะถูกบล็อกตามนโยบายความปลอดภัย
    // สลับไปเปิดกล้องถ่ายรูป Native ของมือถือให้อัตโนมัติทันที
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (fileInputRef.current) {
        fileInputRef.current.click();
      } else {
        setCameraError(
          'เบราว์เซอร์บล็อกการเปิดกล้องสด — กรุณากดปุ่ม "📸 ถ่ายรูปสแกนป้าย QR" หรือใช้แอพกล้องของมือถือสแกนแทนครับ'
        );
      }
      return;
    }

    setCameraActive(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const nativeDetector = 'BarcodeDetector' in window
        ? new window.BarcodeDetector({ formats: ['qr_code', 'code_128', 'ean_13'] })
        : null;

      scanTimerRef.current = setInterval(async () => {
        const video = videoRef.current;
        if (!video || video.readyState !== video.HAVE_ENOUGH_DATA) return;

        // 1. ใช้ jsQR ถอดรหัสจากเฟรมวิดีโอ (รองรับ iPhone Safari / Android Chrome / PC 100%)
        try {
          const canvas = canvasRef.current || document.createElement('canvas');
          const vw = video.videoWidth || 640;
          const vh = video.videoHeight || 480;
          if (vw > 0 && vh > 0) {
            canvas.width = vw;
            canvas.height = vh;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(video, 0, 0, vw, vh);
            const imageData = ctx.getImageData(0, 0, vw, vh);
            const qrResult = jsQR(imageData.data, imageData.width, imageData.height, {
              inversionAttempts: 'dontInvert'
            });
            if (qrResult && qrResult.data) {
              const rawVal = qrResult.data.trim();
              if (rawVal) {
                stopCamera();
                handleLookupDrug(rawVal);
                return;
              }
            }
          }
        } catch (e) {}

        // 2. Fallback ด้วย BarcodeDetector สำหรับบาร์โค้ด 1D/2D
        if (nativeDetector) {
          try {
            const barcodes = await nativeDetector.detect(video);
            if (barcodes.length > 0 && barcodes[0].rawValue) {
              const rawVal = barcodes[0].rawValue;
              stopCamera();
              handleLookupDrug(rawVal);
            }
          } catch (e) {}
        }
      }, 250);
    } catch (err) {
      stopCamera();
      // หากถูกบล็อก ให้เด้งกล้องถ่ายรูปของมือถือแทนทันที
      if (fileInputRef.current) {
        fileInputRef.current.click();
      } else {
        setCameraError(
          'ไม่สามารถเปิดกล้องสดได้ — กรุณากดปุ่ม "📸 ถ่ายรูปสแกนป้าย QR" แทนครับ'
        );
      }
    }
  };

  const stopCamera = () => {
    if (scanTimerRef.current) {
      clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (videoRef.current && videoRef.current.srcObject) {
      const tracks = videoRef.current.srcObject.getTracks();
      tracks.forEach(t => t.stop());
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  // สแกน QR Code จากภาพถ่ายกล้องมือถือ (C++ ZXing-cpp WASM Offline บน LAN + HEIC/EXIF + jsQR fallback)
  const handlePhotoCaptureScan = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const result = await decodeQrFromImageFile(file);
      if (result?.text) {
        stopCamera();
        handleLookupDrug(result.text.trim());
      } else {
        setError(result?.error || 'ไม่พบ QR Code ในภาพที่ถ่าย กรุณาถ่ายให้เห็นกรอบ QR Code ชัดเจนอีกครั้ง');
      }
    } catch (err) {
      setError('เกิดข้อผิดพลาดในการถอดรหัสภาพ QR Code');
    }
  };

  const normalizeExp = (exp) => (exp && exp !== 'ไม่ระบุ' ? String(exp).trim() : '');
  const currentSelectedLotObj = useMemo(() => {
    if (!drugInfo?.mainStoreLots) return null;
    return drugInfo.mainStoreLots.find(
      l => l.lotno === selectedLot && normalizeExp(l.dateexpire) === normalizeExp(selectedExp)
    ) || drugInfo.mainStoreLots.find(l => l.lotno === selectedLot) || null;
  }, [drugInfo, selectedLot, selectedExp]);

  const mainStoreBal = Math.max(0, Number(drugInfo?.hybridSummary?.mainStoreBalance ?? 0));
  const selectedLotRemain = currentSelectedLotObj ? Math.max(0, Number(currentSelectedLotObj.remaining ?? 0)) : mainStoreBal;
  const maxAllowed = Math.min(mainStoreBal, selectedLotRemain);
  const isOutOfStock = Boolean(drugInfo?.drug) && maxAllowed <= 0;
  const numericWithdraw = Number(withdrawAmount) || 0;
  const isExceeding = numericWithdraw > maxAllowed && numericWithdraw > 0;
  const hasAnyStockLot = Boolean((drugInfo?.mainStoreLots || []).some(l => Number(l.remaining) > 0));
  const minWithdrawDate = drugInfo?.activityFrom || drugInfo?.dateRange?.activityFrom || drugInfo?.countDate || '';
  const isBeforeCountDate = Boolean(minWithdrawDate && withdrawDate && withdrawDate < minWithdrawDate);

  const handleWithdrawSubmit = async (e) => {
    e.preventDefault();
    if (!drugInfo || !drugInfo.drug) return;
    const qty = Number(withdrawAmount);
    if (!qty || qty <= 0) {
      setError('กรุณาระบุจำนวนยาที่ต้องการเบิกออกวางเคาน์เตอร์ (มากกว่า 0)');
      return;
    }

    const factor = Number(drugInfo.drug?.conversionFactor || drugInfo.hybridSummary?.conversionFactor) || 1;
    const isRepackaged = factor > 1;
    const mainUnit = drugInfo.drug?.mainStoreUnit || drugInfo.hybridSummary?.mainStoreUnit || (isRepackaged ? 'กระปุก' : drugInfo.drug?.drugunit || 'หน่วย');
    const counterUnit = drugInfo.drug?.counterUnit || drugInfo.hybridSummary?.counterUnit || drugInfo.drug?.drugunit || 'หน่วย';

    if (isDisallowedDay) {
      setError(`คลังยาในเปิดให้ลงเบิกเฉพาะวัน${(withdrawalPolicy.allowedDayNames || ['จันทร์']).join(', ')}เท่านั้น (วันที่ ${formatThaiDateBe(withdrawDate)} เป็นวัน${THAI_WEEKDAYS[withdrawDow]})`);
      return;
    }
    if (isBeforeCountDate) {
      setError(`ไม่สามารถเบิกย้อนหลังวันที่ ${formatThaiDateBe(withdrawDate)} ได้ — รายการนี้บันทึกตรวจนับสต็อกยกมา ณ วันที่ ${formatThaiDateBe(minWithdrawDate)} (ต้องใช้วันที่ตั้งแต่วันที่ตรวจนับเป็นต้นไป หรือไปแก้วันที่ตรวจนับในเมนู "ตรวจนับสต็อกยกมา" เป็น 01/10/2026)`);
      return;
    }
    if (isOutOfStock) {
      setError(`Lot "${selectedLot || '-'}" หรือคลังยาในหมดแล้ว (คงเหลือ 0 ${mainUnit}) — ไม่สามารถเบิกได้`);
      return;
    }
    if (qty > maxAllowed) {
      setError(`จำนวนที่เบิก (${qty.toLocaleString()} ${mainUnit}) เกินยอดคงเหลือในคลังยาใน/Lot (เบิกได้สูงสุด ${maxAllowed.toLocaleString()} ${mainUnit})`);
      return;
    }

    try {
      setSubmitting(true);
      setError(null);
      const res = await api.saveSubstockTransfer({
        drugcode: drugInfo.drug.drugcode,
        drugname: drugInfo.drug.drugname,
        hosdrugcode: drugInfo.drug.hosdrugcode || '',
        hospitalDrugName: drugInfo.drug.hospitalDrugName || '',
        lotno: selectedLot || 'N/A',
        dateexpire: selectedExp || null,
        amount: qty,
        conversionFactor: factor,
        counterYield: qty * factor,
        mainStoreUnit: mainUnit,
        counterUnit,
        date: withdrawDate,
        note: withdrawNote,
        excludeSameDayDispense
      });

      if (res.success) {
        setSuccessMsg(`${res.message} (วันที่เบิก: ${formatThaiDateBe(withdrawDate)})`);
        setDrugInfo(res.data);
        setWithdrawAmount('');
        setExcludeSameDayDispense(false);
        // อัปเดต Lot อัตโนมัติหาก Lot เดิมหมด
        const normExp = (x) => (x && x !== 'ไม่ระบุ' ? String(x).trim() : '');
        const lots = res.data?.mainStoreLots || [];
        const stillHasSelected = lots.find(
          l => l.lotno === selectedLot && normExp(l.dateexpire) === normExp(selectedExp) && Number(l.remaining) > 0
        );
        if (!stillHasSelected) {
          const nextLot = lots.find(l => Number(l.remaining) > 0) || lots[0];
          if (nextLot) {
            setSelectedLot(nextLot.lotno || 'N/A');
            setSelectedExp(normExp(nextLot.dateexpire));
          }
        }
        loadTransferHistory();
      } else {
        setError(res.message || 'บันทึกการเบิกไม่สำเร็จ');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteTransfer = async (transfer) => {
    if (!confirm(`ต้องการยกเลิกรายการเบิก "${transfer.drugname}" จำนวน ${transfer.amount.toLocaleString()} (Lot: ${transfer.lotno}) เพื่อคืนยอดกลับเข้าคลังยาในหรือไม่?`)) {
      return;
    }
    try {
      const res = await api.deleteSubstockTransfer(transfer.id);
      if (res.success) {
        loadTransferHistory();
        if (drugInfo?.drug?.drugcode === transfer.drugcode) {
          handleLookupDrug(transfer.drugcode);
        }
      }
    } catch (err) {
      alert(err.message);
    }
  };

  const handleCloseOpenedBottle = async (transferId) => {
    if (!transferId) return;
    if (!confirm('ยืนยันว่าปิดหรือทิ้งขวดที่เปิดใช้อยู่นี้แล้ว? (ระบบจะหยุดนับวันหมดอายุหลังเปิดขวดของขวดนี้ โดยไม่คืนยอดกลับเข้าคลังยาใน)')) {
      return;
    }
    setClosingBottle(true);
    try {
      const res = await api.closeSubstockBottle(transferId, { reason: 'discarded' });
      if (res.success) {
        setSuccessMsg('บันทึกปิด/ทิ้งขวดที่เปิดใช้อยู่เรียบร้อยแล้ว');
        loadTransferHistory();
        if (drugInfo?.drug?.drugcode) {
          handleLookupDrug(drugInfo.drug.drugcode);
        }
      }
    } catch (err) {
      alert(err.message);
    } finally {
      setClosingBottle(false);
    }
  };

  const filteredSearchDrugs = useMemo(() => {
    const q = scanInput.trim().toLowerCase();
    if (!q) return allDrugs.slice(0, 25);
    return allDrugs.filter(d =>
      d.drugcode.toLowerCase().includes(q) ||
      (d.drugname && d.drugname.toLowerCase().includes(q)) ||
      (d.drugnamethai && d.drugnamethai.toLowerCase().includes(q))
    ).slice(0, 30);
  }, [allDrugs, scanInput]);

  const filteredQrList = useMemo(() => {
    return qrList.filter(item => {
      if (onlyWithStock && Number(item.mainStoreBalance) <= 0) return false;
      if (!qrSearch.trim()) return true;
      const q = qrSearch.trim().toLowerCase();
      return (
        item.drugcode.toLowerCase().includes(q) ||
        (item.drugname && item.drugname.toLowerCase().includes(q)) ||
        (item.drugnamethai && item.drugnamethai.toLowerCase().includes(q)) ||
        (item.hosdrugcode && item.hosdrugcode.toLowerCase().includes(q)) ||
        (item.hospitalDrugName && item.hospitalDrugName.toLowerCase().includes(q))
      );
    });
  }, [qrList, qrSearch, onlyWithStock]);

  const selectedQrList = useMemo(() => {
    if (selectedQrCodes.size === 0) return [];
    return filteredQrList.filter(item => selectedQrCodes.has(item.drugcode));
  }, [filteredQrList, selectedQrCodes]);

  const handleChangeLabelPreset = (nextPreset) => {
    setLabelPreset(nextPreset);
    try { localStorage.setItem('jhcis_qr_label_preset', nextPreset); } catch (e) {}
  };

  const toggleSelectQr = (drugcode) => {
    setSelectedQrCodes(prev => {
      const next = new Set(prev);
      if (next.has(drugcode)) next.delete(drugcode);
      else next.add(drugcode);
      return next;
    });
  };

  const selectAllFilteredQr = () => {
    setSelectedQrCodes(new Set(filteredQrList.map(i => i.drugcode)));
  };

  const clearSelectedQr = () => {
    setSelectedQrCodes(new Set());
  };

  const toggleQrCategory = (catId) => {
    setSelectedQrCategories(prev => {
      const exists = prev.includes(catId);
      const next = exists ? prev.filter(id => id !== catId) : [...prev, catId];
      try { localStorage.setItem('jhcis_qr_categories_v1', JSON.stringify(next)); } catch (e) {}
      return next;
    });
  };

  const applyQrCategoryPreset = (ids) => {
    const next = Array.isArray(ids) ? [...ids] : ['01'];
    setSelectedQrCategories(next);
    try { localStorage.setItem('jhcis_qr_categories_v1', JSON.stringify(next)); } catch (e) {}
  };

  const handlePrintLabels = (overrideItems = null) => {
    const targets = Array.isArray(overrideItems)
      ? overrideItems
      : (selectedQrList.length > 0 ? selectedQrList : filteredQrList);
    if (targets.length === 0) return;

    const copies = Math.max(1, Math.min(20, Number(printCopies) || 1));
    const totalStickers = targets.length * copies;
    const presetMeta = LABEL_PRESETS.find(p => p.id === labelPreset) || LABEL_PRESETS[0];

    if (!Array.isArray(overrideItems) && presetMeta.isThermal && totalStickers > 30) {
      const ok = window.confirm(
        `คุณกำลังจะพิมพ์สติกเกอร์ความร้อน ${presetMeta.shortLabel} ทั้งหมด ${totalStickers} ดวง (${targets.length} รายการ × ${copies} ดวง)\n\nแนะนำให้ติ๊กเลือกเฉพาะยาที่ต้องการพิมพ์ หรือกดตกลงเพื่อพิมพ์ทั้งหมดเลยครับ`
      );
      if (!ok) return;
    }

    printDrugStickers(targets, { presetId: labelPreset, copies });
  };

  const filteredTransfers = useMemo(() => {
    if (!historySearch.trim()) return transfers;
    const q = historySearch.trim().toLowerCase();
    return transfers.filter(t =>
      (t.drugcode && t.drugcode.toLowerCase().includes(q)) ||
      (t.drugname && t.drugname.toLowerCase().includes(q)) ||
      (t.lotno && t.lotno.toLowerCase().includes(q)) ||
      (t.transferNo && t.transferNo.toLowerCase().includes(q))
    );
  }, [transfers, historySearch]);

  return (
    <div className="w-full px-3 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-5">
      {/* Hidden Canvas & Photo Capture Input for Universal Mobile Scanning */}
      <canvas ref={canvasRef} className="hidden" />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handlePhotoCaptureScan}
        className="sr-only"
      />

      {/* Header & Mode Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 no-print">
        <div>
          <div className="inline-flex items-center space-x-2 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold mb-1.5">
            <QrCode className="w-3.5 h-3.5 text-emerald-600" />
            <span>ระบบคลังยา 2 ระดับ (Hybrid: คลังยาใน + จุดจ่ายยาหน้าเคาน์เตอร์)</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
            สแกน QR Code เบิกยาออกจากคลังยาใน (Sub-Stock Requisition)
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            รองรับการสแกนด้วยมือถือผ่าน Wi-Fi วงแลน รพ.สต. หรือเครื่องยิงบาร์โค้ด 2D &rarr; เลือก Lot และจำนวนที่เบิกออกวางเคาน์เตอร์ &rarr; ตัดยอดคลังในทันที
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          {/* ปุ่มเชื่อมต่อมือถือ (Wi-Fi วงแลน รพ.สต.) */}
          <button
            type="button"
            onClick={() => {
              setShowMobileModal(true);
              loadMobileBridge(drugInfo?.drug?.drugcode || null);
            }}
            className="flex items-center space-x-2 px-3.5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-extrabold shadow-sm cursor-pointer transition-all"
          >
            <Smartphone className="w-4 h-4" />
            <span>📱 เชื่อมต่อมือถือ (Wi-Fi วงแลน รพ.สต.)</span>
          </button>

          {/* Sub-Tabs */}
          <div className="flex items-center bg-white p-1 rounded-xl border border-slate-200 shadow-2xs shrink-0">
            <button
              type="button"
              onClick={() => setActiveSubTab('scan')}
              className={`flex items-center space-x-1.5 px-3 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeSubTab === 'scan'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <ScanLine className="w-4 h-4" />
              <span>1. สแกน QR เบิกยา</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab('labels')}
              className={`flex items-center space-x-1.5 px-3 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeSubTab === 'labels'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Printer className="w-4 h-4" />
              <span>2. พิมพ์ป้าย QR ติดชั้นยา</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab('history')}
              className={`flex items-center space-x-1.5 px-3 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeSubTab === 'history'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <History className="w-4 h-4" />
              <span>3. ประวัติเบิก ({transfers.length})</span>
            </button>
          </div>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: สแกน QR Code และตัดเบิกยาจากคลังยาในไปเคาน์เตอร์                 */}
      {/* ===================================================================== */}
      {activeSubTab === 'scan' && (
        <div className="space-y-4">

          {/* Sticky / Prominent Withdrawal Date Bar for Backdated Entry */}
          <div className={`rounded-2xl border p-3.5 sm:px-5 shadow-2xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 transition-colors ${
            isBackdatedMode
              ? 'bg-amber-50/90 border-amber-300'
              : 'bg-white border-slate-200'
          }`}>
            <div className="flex flex-wrap items-center gap-2.5">
              <div className={`p-2 rounded-xl border ${
                isBackdatedMode ? 'bg-amber-100 border-amber-300 text-amber-800' : 'bg-emerald-50 border-emerald-200 text-emerald-700'
              }`}>
                <Calendar className="w-4 h-4" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs sm:text-sm font-extrabold text-slate-900">
                    วันที่เบิกยาออกจากคลังใน:
                  </span>
                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                    isDisallowedDay
                      ? 'bg-rose-200 text-rose-950'
                      : isBackdatedMode
                        ? 'bg-amber-200 text-amber-950'
                        : 'bg-emerald-100 text-emerald-900'
                  }`}>
                    {formatThaiDateBe(withdrawDate)}{withdrawDow !== null ? ` (วัน${THAI_WEEKDAYS[withdrawDow]})` : ''}{isBackdatedMode ? ' • คีย์ย้อนหลัง' : ' • วันนี้'}
                  </span>
                  {withdrawalPolicy.lockDaysEnabled && (
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-900 border border-indigo-200">
                      🔒 ล็อกวันเปิดคลังใน: เฉพาะวัน{(withdrawalPolicy.allowedDayNames || ['จันทร์']).join(', ')}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  {isDisallowedDay
                    ? `⚠️ วันที่เลือกไม่ใช่วันเปิดคลังใน (ต้องเป็นวัน${(withdrawalPolicy.allowedDayNames || ['จันทร์']).join('/')}) กรุณากดปุ่ม "${(withdrawalPolicy.allowedDayNames || ['จันทร์'])[0]}ล่าสุด" ทางขวา`
                    : (isBackdatedMode
                        ? 'ระบบจะล็อกวันที่ย้อนหลังนี้ไว้ให้ทุกครั้งที่สแกน QR ต่อเนื่อง ไม่ต้องเลือกวันที่ใหม่ทุกตัว'
                        : 'หากต้องการไล่คีย์ใบเบิกย้อนหลัง ให้เลือกวันที่ด้านขวาแล้วสแกน QR ต่อเนื่องได้เลย')}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => shiftWithdrawDate(-1)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
                title={withdrawalPolicy.lockDaysEnabled ? 'ถอยไปวันเปิดคลังก่อนหน้า' : 'ถอยหลัง 1 วัน'}
              >
                &larr; {withdrawalPolicy.lockDaysEnabled ? `${(withdrawalPolicy.allowedDayNames || ['จันทร์'])[0]}ก่อน` : '-1 วัน'}
              </button>
              <input
                type="date"
                value={withdrawDate}
                onChange={(e) => updateWithdrawDate(e.target.value)}
                className={`px-3 py-1.5 rounded-lg border-2 bg-white text-xs sm:text-sm font-mono font-bold text-slate-900 focus:outline-none ${
                  isDisallowedDay ? 'border-rose-500 text-rose-900 bg-rose-50' : 'border-emerald-500'
                }`}
              />
              <button
                type="button"
                onClick={() => shiftWithdrawDate(1)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
                title={withdrawalPolicy.lockDaysEnabled ? 'เดินหน้าไปวันเปิดคลังถัดไป' : 'เดินหน้า 1 วัน'}
              >
                {withdrawalPolicy.lockDaysEnabled ? `${(withdrawalPolicy.allowedDayNames || ['จันทร์'])[0]}ถัดไป` : '+1 วัน'} &rarr;
              </button>
              <button
                type="button"
                onClick={() => updateWithdrawDate(withdrawalPolicy.lockDaysEnabled ? (withdrawalPolicy.latestAllowedDate || getLatestAllowedDate(withdrawalPolicy.allowedDays)) : todayIso)}
                className="px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-xs font-bold text-emerald-800 cursor-pointer"
              >
                {withdrawalPolicy.lockDaysEnabled ? `${(withdrawalPolicy.allowedDayNames || ['จันทร์'])[0]}ล่าสุด` : 'วันนี้'}
              </button>
            </div>
          </div>

          {/* Scan & Search Bar */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs">
            <div className="flex flex-col md:flex-row gap-2.5 items-stretch md:items-center">
              <div className="relative flex-1">
                <QrCode className="w-5 h-5 text-emerald-600 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={inputRef}
                  type="text"
                  value={scanInput}
                  onFocus={() => setShowDropdown(true)}
                  onChange={(e) => {
                    setScanInput(e.target.value);
                    setShowDropdown(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleLookupDrug(scanInput);
                    }
                  }}
                  placeholder="ยิงสแกน QR Code ที่นี่ หรือพิมพ์รหัสยา JHCIS / ชื่อยา (เช่น Paracetamol)..."
                  className="w-full pl-11 pr-24 py-3 border-2 border-emerald-500/70 focus:border-emerald-600 rounded-xl text-sm font-semibold text-slate-900 bg-emerald-50/20 focus:bg-white focus:outline-none transition-all"
                />
                {scanInput && (
                  <button
                    type="button"
                    onClick={() => setScanInput('')}
                    className="absolute right-20 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleLookupDrug(scanInput)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold cursor-pointer transition-colors"
                >
                  ค้นหา
                </button>

                {/* Quick Drug Dropdown */}
                {showDropdown && filteredSearchDrugs.length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl max-h-72 overflow-y-auto z-30 divide-y divide-slate-100">
                    <div className="px-3 py-1.5 bg-slate-50 flex justify-between items-center text-[11px] font-bold text-slate-500">
                      <span>คลิกเลือกยาเพื่อดูสต็อกคลังในและตัดเบิก</span>
                      <button type="button" onClick={() => setShowDropdown(false)} className="text-slate-400 hover:text-slate-700">ปิด</button>
                    </div>
                    {filteredSearchDrugs.map(d => (
                      <button
                        key={d.drugcode}
                        type="button"
                        onClick={() => handleLookupDrug(d.drugcode)}
                        className="w-full text-left px-3.5 py-2.5 hover:bg-emerald-50 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                              [{d.drugcode}]
                            </span>
                            <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">{d.drugname}</span>
                          </div>
                          {d.drugnamethai && (
                            <div className="text-[11px] text-slate-500 truncate mt-0.5">{d.drugnamethai}</div>
                          )}
                        </div>
                        <span className="text-xs text-slate-500 font-medium shrink-0">{d.drugunit}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {/* Live Camera Toggle Button */}
                {!cameraActive ? (
                  <button
                    type="button"
                    onClick={startCamera}
                    className="flex-1 sm:flex-initial flex items-center justify-center space-x-2 px-4 py-3 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs sm:text-sm font-bold shadow-xs cursor-pointer transition-colors"
                  >
                    <Camera className="w-4 h-4 text-emerald-400" />
                    <span>เปิดกล้องสดสแกน QR</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="flex-1 sm:flex-initial flex items-center justify-center space-x-2 px-4 py-3 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs sm:text-sm font-bold shadow-xs cursor-pointer transition-colors"
                  >
                    <X className="w-4 h-4" />
                    <span>ปิดกล้อง</span>
                  </button>
                )}

                {/* Photo Capture Scan Button (Works even on non-HTTPS HTTP LAN!) */}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-1 sm:flex-initial flex items-center justify-center space-x-1.5 px-3.5 py-3 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition-colors"
                  title="ถ่ายภาพป้าย QR Code ด้วยกล้องมือถือ (ใช้ได้แม้เปิดผ่าน HTTP วงแลน)"
                >
                  <ImageIcon className="w-4 h-4 text-emerald-700" />
                  <span>ถ่ายรูปสแกน QR</span>
                </button>
              </div>
            </div>

            {/* Camera Video Preview */}
            {cameraActive && (
              <div className="mt-4 p-3 bg-slate-900 rounded-xl text-center space-y-2.5">
                <div className="text-xs font-semibold text-emerald-400 flex items-center justify-center gap-1.5">
                  <ScanLine className="w-4 h-4 animate-pulse" />
                  <span>ส่องกล้องไปยังป้าย QR Code ของยาที่ชั้นวางคลังยาใน...</span>
                </div>
                <video
                  ref={videoRef}
                  className="w-full max-w-md mx-auto rounded-lg border-2 border-emerald-500/60 bg-black aspect-video object-cover"
                  playsInline
                  muted
                />
                {cameraError && (
                  <div className="text-xs text-amber-200 bg-amber-950/80 border border-amber-700 rounded-lg p-3 max-w-lg mx-auto space-y-2">
                    <div>{cameraError}</div>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-bold text-xs cursor-pointer"
                    >
                      📸 กดที่นี่เพื่อถ่ายรูปสแกนป้าย QR ทันที
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Alerts */}
          {error && (
            <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs sm:text-sm font-semibold flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
                <span>{error}</span>
              </div>
              <button onClick={() => setError(null)} className="text-rose-500 hover:text-rose-700"><X className="w-4 h-4" /></button>
            </div>
          )}

          {successMsg && (
            <div className="p-4 bg-emerald-50 border border-emerald-300 rounded-xl text-emerald-900 text-xs sm:text-sm font-bold flex items-center justify-between shadow-2xs">
              <div className="flex items-center space-x-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <span>{successMsg}</span>
              </div>
              <button onClick={() => setSuccessMsg(null)} className="text-emerald-600 hover:text-emerald-800"><X className="w-4 h-4" /></button>
            </div>
          )}

          {/* Scanned Drug Details & Lot Requisition Panel */}
          {loadingDrug ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-3">
              <div className="w-8 h-8 border-3 border-emerald-600 border-t-transparent rounded-full animate-spin mx-auto" />
              <div className="text-sm font-semibold text-slate-600">กำลังดึงข้อมูลสต็อกคลังยาในและรายการ Lot...</div>
            </div>
          ) : drugInfo && drugInfo.drug ? (() => {
            const factor = Number(drugInfo.drug?.conversionFactor || drugInfo.hybridSummary?.conversionFactor) || 1;
            const isRepackaged = factor > 1;
            const isFloorStock = Boolean(drugInfo.isFloorStock || drugInfo.drug?.isFloorStock || drugInfo.hybridSummary?.isFloorStock);
            const floorStock = drugInfo.floorStock || drugInfo.drug?.floorStock || drugInfo.hybridSummary?.floorStock || null;
            const openedBottle = drugInfo.openedBottle || drugInfo.drug?.openedBottle || drugInfo.hybridSummary?.openedBottle || null;
            const isNebulizer = floorStock?.usageType === 'nebulizer';
            const mainUnit = drugInfo.drug?.mainStoreUnit || drugInfo.hybridSummary?.mainStoreUnit || (isRepackaged ? 'กระปุก' : (isFloorStock ? (floorStock?.mainStoreUnit || 'ขวด') : drugInfo.drug?.drugunit || 'หน่วย'));
            const counterUnit = drugInfo.drug?.counterUnit || drugInfo.hybridSummary?.counterUnit || drugInfo.drug?.drugunit || 'หน่วย';
            const presetValues = (isRepackaged || isFloorStock) ? [1, 2, 3, 5] : [50, 100, 250, 500, 1000];

            return (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">

              {/* Left Column: Drug Info, 3-Tier Balance & Available Lots in Main Store */}
              <div className="lg:col-span-7 space-y-4">
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
                  <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-mono text-xs font-extrabold">
                          รหัส JHCIS: {drugInfo.drug.drugcode}
                        </span>
                        {(drugInfo.drug.hosdrugcode || drugInfo.drug.hospitalDrugName) && (
                          <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-mono text-xs font-bold">
                            รพ.แม่ข่าย: {drugInfo.drug.hosdrugcode ? `[${drugInfo.drug.hosdrugcode}] ` : ''}{drugInfo.drug.hospitalDrugName || ''}
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-xs font-semibold">
                          หน่วยนับ JHCIS: {drugInfo.drug.drugunit}
                        </span>
                        {isRepackaged && (
                          <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-xs font-extrabold">
                            1 {mainUnit} = {factor} {counterUnit}
                          </span>
                        )}
                        {isFloorStock && (
                          <span className="px-2.5 py-0.5 rounded-lg bg-sky-100 text-sky-900 border border-sky-300 font-bold text-xs">
                            {isNebulizer ? '🌬️' : '💉'} {floorStock?.department || 'ยาใช้ในห้องหัตถการ'} (Floor Stock)
                            {Number(floorStock?.budDays) > 0 ? ` • BUD ${floorStock.budDays} วัน` : ''}
                          </span>
                        )}
                      </div>
                      <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1">
                        {drugInfo.drug.drugname}
                      </h2>
                      {drugInfo.drug.drugnamethai && (
                        <p className="text-xs sm:text-sm text-slate-500 font-medium">{drugInfo.drug.drugnamethai}</p>
                      )}
                    </div>

                    {drugInfo.qrDataUrl && (
                      <button
                        type="button"
                        onClick={() => setEnlargedQr({
                          qrDataUrl: drugInfo.qrDataUrl,
                          qrPayload: drugInfo.qrPayload,
                          legacyQrPayload: drugInfo.legacyQrPayload,
                          drugcode: drugInfo.drug.drugcode,
                          drugname: drugInfo.drug.drugname
                        })}
                        title="คลิกขยาย QR Code ขนาดใหญ่เพื่อสแกนด้วย iPhone"
                        className="text-center shrink-0 bg-slate-50 hover:bg-emerald-50/50 p-2 rounded-xl border border-slate-200 hover:border-emerald-400 hover:shadow-xs transition-all cursor-pointer group"
                      >
                        <img
                          src={drugInfo.qrDataUrl}
                          alt={`QR ${drugInfo.drug.drugcode}`}
                          className="w-20 h-20 mx-auto"
                          style={{ imageRendering: 'pixelated' }}
                        />
                        <span className="text-[10px] font-mono text-slate-600 block mt-0.5 font-bold">
                          JHCIS: {drugInfo.drug.drugcode}
                        </span>
                        <span className="text-[10px] font-bold text-emerald-700 group-hover:underline block">
                          คลิกขยายสแกน iPhone
                        </span>
                      </button>
                    )}
                  </div>

                  {/* 3-Box Hybrid Inventory Summary */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {/* Box 1: Main Store */}
                    <div className="p-3.5 rounded-xl bg-emerald-50/90 border-2 border-emerald-400">
                      <div className="text-xs font-bold text-emerald-800 flex items-center justify-between">
                        <span>📦 1. คงเหลือคลังยาใน</span>
                        <span className="text-[10px] bg-emerald-200/80 text-emerald-900 px-1.5 py-0.5 rounded">Stock Card คลังใน</span>
                      </div>
                      <div className="text-2xl sm:text-3xl font-black text-emerald-900 mt-1 font-mono">
                        {(drugInfo.hybridSummary?.mainStoreBalance ?? 0).toLocaleString()}
                        <span className="text-xs font-semibold text-emerald-700 ml-1">{mainUnit}</span>
                      </div>
                      {isRepackaged && (
                        <div className="text-xs font-bold text-emerald-800 font-mono mt-0.5">
                          (= {((drugInfo.hybridSummary?.mainStoreBalance ?? 0) * factor).toLocaleString()} {counterUnit})
                        </div>
                      )}
                      <div className="text-[11px] text-emerald-700 mt-1">
                        รับเข้า {(drugInfo.hybridSummary?.broughtForward + drugInfo.hybridSummary?.totalReceived).toLocaleString()} − เบิกออก {(drugInfo.hybridSummary?.totalTransferredToCounter ?? 0).toLocaleString()} {mainUnit}
                      </div>
                    </div>

                    {/* Box 2: Counter Stock */}
                    <div className="p-3.5 rounded-xl bg-blue-50/90 border border-blue-300">
                      <div className="text-xs font-bold text-blue-800 flex items-center justify-between">
                        <span>{isFloorStock ? `${isNebulizer ? '🌬️' : '💉'} 2. ใช้ใน JHCIS (ครั้ง/เคส)` : '💊 2. หน้าเคาน์เตอร์จ่ายยา'}</span>
                        <span className="text-[10px] bg-blue-200/80 text-blue-900 px-1.5 py-0.5 rounded">
                          {isFloorStock ? 'ไม่หักลบยอดขวด' : 'ตัดจ่าย JHCIS'}
                        </span>
                      </div>
                      {isFloorStock ? (
                        <>
                          <div className="text-2xl sm:text-3xl font-black mt-1 font-mono text-sky-900">
                            {(drugInfo.hybridSummary?.totalDispensed ?? 0).toLocaleString()}
                            <span className="text-xs font-semibold text-sky-700 ml-1">ครั้ง</span>
                          </div>
                          <div className="text-[11px] text-sky-700 mt-1">
                            เบิกขวดใช้ร่วมแล้ว {(drugInfo.hybridSummary?.totalTransferredToCounter ?? 0).toLocaleString()} {mainUnit} • ยอด JHCIS ไม่นำไปหักลบขวด
                          </div>
                        </>
                      ) : (
                        <>
                          <div className={`text-2xl sm:text-3xl font-black mt-1 font-mono ${
                            (drugInfo.hybridSummary?.counterBalance ?? 0) < 0 ? 'text-rose-600' : 'text-blue-900'
                          }`}>
                            {(drugInfo.hybridSummary?.counterBalance ?? 0).toLocaleString()}
                            <span className="text-xs font-semibold text-blue-700 ml-1">{counterUnit}</span>
                          </div>
                          <div className="text-[11px] text-blue-700 mt-1">
                            เบิกมาเคาน์เตอร์ {(drugInfo.hybridSummary?.totalTransferredToCounter ?? 0).toLocaleString()} {mainUnit}{isRepackaged ? ` (= ${(drugInfo.hybridSummary?.totalTransferredToCounter * factor).toLocaleString()} ${counterUnit})` : ''} − จ่าย JHCIS {(drugInfo.hybridSummary?.dispensedFromCounter ?? 0).toLocaleString()} {counterUnit}{drugInfo.hybridSummary?.excludeFirstDayDispense ? ' (ไม่รวมยอดยาเก่าวันเบิก)' : ''}
                          </div>
                        </>
                      )}
                    </div>

                    {/* Box 3: Total PCU */}
                    <div className="p-3.5 rounded-xl bg-slate-100 border border-slate-300">
                      <div className="text-xs font-bold text-slate-700 flex items-center justify-between">
                        <span>🏥 3. รวมทั้ง รพ.สต.</span>
                        <span className="text-[10px] bg-slate-200 text-slate-800 px-1.5 py-0.5 rounded">คลังใน + เคาน์เตอร์</span>
                      </div>
                      <div className="text-2xl sm:text-3xl font-black text-slate-900 mt-1 font-mono">
                        {(drugInfo.hybridSummary?.trackedPcuBalance ?? drugInfo.hybridSummary?.totalPcuBalance ?? 0).toLocaleString()}
                        <span className="text-xs font-semibold text-slate-600 ml-1">{isFloorStock ? mainUnit : counterUnit}</span>
                      </div>
                      <div className="text-[11px] text-slate-600 mt-1">
                        ยอดรวมคงเหลือจริงทั้งหน่วยงาน
                      </div>
                    </div>
                  </div>

                  {isRepackaged && (
                    <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-900 flex items-start space-x-2">
                      <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-extrabold text-amber-950">📦 ยาบรรจุในคลังยาในเป็น {mainUnit} 500g</div>
                        <div className="text-slate-700 mt-0.5">
                          ระบบบันทึกสต็อกคลังในเป็น <strong>{mainUnit}</strong> เมื่อเบิก 1 {mainUnit} จะนำมาแบ่งบรรจุใส่{counterUnit} 10g ที่เคาน์เตอร์ได้ <strong className="font-mono text-amber-900">{factor}</strong> {counterUnit} สำหรับตัดจ่ายคนไข้ใน JHCIS
                        </div>
                      </div>
                    </div>
                  )}

                  {isFloorStock && (
                    <div className="p-3 bg-sky-50 border border-sky-300 rounded-xl text-xs text-sky-950 space-y-2.5">
                      <div className="flex items-start space-x-2.5">
                        <span className="text-xl">{isNebulizer ? '🌬️' : '💉'}</span>
                        <div className="space-y-0.5 flex-1">
                          <div className="font-black text-sky-900 flex flex-wrap items-center gap-2">
                            <span>
                              {isNebulizer ? 'ยาแบ่งผสม/พ่นยาใช้ร่วมหลายราย' : 'ยาหัตถการใช้ในห้องทำแผล / อุบัติเหตุฉุกเฉิน'} ({floorStock?.department || 'Floor Stock'}):
                            </span>
                            {Number(floorStock?.budDays) > 0 && (
                              <span className="px-2 py-0.5 rounded bg-sky-200/70 text-sky-950 text-[11px]">
                                อายุหลังเปิดขวด (BUD): {floorStock.budDays} วัน
                              </span>
                            )}
                          </div>
                          <p className="text-sky-850 leading-relaxed text-[11px]">
                            {floorStock?.procedureNotice || (isNebulizer
                              ? `เบิกออกจากคลังยาในเป็น ${mainUnit} เพื่อเก็บในตู้เย็น/ห้องพ่นยาสำหรับผสมพ่นยาผู้ป่วยแต่ละราย การบันทึกจ่ายใน JHCIS เป็นการบันทึกการใช้ยา ไม่ได้จ่ายทั้งขวด`
                              : `เบิกออกจากคลังยาในเป็น ${mainUnit} เพื่อใช้ทำหัตถการใน รพ.สต. ไม่ได้จ่ายให้ผู้ป่วยกลับบ้าน`)}{' '}
                            ระบบจะตัดสต็อกคลังในตามจำนวน{mainUnit}ที่เบิกจริง เพื่อไม่ให้ยอดคลาดเคลื่อนจากการบันทึกจ่ายรายเคสใน JHCIS
                          </p>
                        </div>
                      </div>

                      {openedBottle && (
                        <div className={`rounded-lg border p-2.5 flex flex-wrap items-center justify-between gap-2 ${
                          openedBottle.isBudExpired
                            ? 'bg-rose-50 border-rose-300 text-rose-950'
                            : openedBottle.isBudNearExpiry
                              ? 'bg-amber-50 border-amber-300 text-amber-950'
                              : 'bg-white border-sky-200 text-slate-800'
                        }`}>
                          <div className="space-y-0.5 text-[11px]">
                            <div className="font-bold flex flex-wrap items-center gap-1.5">
                              <span>{openedBottle.isBudExpired ? '⛔' : openedBottle.isBudNearExpiry ? '⏳' : '🧴'}</span>
                              <span>ขวดที่เปิดใช้อยู่: เปิดเมื่อ {formatThaiDateBe(openedBottle.openedDate)} (Lot: {openedBottle.lotno})</span>
                              {openedBottle.budExpireDate && (
                                <span className={`px-1.5 py-0.5 rounded font-bold ${
                                  openedBottle.isBudExpired
                                    ? 'bg-rose-600 text-white'
                                    : openedBottle.isBudNearExpiry
                                      ? 'bg-amber-500 text-white'
                                      : 'bg-emerald-100 text-emerald-800'
                                }`}>
                                  {openedBottle.isBudExpired
                                    ? `ครบกำหนด ${openedBottle.budDays} วันแล้ว (เลย ${Math.abs(openedBottle.daysUntilBud)} วัน — ห้ามใช้ต่อ)`
                                    : `ใช้ได้ถึง ${formatThaiDateBe(openedBottle.budExpireDate)} (เหลือ ${openedBottle.daysUntilBud} วัน)`}
                                </span>
                              )}
                            </div>
                            <div className="text-slate-600">
                              เปิดใช้มาแล้ว {openedBottle.daysSinceOpened} วัน • บันทึกจ่ายใน JHCIS หลังเปิดขวดนี้แล้ว {Number(openedBottle.dispensedSinceOpened || 0).toLocaleString()} ครั้ง
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCloseOpenedBottle(openedBottle.transferId)}
                            disabled={closingBottle}
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors shrink-0 disabled:opacity-50 ${
                              openedBottle.isBudExpired
                                ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-700'
                                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
                            }`}
                          >
                            {closingBottle ? 'กำลังบันทึก...' : 'ปิด / ทิ้งขวดเดิมแล้ว'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Lot Selection List in Main Store */}
                  <div className="pt-2 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs sm:text-sm font-bold text-slate-800 flex items-center gap-1.5">
                        <Layers className="w-4 h-4 text-emerald-600" />
                        <span>รายการ Lot ที่คงเหลือในคลังยาใน (คลิกเลือก Lot ที่ต้องการหยิบเบิก)</span>
                      </h3>
                      <span className="text-[11px] text-emerald-700 font-semibold">เรียงตาม FEFO (หมดอายุก่อนขึ้นก่อน)</span>
                    </div>

                    {(!drugInfo.mainStoreLots || drugInfo.mainStoreLots.length === 0) ? (
                      <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                        ยังไม่มีข้อมูล Lot รับเข้าในคลังยาใน — ท่านยังสามารถกรอกเลข Lot และจำนวนที่เบิกด้านขวามือได้ทันที
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {drugInfo.mainStoreLots.map((lot, idx) => {
                          const rem = Number(lot.remaining) || 0;
                          const lotExpNorm = normalizeExp(lot.dateexpire);
                          const isSelected = selectedLot === lot.lotno && normalizeExp(selectedExp) === lotExpNorm;
                          const isFirstAvailable = rem > 0 && drugInfo.mainStoreLots.findIndex(l => Number(l.remaining) > 0) === idx;

                          const isDepletedBlocked = rem <= 0 && hasAnyStockLot;

                          return (
                            <div
                              key={`${lot.lotno}_${idx}`}
                              onClick={() => {
                                if (isDepletedBlocked) return;
                                setSelectedLot(lot.lotno || 'N/A');
                                setSelectedExp(lot.dateexpire && lot.dateexpire !== 'ไม่ระบุ' ? lot.dateexpire : '');
                              }}
                              className={`p-3 rounded-xl border-2 transition-all ${
                                isSelected
                                  ? 'border-emerald-600 bg-emerald-50/70 shadow-xs cursor-pointer'
                                  : isDepletedBlocked
                                  ? 'border-slate-200 bg-slate-100 opacity-55 cursor-not-allowed'
                                  : rem <= 0
                                  ? 'border-slate-200 bg-slate-50 opacity-60 cursor-pointer'
                                  : 'border-slate-200 hover:border-emerald-400 bg-white cursor-pointer'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="radio"
                                    checked={isSelected}
                                    disabled={isDepletedBlocked}
                                    onChange={() => {
                                      if (isDepletedBlocked) return;
                                      setSelectedLot(lot.lotno || 'N/A');
                                      setSelectedExp(lot.dateexpire && lot.dateexpire !== 'ไม่ระบุ' ? lot.dateexpire : '');
                                    }}
                                    className="text-emerald-600 focus:ring-emerald-500 disabled:cursor-not-allowed"
                                  />
                                  <span className="font-mono font-extrabold text-xs sm:text-sm text-slate-900">
                                    Lot: {lot.lotno}
                                  </span>
                                </div>
                                {isFirstAvailable ? (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold">
                                    แนะนำ FEFO
                                  </span>
                                ) : rem <= 0 ? (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 border border-slate-300 text-[10px] font-bold">
                                    หมดแล้ว
                                  </span>
                                ) : null}
                              </div>

                              <div className="mt-2 space-y-1 text-xs">
                                <div className="flex justify-between text-slate-600">
                                  <span>วันหมดอายุ (Exp):</span>
                                  <span className="font-mono font-bold text-slate-900">{lot.dateexpire || 'ไม่ระบุ'}</span>
                                </div>
                                <div className="flex justify-between text-slate-500">
                                  <span>จำนวนตั้งต้น:</span>
                                  <span className="font-mono">{Number(lot.amount).toLocaleString()} {mainUnit}</span>
                                </div>
                                <div className="flex justify-between items-center pt-1 border-t border-slate-200/70">
                                  <span className="font-bold text-slate-700">เหลือในคลังใน:</span>
                                  <span className={`font-mono text-sm font-black ${rem > 0 ? 'text-emerald-700' : 'text-slate-400'}`}>
                                    {rem.toLocaleString()} {mainUnit}
                                  </span>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Right Column: Requisition Form (กรอกจำนวนเบิกออกวางเคาน์เตอร์) */}
              <div className="lg:col-span-5 space-y-4">
                <form onSubmit={handleWithdrawSubmit} className="bg-white rounded-2xl border-2 border-emerald-500/80 p-5 shadow-md space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div className="flex items-center space-x-2">
                      <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center font-bold">
                        <ArrowRight className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                          บันทึกเบิกยาออกวางหน้าเคาน์เตอร์
                        </h3>
                        <p className="text-[11px] text-slate-500">หักออกจากคลังยาใน &rarr; เติมเข้าจุดจ่ายยาเคาน์เตอร์</p>
                      </div>
                    </div>
                  </div>

                  {/* Selected Lot & Exp */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Lot ที่เบิกออก *
                      </label>
                      <input
                        type="text"
                        required
                        value={selectedLot}
                        onChange={(e) => setSelectedLot(e.target.value)}
                        placeholder="เลข Lot..."
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-900 bg-slate-50 focus:bg-white focus:outline-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        วันหมดอายุ (Exp)
                      </label>
                      <input
                        type="date"
                        value={selectedExp}
                        onChange={(e) => setSelectedExp(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-mono text-slate-900 bg-slate-50 focus:bg-white focus:outline-emerald-500"
                      />
                    </div>
                  </div>

                  {/* Quick Preset Quantity Buttons */}
                  <div>
                    <div className="flex justify-between items-center mb-1.5">
                      <label className="text-xs font-bold text-slate-700">
                        จำนวนที่เบิกไปเคาน์เตอร์ ({mainUnit}) *
                      </label>
                      {currentSelectedLotObj && (
                        <span className="text-[11px] font-semibold text-emerald-700">
                          Lot นี้เหลือ: {Number(currentSelectedLotObj.remaining || 0).toLocaleString()} {mainUnit}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5 mb-2">
                      {presetValues.map(preset => {
                        const presetDisabled = preset > maxAllowed;
                        return (
                          <button
                            key={preset}
                            type="button"
                            disabled={presetDisabled}
                            onClick={() => setWithdrawAmount(String(preset))}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-mono font-bold border transition-all ${
                              presetDisabled
                                ? 'bg-slate-100 text-slate-400 border-slate-200 opacity-50 cursor-not-allowed'
                                : Number(withdrawAmount) === preset
                                  ? 'bg-emerald-600 text-white border-emerald-600 cursor-pointer'
                                  : 'bg-slate-100 hover:bg-emerald-50 text-slate-800 border-slate-200 cursor-pointer'
                            }`}
                          >
                            +{preset.toLocaleString()} {(isRepackaged || isFloorStock) ? mainUnit : ''}
                          </button>
                        );
                      })}
                      {maxAllowed > 0 && (
                        <button
                          type="button"
                          onClick={() => setWithdrawAmount(String(maxAllowed))}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 cursor-pointer"
                        >
                          ยกทั้ง Lot ({maxAllowed.toLocaleString()})
                        </button>
                      )}
                    </div>

                    <input
                      type="number"
                      min="1"
                      max={maxAllowed > 0 ? maxAllowed : undefined}
                      step="any"
                      required
                      disabled={isOutOfStock}
                      value={withdrawAmount}
                      onChange={(e) => setWithdrawAmount(e.target.value)}
                      placeholder={isOutOfStock ? `คลังใน/Lot นี้หมดแล้ว (0 ${mainUnit})` : `ระบุจำนวน (สูงสุด ${maxAllowed.toLocaleString()} ${mainUnit})...`}
                      className={`w-full px-4 py-3 border-2 rounded-xl text-xl font-mono font-black focus:outline-none ${
                        isOutOfStock
                          ? 'border-slate-300 bg-slate-100 text-slate-400 cursor-not-allowed'
                          : isExceeding
                            ? 'border-rose-500 bg-rose-50/40 text-rose-900'
                            : 'border-emerald-500 bg-emerald-50/30 text-emerald-950 focus:bg-white'
                      }`}
                    />

                    {isOutOfStock && (
                      <div className="mt-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
                        ⚠️ ไม่มียาคงเหลือให้เบิกในคลังยาใน/Lot ที่เลือก (คงเหลือ 0 {mainUnit})
                      </div>
                    )}
                    {isExceeding && !isOutOfStock && (
                      <div className="mt-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
                        ⚠️ จำนวนที่ระบุ ({numericWithdraw.toLocaleString()} {mainUnit}) เกินยอดคงเหลือที่เบิกได้สูงสุด ({maxAllowed.toLocaleString()} {mainUnit})
                      </div>
                    )}

                    {isRepackaged && (
                      <div className="p-2 bg-emerald-50 rounded-xl border border-emerald-300 text-xs text-center text-emerald-950 shadow-2xs mt-2">
                        👉 เบิก <strong className="font-mono text-sm">{withdrawAmount || 0}</strong> {mainUnit} → จะได้รับ <strong className="font-mono text-emerald-700 text-sm">{(Number(withdrawAmount || 0) * factor).toLocaleString()}</strong> {counterUnit} วางพร้อมจ่ายที่เคาน์เตอร์
                      </div>
                    )}
                  </div>

                  {/* Date & Note */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">วันที่เบิก</label>
                      <input
                        type="date"
                        value={withdrawDate}
                        onChange={(e) => updateWithdrawDate(e.target.value)}
                        className={`w-full px-3 py-2 border rounded-lg text-xs font-mono ${
                          isBeforeCountDate ? 'border-amber-500 bg-amber-50 text-amber-900 font-bold' : 'border-slate-300 bg-slate-50'
                        }`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">หมายเหตุ</label>
                      <input
                        type="text"
                        value={withdrawNote}
                        onChange={(e) => setWithdrawNote(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs bg-slate-50"
                      />
                    </div>
                  </div>

                  {!isFloorStock && (
                    <label className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 cursor-pointer text-xs">
                      <input
                        type="checkbox"
                        checked={excludeSameDayDispense}
                        onChange={(e) => setExcludeSameDayDispense(e.target.checked)}
                        className="mt-0.5 rounded border-amber-400 text-amber-600"
                      />
                      <span className="leading-snug">
                        <strong className="text-amber-950 block">ไม่หักยอดจ่ายยาเก่าในวันที่เบิก (เริ่มตัดจ่าย Lot ใหม่ตั้งแต่วันถัดไป)</strong>
                        <span className="text-[11px] text-amber-800">
                          ติ๊กช่องนี้เมื่อในวันที่เบิกมีการจ่ายยาเก่าหน้าเคาน์เตอร์ชิ้นสุดท้ายไปแล้ว และยา Lot ใหม่ที่เบิกจะเริ่มจ่ายในวันถัดไป
                        </span>
                      </span>
                    </label>
                  )}

                  {isDisallowedDay && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-xs text-rose-900 space-y-2">
                      <div className="font-bold">
                        🔒 คลังยาในเปิดให้ลงเบิกเฉพาะวัน{(withdrawalPolicy.allowedDayNames || ['จันทร์']).join(', ')}เท่านั้น (วันที่ {formatThaiDateBe(withdrawDate)} เป็นวัน{THAI_WEEKDAYS[withdrawDow]})
                      </div>
                      <button
                        type="button"
                        onClick={() => updateWithdrawDate(withdrawalPolicy.latestAllowedDate || getLatestAllowedDate(withdrawalPolicy.allowedDays))}
                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
                      >
                        ปรับเป็นวัน{(withdrawalPolicy.allowedDayNames || ['จันทร์'])[0]}ล่าสุด ({formatThaiDateBe(withdrawalPolicy.latestAllowedDate || getLatestAllowedDate(withdrawalPolicy.allowedDays))})
                      </button>
                    </div>
                  )}

                  {isBeforeCountDate && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 space-y-2">
                      <div className="font-bold">
                        ⚠️ วันที่เบิก ({formatThaiDateBe(withdrawDate)}) เกิดขึ้นก่อนวันที่ตรวจนับสต็อกของรายการนี้ ({formatThaiDateBe(minWithdrawDate)})
                      </div>
                      <p className="text-[11px] leading-relaxed">
                        รายการนี้ถูกนับสต็อก ณ วันที่ <strong>{formatThaiDateBe(minWithdrawDate)}</strong> ระบบจะไม่ตัดยอดก่อนวันตรวจนับ • หากต้องการคีย์เบิกย้อนหลัง กรุณาไปแก้วันที่ตรวจนับในเมนู <strong>ตรวจนับสต็อกยกมา</strong> เป็น <span className="font-mono font-bold">01/10/2026</span> หรือเปลี่ยนวันที่เบิกเป็นตั้งแต่ <strong>{formatThaiDateBe(minWithdrawDate)}</strong>
                      </p>
                      <button
                        type="button"
                        onClick={() => updateWithdrawDate(minWithdrawDate)}
                        className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold cursor-pointer"
                      >
                        ปรับวันที่เบิกเป็น {formatThaiDateBe(minWithdrawDate)}
                      </button>
                    </div>
                  )}

                  {/* Preview After Withdrawal */}
                  {Number(withdrawAmount) > 0 && !isBeforeCountDate && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                      <div className="font-bold text-slate-700">ผลลัพธ์หลังกดยืนยันเบิก:</div>
                      <div className="flex justify-between">
                        <span className="text-slate-600">📦 คลังยาในจะเหลือ:</span>
                        <span className="font-mono font-black text-emerald-700">
                          {((drugInfo.hybridSummary?.mainStoreBalance ?? 0) - Number(withdrawAmount)).toLocaleString()} {mainUnit}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600">💊 หน้าเคาน์เตอร์จะมีพร้อมจ่าย:</span>
                        <span className="font-mono font-black text-blue-700">
                          {((drugInfo.hybridSummary?.counterBalance ?? 0) + (Number(withdrawAmount) * factor)).toLocaleString()} {counterUnit}
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="pt-1 flex flex-col gap-2">
                    <button
                      type="submit"
                      disabled={submitting || !withdrawAmount || numericWithdraw <= 0 || isOutOfStock || isExceeding || isBeforeCountDate || isDisallowedDay}
                      className="w-full py-3.5 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-400 disabled:cursor-not-allowed text-white rounded-xl text-sm font-extrabold shadow-md transition-all cursor-pointer flex items-center justify-center space-x-2"
                    >
                      <CheckCircle2 className="w-5 h-5" />
                      <span>{submitting ? 'กำลังบันทึกตัดคลังยาใน...' : `ยืนยันเบิกออกวางเคาน์เตอร์ (ตัดคลังยาใน ${withdrawAmount ? `${withdrawAmount} ${mainUnit}` : ''})`}</span>
                    </button>

                    {onOpenStockCard && (
                      <button
                        type="button"
                        onClick={() => onOpenStockCard(drugInfo.drug.drugcode)}
                        className="w-full py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold transition-colors cursor-pointer flex items-center justify-center space-x-1.5"
                      >
                        <FileText className="w-4 h-4 text-emerald-600" />
                        <span>เปิดดูใบ Stock Card คลังยาในของยานี้</span>
                      </button>
                    )}
                  </div>
                </form>

                {/* Recent Transfers for this drug */}
                {drugInfo.recentTransfers && drugInfo.recentTransfers.length > 0 && (
                  <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
                    <h4 className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5 text-emerald-600" />
                      <span>ประวัติการเบิกยานี้ออกวางเคาน์เตอร์ล่าสุด</span>
                    </h4>
                    <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto text-xs">
                      {drugInfo.recentTransfers.map(t => (
                        <div key={t.id} className="py-2 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold text-slate-800 flex flex-wrap items-center gap-1">
                              <span>
                                <span className="font-mono text-emerald-700 font-bold">-{t.amount.toLocaleString()}</span> {t.mainStoreUnit || mainUnit}
                                {(Number(t.conversionFactor) > 1 || factor > 1) && (
                                  <span className="text-[11px] text-blue-700 font-medium ml-1">
                                    (→ +{(t.counterYield || (t.amount * (Number(t.conversionFactor) || factor))).toLocaleString()} {t.counterUnit || counterUnit})
                                  </span>
                                )}
                                {' '}(Lot: <span className="font-mono">{t.lotno}</span>)
                              </span>
                              {t.beforeCountDate && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold">
                                  ก่อนวันนับ (ไม่ตัดยอด)
                                </span>
                              )}
                              {t.excludeSameDayDispense && (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-900 border border-indigo-200 text-[10px] font-bold">
                                  ไม่หักยอดวันเบิก
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              {t.date} {t.time} • โดย {t.dispensedBy}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteTransfer(t)}
                            className="p-1 text-slate-400 hover:text-rose-600 rounded"
                            title="ยกเลิกรายการเบิกนี้"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

            </div>
            );
          })() : (
            <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                <QrCode className="w-8 h-8" />
              </div>
              <h3 className="text-base font-bold text-slate-800">พร้อมสแกน QR Code เบิกยาจากคลังยาใน</h3>
              <p className="text-xs text-slate-500 max-w-lg mx-auto">
                กดปุ่ม <strong>"📱 เชื่อมต่อมือถือ (Wi-Fi วงแลน รพ.สต.)"</strong> ด้านบนเพื่อใช้มือถือเดินสแกนป้าย QR ที่ชั้นวางยาในคลังยาใน หรือพิมพ์ค้นหาชื่อยาในช่องด้านบนได้เลยครับ
              </p>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: พิมพ์สติกเกอร์ QR Code ติดหน้าชั้นวางยาในคลังยาใน                */}
      {/* ===================================================================== */}
      {activeSubTab === 'labels' && (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3 no-print shadow-2xs">
            {/* แถวที่ 1: ค้นหา + รูปแบบ QR + เฉพาะยาที่มีสต็อก + รีเฟรช */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 flex-1">
                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={qrSearch}
                    onChange={(e) => setQrSearch(e.target.value)}
                    placeholder="กรองชื่อยา หรือรหัสยา..."
                    className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:bg-white"
                  />
                </div>

                <div className="flex items-center space-x-1.5 text-xs">
                  <span className="font-bold text-slate-700">รูปแบบ QR:</span>
                  <select
                    value={qrFormat}
                    onChange={(e) => setQrFormat(e.target.value)}
                    className="border-2 border-emerald-500 rounded-lg px-2.5 py-1.5 bg-emerald-50/40 text-emerald-950 font-bold text-xs focus:outline-none"
                  >
                    <option value="lan_url">📶 1. ลิงก์ Wi-Fi วงแลน ({mobileBridge?.primaryLanUrl || 'http://192.168.x.x:5050'}/m/... สแกนบนมือถือเบิกได้ทันที)</option>
                    <option value="standard">🏷️ 2. รหัสมาตรฐาน JHCIS-DRUG (JHCIS-DRUG:รหัสยา สำหรับเครื่องยิงบาร์โค้ด USB 2D)</option>
                  </select>
                </div>

                <label className="flex items-center space-x-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={onlyWithStock}
                    onChange={(e) => setOnlyWithStock(e.target.checked)}
                    className="rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>เฉพาะยาที่มีสต็อกคลังใน (&gt; 0)</span>
                </label>
              </div>

              <button
                type="button"
                onClick={() => loadQrCodes(qrSearch, qrFormat, selectedQrCategories)}
                className="px-3 py-2 border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 flex items-center space-x-1 cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>รีเฟรช</span>
              </button>
            </div>

            {/* แถวที่ 1.5: เลือกหมวดหมู่ยา/เวชภัณฑ์ (แสดงเฉพาะรายการสถานะ 1:มีใช้) */}
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center flex-wrap gap-2">
                  <span className="font-bold text-slate-700">หมวดหมู่ยา / เวชภัณฑ์:</span>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                    เฉพาะสถานะ 1:มีใช้ ({Number(qrCategoryCounts.activeTotal || 0).toLocaleString()} รายการ)
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => applyQrCategoryPreset(['01', '10', '03_11'])}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold transition-colors cursor-pointer"
                  >
                    ยา + สมุนไพร + เวชภัณฑ์
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQrCategoryPreset(['01'])}
                    className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold border border-emerald-200 transition-colors cursor-pointer"
                  >
                    เฉพาะยาแผนปัจจุบัน
                  </button>
                  {selectedQrCategories.length > 0 && (
                    <button
                      type="button"
                      onClick={() => applyQrCategoryPreset([])}
                      className="px-2 py-1 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 font-semibold transition-colors cursor-pointer"
                    >
                      ล้างหมวด
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {QR_LABEL_CATEGORIES.map(cat => {
                  const isActive = selectedQrCategories.includes(cat.id);
                  const countVal = qrCategoryCounts[cat.id] ?? 0;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => toggleQrCategory(cat.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                        isActive
                          ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs'
                          : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      <span>{isActive ? '✓' : '+'} {cat.label}</span>
                      <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
                        isActive ? 'bg-white/20 text-white' : 'bg-white text-slate-600 border border-slate-200'
                      }`}>
                        {countVal}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* แถวที่ 2: ตั้งค่าพิมพ์สติกเกอร์ความร้อน (25x50 mm) และเลือกพิมพ์หลายรายการ */}
            <div className="pt-3 border-t border-slate-100 flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <div className="flex items-center space-x-1.5">
                  <span className="font-bold text-slate-700">ขนาดสติกเกอร์:</span>
                  <select
                    value={labelPreset}
                    onChange={(e) => handleChangeLabelPreset(e.target.value)}
                    className="border-2 border-indigo-500 rounded-lg px-2.5 py-1.5 bg-indigo-50/50 text-indigo-950 font-bold text-xs focus:outline-none cursor-pointer"
                  >
                    {LABEL_PRESETS.map(p => (
                      <option key={p.id} value={p.id}>{p.label}</option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center space-x-1.5">
                  <span className="font-bold text-slate-700">จำนวนดวง/รายการ:</span>
                  <select
                    value={printCopies}
                    onChange={(e) => setPrintCopies(Number(e.target.value) || 1)}
                    className="border border-slate-300 rounded-lg px-2 py-1.5 bg-white text-slate-900 font-bold text-xs focus:outline-emerald-500 cursor-pointer"
                  >
                    {[1, 2, 3, 4, 5, 10].map(n => (
                      <option key={n} value={n}>{n} ดวง</option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center space-x-1.5">
                  <button
                    type="button"
                    onClick={selectAllFilteredQr}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-[11px] transition-colors cursor-pointer"
                  >
                    เลือกทั้งหมด ({filteredQrList.length})
                  </button>
                  {selectedQrCodes.size > 0 && (
                    <button
                      type="button"
                      onClick={clearSelectedQr}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold text-[11px] transition-colors cursor-pointer"
                    >
                      ล้างที่เลือก ({selectedQrList.length})
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => setShowPrintPreview(true)}
                  disabled={filteredQrList.length === 0}
                  className="px-3 py-2 border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 text-indigo-800 rounded-xl text-xs font-bold flex items-center space-x-1.5 cursor-pointer"
                >
                  <Eye className="w-4 h-4" />
                  <span>ดูตัวอย่างก่อนพิมพ์</span>
                </button>
                <button
                  type="button"
                  onClick={() => handlePrintLabels()}
                  disabled={filteredQrList.length === 0}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 shadow-xs cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>
                    {selectedQrList.length > 0
                      ? `พิมพ์ที่เลือก (${selectedQrList.length * printCopies} ดวง)`
                      : `พิมพ์ทั้งหมด (${filteredQrList.length * printCopies} ดวง)`}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {loadingQr ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-500">
              กำลังสร้างป้าย QR Code สำหรับทะเบียนยา JHCIS...
            </div>
          ) : selectedQrCategories.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-12 text-center space-y-2">
              <div className="text-sm font-bold text-slate-700">ยังไม่ได้เลือกหมวดหมู่ยา/เวชภัณฑ์</div>
              <p className="text-xs text-slate-500">กรุณากดเลือกอย่างน้อย 1 หมวดหมู่ด้านบน เช่น "ยาแผนปัจจุบัน", "ยาสมุนไพร" หรือ "เวชภัณฑ์มิใช่ยา/วัสดุ"</p>
            </div>
          ) : filteredQrList.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-500">
              ไม่พบรายการที่มีสถานะ 1:มีใช้ ในหมวดหมู่หรือเงื่อนไขที่เลือก
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 print:grid-cols-3 print:gap-2">
              {filteredQrList.map(item => {
                const isSelected = selectedQrCodes.has(item.drugcode);
                return (
                  <div
                    key={item.drugcode}
                    className={`bg-white rounded-xl border p-3 flex items-center gap-3 shadow-2xs break-inside-avoid transition-all ${
                      isSelected ? 'border-emerald-500 ring-2 ring-emerald-200 bg-emerald-50/20' : 'border-slate-300'
                    }`}
                  >
                    {item.qrDataUrl && (
                      <button
                        type="button"
                        onClick={() => setEnlargedQr({
                          qrDataUrl: item.qrDataUrl,
                          qrPayload: item.qrPayload,
                          legacyQrPayload: `JHCIS-DRUG:${item.drugcode}`,
                          drugcode: item.drugcode,
                          drugname: item.drugname
                        })}
                        title="คลิกขยายใหญ่เพื่อสแกนด้วย iPhone"
                        className="shrink-0 rounded-lg border border-slate-100 hover:border-emerald-400 p-0.5 bg-white hover:shadow-xs transition-all cursor-pointer"
                      >
                        <img
                          src={item.qrDataUrl}
                          alt={item.drugcode}
                          className="w-20 h-20 block"
                          style={{ imageRendering: 'pixelated' }}
                        />
                      </button>
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-1">
                        <div className="flex items-center gap-1 flex-wrap min-w-0">
                          <span className="font-mono text-[11px] font-black px-1.5 py-0.2 bg-slate-900 text-white rounded break-all">
                            JHCIS: {item.drugcode}
                          </span>
                          {item.drugtypeShortName && (
                            <span className="text-[10px] font-bold px-1.5 py-0.2 bg-sky-50 text-sky-800 rounded border border-sky-200">
                              {item.drugtypeShortName}
                            </span>
                          )}
                          {item.hosdrugcode && (
                            <span className="font-mono text-[10px] font-bold px-1 py-0.2 bg-slate-100 text-slate-700 rounded border border-slate-200">
                              รพ.: {item.hosdrugcode}
                            </span>
                          )}
                        </div>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectQr(item.drugcode)}
                          title="ติ๊กเลือกเพื่อพิมพ์เฉพาะรายการที่ต้องการ"
                          className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer shrink-0 no-print mt-0.5"
                        />
                      </div>
                      <div className="text-xs font-extrabold text-slate-900 line-clamp-2 leading-snug" title={item.drugname}>
                        {item.drugname}
                      </div>
                      <div className="text-[11px] text-slate-600 flex items-center justify-between flex-wrap gap-1">
                        <span>คลังใน: <strong className="text-emerald-700 font-mono">{Number(item.mainStoreBalance || 0).toLocaleString()}</strong> {item.mainStoreUnit || item.drugunit}</span>
                        {Number(item.conversionFactor) > 1 && (
                          <span className="text-[10px] text-amber-800 font-bold bg-amber-50 px-1 py-0.2 rounded border border-amber-200">
                            1 {item.mainStoreUnit || 'กระปุก'} = {item.conversionFactor} {item.counterUnit || 'ตลับ'}
                          </span>
                        )}
                      </div>
                      <div className="pt-1 flex items-center gap-1.5 no-print">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveSubTab('scan');
                            handleLookupDrug(item.drugcode);
                          }}
                          className="flex-1 py-1 px-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded text-[11px] font-bold transition-colors cursor-pointer"
                        >
                          สแกน/เบิกยานี้
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePrintLabels([item])}
                          title={`พิมพ์สติกเกอร์ (${LABEL_PRESETS.find(p => p.id === labelPreset)?.shortLabel || '50×25 มม.'})`}
                          className="py-1 px-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Printer className="w-3 h-3" />
                          <span>พิมพ์</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: ประวัติการเบิกยาจากคลังยาในออกวางหน้าเคาน์เตอร์                  */}
      {/* ===================================================================== */}
      {activeSubTab === 'history' && (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-2xl border border-slate-200 flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3">
            <div className="relative w-full sm:w-96">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="ค้นหาเลขใบเบิก, ชื่อยา, รหัสยา หรือ Lot No..."
                className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:bg-white"
              />
            </div>
            <button
              type="button"
              onClick={loadTransferHistory}
              className="px-3.5 py-2 border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 flex items-center space-x-1.5 self-end sm:self-auto cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>รีเฟรชประวัติ</span>
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">วัน-เวลาที่เบิก</th>
                    <th className="py-3 px-4">เลขที่อ้างอิง</th>
                    <th className="py-3 px-4">รหัสยา</th>
                    <th className="py-3 px-4">ชื่อรายการยา</th>
                    <th className="py-3 px-4">Lot No.</th>
                    <th className="py-3 px-4">วันหมดอายุ</th>
                    <th className="py-3 px-4 text-right">จำนวนเบิกไปเคาน์เตอร์</th>
                    <th className="py-3 px-4">ผู้เบิก</th>
                    <th className="py-3 px-4 text-center">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loadingHistory ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-400">กำลังโหลดประวัติการเบิกยาคลังใน...</td>
                    </tr>
                  ) : filteredTransfers.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-400">ยังไม่มีประวัติการสแกนเบิกยาจากคลังในไปเคาน์เตอร์</td>
                    </tr>
                  ) : (
                    filteredTransfers.map(t => (
                      <tr key={t.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                          {t.date} <span className="text-[10px] text-slate-400">{t.time || ''}</span>
                        </td>
                        <td className="py-2.5 px-4 font-mono font-bold text-slate-700 whitespace-nowrap">{t.transferNo}</td>
                        <td className="py-2.5 px-4 font-mono font-bold text-emerald-700">{t.drugcode}</td>
                        <td className="py-2.5 px-4 font-semibold text-slate-900">{t.drugname}</td>
                        <td className="py-2.5 px-4 font-mono font-bold text-slate-800">{t.lotno || '-'}</td>
                        <td className="py-2.5 px-4 font-mono text-slate-600">{t.dateexpire || '-'}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-black text-emerald-700">
                          {Number(t.amount).toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">{t.dispensedBy || '-'}</td>
                        <td className="py-2.5 px-4 text-center">
                          <button
                            type="button"
                            onClick={() => handleDeleteTransfer(t)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                            title="ยกเลิกรายการเบิกนี้ (คืนยอดเข้าคลังยาใน)"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: เชื่อมต่อมือถือผ่าน Wi-Fi วงแลน รพ.สต. (LAN Mode)                */}
      {/* ===================================================================== */}
      {showMobileModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 no-print">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-2.5">
                <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-xs shrink-0">
                  <Wifi className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-extrabold text-slate-900">
                    เชื่อมต่อมือถือสแกนเบิกยาคลังใน (Wi-Fi วงแลน รพ.สต.)
                  </h3>
                  <p className="text-xs text-slate-500">
                    เชื่อมต่อมือถือเข้า Wi-Fi เดียวกันกับคอมพิวเตอร์ห้องยา แล้วสแกน QR Code ครั้งเดียวเพื่อเปิดระบบ
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMobileModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 sm:p-5">
              {mobileBridge?.primaryLanUrl ? (
                <div className="flex flex-col sm:flex-row items-center gap-5">
                  {mobileBridge.lanQrDataUrl && (
                    <div className="bg-white p-3.5 rounded-2xl border-2 border-emerald-500 shadow-sm shrink-0 text-center">
                      <img
                        src={mobileBridge.lanQrDataUrl}
                        alt="LAN Mobile QR"
                        className="w-48 h-48 mx-auto"
                      />
                      <span className="text-[11px] font-bold text-emerald-800 block mt-1.5">
                        สแกนด้วยกล้องมือถือ / LINE
                      </span>
                    </div>
                  )}

                  <div className="space-y-3 flex-1 min-w-0">
                    <div className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-extrabold">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      <span>Wi-Fi วงแลนเดียวกัน (ไม่ต้องออกอินเทอร์เน็ตนอก)</span>
                    </div>

                    <div className="space-y-1">
                      <div className="text-xs font-bold text-slate-700">ลิงก์เข้าสู่ระบบผ่าน Wi-Fi วงแลน:</div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          readOnly
                          value={mobileBridge.lanConnectUrl || mobileBridge.primaryLanUrl}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-xs text-emerald-800 font-bold"
                        />
                        <button
                          type="button"
                          onClick={() => handleCopyUrl(mobileBridge.lanConnectUrl || mobileBridge.primaryLanUrl)}
                          className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shrink-0 flex items-center gap-1 cursor-pointer"
                        >
                          {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedLink ? 'คัดลอกแล้ว' : 'คัดลอก'}</span>
                        </button>
                      </div>
                    </div>

                    <ol className="text-xs text-slate-600 space-y-1.5 list-decimal list-inside bg-white p-3 rounded-xl border border-slate-200">
                      <li>
                        <strong>เชื่อมต่อ Wi-Fi:</strong> มือถือต้องเชื่อมต่อ Wi-Fi วงเดียวกับคอมพิวเตอร์เครื่องนี้
                      </li>
                      <li>
                        <strong>สแกนครั้งเดียว:</strong> ใช้แอปกล้องหรือ LINE บนมือถือสแกน QR Code ด้านซ้ายเพื่อเปิดระบบ
                      </li>
                      <li>
                        <strong>📌 ทำเป็นไอคอนแอปถาวร:</strong> บนมือถือให้แตะเมนูเบราว์เซอร์ แล้วเลือก <strong>"เพิ่มไปยังหน้าจอโฮม" (Add to Home Screen)</strong> จะได้ไอคอนแอปเปิดใช้งานได้ตลอดไป ไม่ต้องสแกนใหม่อีก
                      </li>
                      <li>
                        <strong>สแกนเบิกยาที่ชั้น:</strong> เมื่ออยู่ที่คลังยาใน สามารถใช้กล้องมือถือสแกนป้าย QR ยาที่ติดชั้นวาง เพื่อเปิดหน้าเบิกยานั้นๆ ได้ทันที!
                      </li>
                    </ol>

                    {Array.isArray(mobileBridge.lanAddresses) && mobileBridge.lanAddresses.length > 1 && (
                      <div className="text-[11px] text-slate-500 bg-slate-100 p-2 rounded-lg space-y-0.5">
                        <span className="font-bold text-slate-700">IP อื่นๆ ในเครื่องนี้: </span>
                        {mobileBridge.lanAddresses.slice(1).map(a => (
                          <span key={a.ip} className="mr-2 font-mono">
                            {a.ip} ({a.interfaceName})
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="text-center py-6 text-xs text-slate-500">
                  กำลังตรวจหา IP วงแลนของเครื่องคอมพิวเตอร์...
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* Modal ตัวอย่างสติกเกอร์ความร้อน (25x50 mm / 50x25 mm) ก่อนสั่งพิมพ์      */}
      {/* ===================================================================== */}
      {showPrintPreview && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-4 no-print"
          onClick={() => setShowPrintPreview(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-indigo-950 text-white px-5 py-3.5 flex items-center justify-between">
              <div className="min-w-0 pr-2">
                <div className="text-[11px] font-bold text-indigo-300">
                  ตัวอย่างสติกเกอร์พร้อมพิมพ์เครื่องความร้อน (Thermal Sticker)
                </div>
                <div className="text-sm font-extrabold truncate">
                  {LABEL_PRESETS.find(p => p.id === labelPreset)?.label}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPrintPreview(false)}
                className="p-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(() => {
              const previewItem = selectedQrList[0] || filteredQrList[0];
              const targetCount = selectedQrList.length > 0 ? selectedQrList.length : filteredQrList.length;
              const isPortrait = labelPreset === 'thermal_25x50';

              if (!previewItem) {
                return (
                  <div className="p-6 text-center text-xs text-slate-500">
                    ไม่พบรายการยาสำหรับแสดงตัวอย่าง
                  </div>
                );
              }

              return (
                <div className="p-5 space-y-4">
                  {/* Switch Orientation & Copies */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">ขนาดสติกเกอร์</label>
                      <select
                        value={labelPreset}
                        onChange={(e) => handleChangeLabelPreset(e.target.value)}
                        className="w-full border-2 border-indigo-500 rounded-lg px-2.5 py-1.5 bg-indigo-50/40 text-indigo-950 font-bold text-xs cursor-pointer"
                      >
                        {LABEL_PRESETS.map(p => (
                          <option key={p.id} value={p.id}>{p.shortLabel}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">จำนวนดวง/รายการ</label>
                      <select
                        value={printCopies}
                        onChange={(e) => setPrintCopies(Number(e.target.value) || 1)}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900 font-bold text-xs cursor-pointer"
                      >
                        {[1, 2, 3, 4, 5, 10].map(n => (
                          <option key={n} value={n}>{n} ดวง</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Visual Scale Mockup (Zoomed 1.6x on screen for clarity) */}
                  <div className="bg-slate-100 rounded-2xl border border-dashed border-slate-300 p-5 flex flex-col items-center justify-center gap-2">
                    <span className="text-[11px] font-bold text-slate-500">
                      ตัวอย่างสัดส่วนจริง ({isPortrait ? 'กว้าง 25 มม. × สูง 50 มม.' : labelPreset === 'thermal_50x25' ? 'กว้าง 50 มม. × สูง 25 มม.' : '1 ดวงบน A4 3 คอลัมน์'})
                    </span>

                    {isPortrait ? (
                      <div className="bg-white border-2 border-slate-900 rounded-md shadow-md w-[150px] h-[300px] p-2.5 flex flex-col items-center justify-between text-center overflow-hidden">
                        {previewItem.qrDataUrl && (
                          <img
                            src={previewItem.qrDataUrl}
                            alt={previewItem.drugcode}
                            className="w-[116px] h-[116px] block shrink-0"
                            style={{ imageRendering: 'pixelated' }}
                          />
                        )}
                        <div className="w-full space-y-1 flex-1 flex flex-col items-center justify-center overflow-hidden">
                          <span className="bg-black text-white font-extrabold px-1.5 py-0.5 rounded text-[10px] max-w-full break-all leading-tight">
                            JHCIS: {previewItem.drugcode}
                          </span>
                          <div className="text-xs font-extrabold text-black leading-tight line-clamp-3 break-words">
                            {previewItem.drugname}
                          </div>
                        </div>
                        <div className="w-full border-t border-dashed border-slate-400 pt-1 text-[10px] font-bold text-slate-900">
                          {Number(previewItem.conversionFactor) > 1
                            ? `1 ${previewItem.mainStoreUnit || 'กระปุก'} = ${previewItem.conversionFactor} ${previewItem.counterUnit || 'ตลับ'}`
                            : `หน่วย: ${previewItem.mainStoreUnit || previewItem.drugunit || 'หน่วย'}`}
                        </div>
                      </div>
                    ) : (
                      <div className="bg-white border-2 border-slate-900 rounded-md shadow-md w-[300px] h-[150px] p-2.5 flex items-center gap-2.5 overflow-hidden">
                        {previewItem.qrDataUrl && (
                          <img
                            src={previewItem.qrDataUrl}
                            alt={previewItem.drugcode}
                            className="w-[116px] h-[116px] block shrink-0"
                            style={{ imageRendering: 'pixelated' }}
                          />
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <span className="inline-block bg-black text-white font-extrabold px-1.5 py-0.5 rounded text-[10px] max-w-full break-all leading-tight">
                            JHCIS: {previewItem.drugcode}
                          </span>
                          <div className="text-xs font-extrabold text-black leading-tight line-clamp-2 break-words">
                            {previewItem.drugname}
                          </div>
                          <div className="text-[10px] font-bold text-slate-800 truncate">
                            {Number(previewItem.conversionFactor) > 1
                              ? `1 ${previewItem.mainStoreUnit || 'กระปุก'} = ${previewItem.conversionFactor} ${previewItem.counterUnit || 'ตลับ'}`
                              : `หน่วย: ${previewItem.mainStoreUnit || previewItem.drugunit || 'หน่วย'}`}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Print Dialog Settings Tip */}
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-[11px] text-amber-950 space-y-1">
                    <div className="font-extrabold">⚙️ คำแนะนำตอนกด Print ใน Chrome/Edge สำหรับเครื่องปริ้นสติกเกอร์:</div>
                    <ul className="list-disc pl-4 space-y-0.5">
                      <li><b>ขนาดกระดาษ (Paper size)</b>: เลือกสติกเกอร์ขนาด <b>{isPortrait ? '25 × 50 mm' : '50 × 25 mm'}</b></li>
                      <li><b>ระยะขอบ (Margins)</b>: เลือก <b>ไม่มี (None)</b> • <b>มาตราส่วน (Scale)</b>: <b>100%</b></li>
                      <li>ปิดตัวเลือก <b>ส่วนหัวและส่วนท้าย (Headers and footers)</b> เพื่อให้ QR ใหญ่เต็มดวงและคมชัด</li>
                    </ul>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowPrintPreview(false)}
                      className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      ปิด
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowPrintPreview(false);
                        handlePrintLabels();
                      }}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center space-x-1.5 shadow-xs cursor-pointer"
                    >
                      <Printer className="w-4 h-4" />
                      <span>สั่งพิมพ์ ({targetCount * printCopies} ดวง)</span>
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* Modal ขยายใหญ่ QR Code สำหรับส่องกล้อง iPhone / Android             */}
      {/* ===================================================================== */}
      {enlargedQr && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-4 no-print"
          onClick={() => setEnlargedQr(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-sm w-full shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <div className="min-w-0 pr-2">
                <div className="text-[11px] font-mono text-emerald-300 font-bold">
                  JHCIS: {enlargedQr.drugcode}
                </div>
                <div className="text-sm font-extrabold truncate">{enlargedQr.drugname}</div>
              </div>
              <button
                type="button"
                onClick={() => setEnlargedQr(null)}
                className="p-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 text-center space-y-4">
              <div className="bg-white p-3 rounded-2xl border-2 border-emerald-500 inline-block shadow-sm">
                <img
                  src={enlargedQr.qrDataUrl}
                  alt={`QR ${enlargedQr.drugcode}`}
                  className="w-64 h-64 mx-auto"
                  style={{ imageRendering: 'pixelated' }}
                />
              </div>

              <div className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl p-3 font-semibold leading-relaxed">
                📱 ใช้แอปกล้องปกติของ iPhone / Android ส่อง QR Code นี้เพื่อเปิดหน้าเบิกยาบนมือถือได้ทันที
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  readOnly
                  value={enlargedQr.qrPayload || ''}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 font-mono text-[11px] text-slate-700"
                />
                <button
                  type="button"
                  onClick={() => handleCopyUrl(enlargedQr.qrPayload)}
                  className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold shrink-0 flex items-center gap-1 cursor-pointer"
                >
                  {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedLink ? 'คัดลอกแล้ว' : 'คัดลอก'}</span>
                </button>
              </div>

              {enlargedQr.legacyQrPayload && (
                <div className="text-[11px] text-slate-400 font-mono">
                  รหัสเครื่องยิง 2D: {enlargedQr.legacyQrPayload}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
