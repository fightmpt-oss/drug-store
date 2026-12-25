import React, { useState, useEffect, useRef, useMemo } from 'react';
import jsQR from 'jsqr';
import {
  Package,
  QrCode,
  Camera,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Layers,
  ArrowRight,
  RefreshCw,
  X,
  Check,
  ChevronRight,
  Pill,
  Sparkles,
  Search,
  Smartphone,
  ScanLine,
  Home
} from 'lucide-react';
import { api } from '../services/api';
import { decodeQrFromImageFile } from '../utils/qrPhotoDecoder';

export default function MobileSubstockView({ initialDrugCode, onExitMobileMode }) {
  const canUseLiveCamera = Boolean(
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    navigator.mediaDevices &&
    navigator.mediaDevices.getUserMedia
  );
  const [currentDrugCode, setCurrentDrugCode] = useState(initialDrugCode || '');
  const [drugInfo, setDrugInfo] = useState(null);
  const [loading, setLoading] = useState(Boolean(initialDrugCode));
  const [error, setError] = useState(null);
  const [successData, setSuccessData] = useState(null);

  // Search State
  const [allDrugs, setAllDrugs] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');

  // Form state
  const [selectedLot, setSelectedLot] = useState('');
  const [selectedExp, setSelectedExp] = useState('');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const THAI_WEEKDAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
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
  const getLatestAllowedDate = (allowedDays, fromIso = getLocalTodayIso()) => {
    const valid = Array.isArray(allowedDays) && allowedDays.length > 0 ? allowedDays : [1];
    const [y, m, d] = fromIso.split('-').map(Number);
    const base = new Date(y, m - 1, d);
    for (let i = 0; i < 8; i++) {
      const cand = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i);
      if (valid.includes(cand.getDay())) {
        return `${cand.getFullYear()}-${String(cand.getMonth() + 1).padStart(2, '0')}-${String(cand.getDate()).padStart(2, '0')}`;
      }
    }
    return fromIso;
  };
  const [withdrawalPolicy, setWithdrawalPolicy] = useState({
    lockDaysEnabled: true,
    allowedDays: [1],
    allowedDayNames: ['จันทร์'],
    latestAllowedDate: getLatestAllowedDate([1])
  });
  const [withdrawDate, setWithdrawDate] = useState(() => getLatestAllowedDate([1]));
  const [withdrawNote, setWithdrawNote] = useState('เบิกยาจากคลังในไปวางหน้าเคาน์เตอร์');
  const [excludeSameDayDispense, setExcludeSameDayDispense] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [closingBottle, setClosingBottle] = useState(false);

  // Camera & Photo Scanner State
  const [showScanner, setShowScanner] = useState(false);
  const [scannerError, setScannerError] = useState(null);
  const [decodingPhoto, setDecodingPhoto] = useState(false);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const fileInputRef = useRef(null);
  const scanTimerRef = useRef(null);

  useEffect(() => {
    loadAllDrugs();
    (async () => {
      try {
        const res = await api.getSubstockPolicy();
        if (res?.success && res.data) {
          setWithdrawalPolicy(res.data);
          if (res.data.lockDaysEnabled && res.data.latestAllowedDate) {
            setWithdrawDate(res.data.latestAllowedDate);
          } else if (!res.data.lockDaysEnabled) {
            setWithdrawDate(getLocalTodayIso());
          }
        }
      } catch (e) {}
    })();
    return () => stopCamera();
  }, []);

  useEffect(() => {
    if (currentDrugCode) {
      loadDrug(currentDrugCode);
    }
  }, [currentDrugCode]);

  const loadAllDrugs = async () => {
    try {
      const res = await api.getAllDrugs();
      if (res.success && Array.isArray(res.data)) {
        setAllDrugs(res.data);
      }
    } catch (e) {}
  };

  const filteredDrugs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || q.length < 1) return [];
    return allDrugs.filter(d => 
      (d.drugcode && d.drugcode.toLowerCase().includes(q)) ||
      (d.drugname && d.drugname.toLowerCase().includes(q)) ||
      (d.drugnamethai && d.drugnamethai.toLowerCase().includes(q)) ||
      (d.hosdrugcode && d.hosdrugcode.toLowerCase().includes(q))
    ).slice(0, 8);
  }, [allDrugs, searchQuery]);

  const handleClearDrug = () => {
    setDrugInfo(null);
    setCurrentDrugCode('');
    setError(null);
    setSuccessData(null);
    setWithdrawAmount('');
    setExcludeSameDayDispense(false);
    setSearchQuery('');
  };

  const handleCloseOpenedBottle = async (transferId) => {
    if (!transferId) return;
    if (!confirm('ยืนยันว่าปิด/ทิ้งขวดที่เปิดใช้อยู่นี้แล้ว? (ระบบจะหยุดนับวันหมดอายุหลังเปิดขวดของขวดนี้ โดยไม่คืนยอดกลับเข้าคลัง)')) {
      return;
    }
    setClosingBottle(true);
    try {
      const res = await api.closeSubstockBottle(transferId, { reason: 'discarded' });
      if (res.success && currentDrugCode) {
        loadDrug(currentDrugCode);
      }
    } catch (err) {
      setError(err.message || 'บันทึกการปิด/ทิ้งขวดไม่สำเร็จ');
    } finally {
      setClosingBottle(false);
    }
  };

  const parseDrugCodeFromUrlOrText = (raw) => {
    if (!raw) return '';
    let code = String(raw).trim();
    if (/^JHCIS-DRUG:/i.test(code)) {
      code = code.replace(/^JHCIS-DRUG:/i, '').trim();
    } else if (/\/(?:m|substock\/m|substock)\/([^/?#]+)/i.test(code)) {
      const m = code.match(/\/(?:m|substock\/m|substock)\/([^/?#]+)/i);
      if (m && m[1]) {
        try { code = decodeURIComponent(m[1]).trim(); } catch (e) { code = m[1].trim(); }
      }
    } else if (code.includes('scan=') || code.includes('drug=')) {
      try {
        const u = new URL(code, 'http://localhost');
        code = (u.searchParams.get('scan') || u.searchParams.get('drug') || code).trim();
      } catch (e) {}
    }
    return code.replace(/^JHCIS-DRUG:/i, '').replace(/\/+$/, '').trim();
  };

  const loadDrug = async (code) => {
    try {
      setLoading(true);
      setError(null);
      setSuccessData(null);
      const res = await api.getSubstockDrug(code);
      if (res.success && res.data) {
        setDrugInfo(res.data);
        if (res.data.withdrawalPolicy) {
          setWithdrawalPolicy(res.data.withdrawalPolicy);
        }
        const lots = res.data.mainStoreLots || [];
        const firstAvail = lots.find(l => Number(l.remaining) > 0) || lots[0];
        if (firstAvail) {
          setSelectedLot(firstAvail.lotno || 'N/A');
          setSelectedExp(firstAvail.dateexpire && firstAvail.dateexpire !== 'ไม่ระบุ' ? firstAvail.dateexpire : '');
        } else {
          setSelectedLot('N/A');
          setSelectedExp('');
        }
        setWithdrawAmount('');
        setExcludeSameDayDispense(false);
      } else {
        setError(res.message || `ไม่พบข้อมูลยาสำหรับรหัส "${code}"`);
      }
    } catch (err) {
      setError(err.message || 'ไม่สามารถโหลดข้อมูลยาได้');
    } finally {
      setLoading(false);
    }
  };

  const normalizeExpVal = (e) => (e && e !== 'ไม่ระบุ' ? String(e).trim() : '');
  const currentSelectedLotObj = drugInfo?.mainStoreLots?.find(
    l => l.lotno === selectedLot && normalizeExpVal(l.dateexpire) === normalizeExpVal(selectedExp)
  ) || drugInfo?.mainStoreLots?.find(l => l.lotno === selectedLot);

  const mainStoreBal = Math.max(0, Number(drugInfo?.hybridSummary?.mainStoreBalance ?? 0));
  const selectedLotRemain = currentSelectedLotObj ? Math.max(0, Number(currentSelectedLotObj.remaining ?? 0)) : mainStoreBal;
  const maxAllowed = Math.min(mainStoreBal, selectedLotRemain);
  const isOutOfStock = Boolean(drugInfo?.drug) && maxAllowed <= 0;
  const numericWithdraw = Number(withdrawAmount) || 0;
  const isExceeding = numericWithdraw > maxAllowed && numericWithdraw > 0;
  const hasAnyStockLot = Boolean((drugInfo?.mainStoreLots || []).some(l => Number(l.remaining) > 0));
  const minWithdrawDate = drugInfo?.activityFrom || drugInfo?.dateRange?.activityFrom || drugInfo?.countDate || '';
  const isBeforeCountDate = Boolean(minWithdrawDate && withdrawDate && withdrawDate < minWithdrawDate);
  const withdrawDow = getIsoWeekday(withdrawDate);
  const isDisallowedDay = Boolean(
    withdrawalPolicy.lockDaysEnabled &&
    Array.isArray(withdrawalPolicy.allowedDays) &&
    withdrawalPolicy.allowedDays.length > 0 &&
    withdrawDow !== null &&
    !withdrawalPolicy.allowedDays.includes(withdrawDow)
  );

  const handleWithdraw = async (e) => {
    e?.preventDefault();
    if (!drugInfo || !drugInfo.drug) return;
    const qty = Number(withdrawAmount);
    if (!qty || qty <= 0) {
      setError('กรุณาระบุจำนวนยาที่ต้องการเบิก (มากกว่า 0)');
      return;
    }

    const factor = Number(drugInfo.drug.conversionFactor || drugInfo.hybridSummary?.conversionFactor) || 1;
    const isRepackaged = factor > 1;
    const mainUnit = drugInfo.drug.mainStoreUnit || drugInfo.hybridSummary?.mainStoreUnit || (isRepackaged ? 'กระปุก' : drugInfo.drug.drugunit);
    const counterUnit = drugInfo.drug.counterUnit || drugInfo.hybridSummary?.counterUnit || drugInfo.drug.drugunit;

    if (isDisallowedDay) {
      setError(`คลังยาในเปิดให้ลงเบิกเฉพาะวัน${(withdrawalPolicy.allowedDayNames || ['จันทร์']).join(', ')}เท่านั้น (วันที่ ${withdrawDate} เป็นวัน${THAI_WEEKDAYS[withdrawDow]})`);
      return;
    }
    if (isBeforeCountDate) {
      setError(`วันที่เบิก (${withdrawDate}) มาก่อนวันตรวจนับสต็อกของรายการนี้ (${minWithdrawDate}) กรุณาแก้วันที่ตรวจนับในเมนู ตรวจนับสต็อกยกมา ก่อน`);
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
        setSuccessData({
          drugname: drugInfo.drug.drugname,
          amount: qty,
          unit: drugInfo.drug.drugunit,
          mainUnit,
          counterUnit,
          factor,
          counterYield: qty * factor,
          lotno: selectedLot,
          newMainStore: res.data?.hybridSummary?.mainStoreBalance ?? 0,
          newCounter: res.data?.hybridSummary?.counterBalance ?? 0
        });
        setDrugInfo(res.data);
        setWithdrawAmount('');
        if (typeof navigator !== 'undefined' && navigator.vibrate) {
          navigator.vibrate([100, 50, 100]);
        }
      } else {
        setError(res.message || 'บันทึกการเบิกไม่สำเร็จ');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  // ==========================================
  // Camera & QR Decoder Engine
  // ==========================================
  const startCamera = async () => {
    setScannerError(null);

    // หากเบราว์เซอร์บล็อก getUserMedia (เช่น Safari บน HTTP) ให้สลับไปเปิดกล้องถ่ายรูป Native ทันที
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      fileInputRef.current?.click();
      return;
    }

    setShowScanner(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } }
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      // ตรวจสอบ Native BarcodeDetector (มีใน Android Chrome)
      const nativeDetector = ('BarcodeDetector' in window)
        ? new window.BarcodeDetector({ formats: ['qr_code'] })
        : null;

      scanTimerRef.current = setInterval(async () => {
        const video = videoRef.current;
        if (!video || video.readyState !== video.HAVE_ENOUGH_DATA) return;

        // วิธีที่ 1: Native BarcodeDetector (ความเร็วระดับฮาร์ดแวร์ 5ms)
        if (nativeDetector) {
          try {
            const barcodes = await nativeDetector.detect(video);
            if (barcodes.length > 0 && barcodes[0].rawValue) {
              const code = parseDrugCodeFromUrlOrText(barcodes[0].rawValue);
              if (code) {
                stopCamera();
                setCurrentDrugCode(code);
                return;
              }
            }
          } catch (e) {}
        }

        // วิธีที่ 2: jsQR Fallback
        const canvas = canvasRef.current || document.createElement('canvas');
        const vw = video.videoWidth || 640;
        const vh = video.videoHeight || 480;
        if (vw > 0 && vh > 0) {
          canvas.width = vw;
          canvas.height = vh;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(video, 0, 0, vw, vh);
          const imageData = ctx.getImageData(0, 0, vw, vh);
          const result = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'dontInvert'
          });
          if (result && result.data) {
            const code = parseDrugCodeFromUrlOrText(result.data);
            if (code) {
              stopCamera();
              setCurrentDrugCode(code);
            }
          }
        }
      }, 200);
    } catch (err) {
      stopCamera();
      fileInputRef.current?.click();
    }
  };

  const stopCamera = () => {
    if (scanTimerRef.current) {
      clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (videoRef.current && videoRef.current.srcObject) {
      videoRef.current.srcObject.getTracks().forEach(t => t.stop());
      videoRef.current.srcObject = null;
    }
    setShowScanner(false);
  };

  // ระบบถอดรหัสภาพถ่ายขั้นสูง (C++ ZXing-cpp WASM Offline บน LAN + Native BarcodeDetector + HEIC/EXIF Canvas + jsQR Fallback)
  const handlePhotoScan = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDecodingPhoto(true);
    setError(null);

    try {
      const result = await decodeQrFromImageFile(file);
      if (result?.text) {
        stopCamera();
        const nextCode = parseDrugCodeFromUrlOrText(result.text);
        if (nextCode) {
          setCurrentDrugCode(nextCode);
        } else {
          setError(`QR Code ที่สแกนได้ (${result.text}) ไม่ใช่รูปแบบรหัสยา`);
        }
      } else {
        setError(
          result?.error ||
          'อ่าน QR Code จากภาพไม่สำเร็จ — ลองขยับเข้าใกล้ป้าย QR ให้เห็นเต็มกรอบ หรือใช้แอปกล้องปกติของ iPhone ส่องป้าย QR ที่ติดชั้นยาโดยตรงครับ'
        );
      }
    } catch (err) {
      setError('เกิดข้อผิดพลาดในการประมวลผลรูปภาพ');
    } finally {
      setDecodingPhoto(false);
    }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-slate-100 flex flex-col text-slate-900 overflow-x-hidden select-none font-['Noto_Sans_Thai',sans-serif] noto-sans-thai">
      <canvas ref={canvasRef} className="hidden" />
      <input
        id="mobile-qr-photo-input"
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handlePhotoScan}
        className="sr-only"
      />
      <input
        id="mobile-qr-gallery-input"
        type="file"
        accept="image/*"
        onChange={handlePhotoScan}
        className="sr-only"
      />

      {/* Top Mobile App Bar (Sticky, compact, never wraps Thai title on narrow Android screens) */}
      <header className="sticky top-0 bg-emerald-700 text-white px-3 sm:px-4 py-2 shrink-0 shadow-sm z-30">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-white/20 flex items-center justify-center font-bold shrink-0">
              <Pill className="w-4 h-4 text-white" />
            </div>
            <div className="font-extrabold text-sm sm:text-base leading-tight flex items-center gap-1.5 whitespace-nowrap">
              <span>เบิกยาคลังใน</span>
              <span className="hidden sm:inline-block text-[11px] bg-emerald-500 text-white px-1.5 py-0.2 rounded font-bold">รพ.สต.</span>
            </div>
          </div>

          <div className="flex items-center space-x-1.5 shrink-0">
            {drugInfo && drugInfo.drug ? (
              <button
                type="button"
                onClick={handleClearDrug}
                className="px-2 py-1 sm:px-2.5 bg-white/20 hover:bg-white/30 text-white rounded-lg text-[11px] sm:text-xs font-bold flex items-center space-x-1 whitespace-nowrap cursor-pointer active:scale-95 transition-transform"
                title="สลับไปสแกนยาตัวอื่น"
              >
                <Camera className="w-3.5 h-3.5 shrink-0" />
                <span>สแกนยาอื่น</span>
              </button>
            ) : canUseLiveCamera ? (
              <button
                type="button"
                onClick={startCamera}
                className="px-2 py-1 sm:px-2.5 bg-white text-emerald-800 rounded-lg text-[11px] sm:text-xs font-bold flex items-center space-x-1 shadow-xs whitespace-nowrap cursor-pointer active:scale-95 transition-transform"
              >
                <Camera className="w-3.5 h-3.5 shrink-0" />
                <span>สแกน</span>
              </button>
            ) : (
              <label
                htmlFor="mobile-qr-photo-input"
                className="px-2 py-1 sm:px-2.5 bg-white text-emerald-800 rounded-lg text-[11px] sm:text-xs font-bold flex items-center space-x-1 shadow-xs whitespace-nowrap cursor-pointer active:scale-95 transition-transform"
              >
                <Camera className="w-3.5 h-3.5 shrink-0" />
                <span>สแกน</span>
              </label>
            )}
            {onExitMobileMode && (
              <button
                type="button"
                onClick={onExitMobileMode}
                className="px-2 py-1 sm:px-2.5 bg-white/15 hover:bg-white/25 text-white border border-white/25 rounded-lg text-[11px] sm:text-xs font-bold flex items-center space-x-1 whitespace-nowrap cursor-pointer active:scale-95 transition-transform"
                title="กลับไปหน้าหลักระบบคลังยา (Dashboard)"
              >
                <Home className="w-3.5 h-3.5 shrink-0" />
                <span>หน้าหลัก</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Area (Scrollable cleanly on any phone height) */}
      <main className="flex-1 p-2.5 sm:p-3.5 pb-6 max-w-lg mx-auto w-full flex flex-col gap-2.5">
        
        {/* Error Alert */}
        {error && (
          <div className="p-2.5 mb-1.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs sm:text-sm font-bold flex items-center justify-between shadow-2xs shrink-0">
            <div className="flex items-center space-x-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span className="truncate">{error}</span>
            </div>
            <button onClick={() => setError(null)} className="text-rose-500 p-1 shrink-0"><X className="w-4 h-4" /></button>
          </div>
        )}

        {/* Loading Spinner for Photo Decode */}
        {decodingPhoto && (
          <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl text-emerald-900 text-xs font-bold flex items-center justify-center space-x-2 shrink-0 animate-pulse">
            <RefreshCw className="w-4 h-4 animate-spin text-emerald-600" />
            <span>กำลังอ่าน QR Code จากภาพถ่ายอย่างละเอียด...</span>
          </div>
        )}

        {/* 1. Success Screen (Overlays nicely in 100dvh without scrolling) */}
        {successData ? (
          <div className="p-4 bg-emerald-600 text-white rounded-2xl shadow-lg space-y-3 animate-fade-in my-auto shrink-0">
            <div className="flex items-center space-x-2.5">
              <CheckCircle2 className="w-8 h-8 text-emerald-200 shrink-0" />
              <div>
                <h3 className="font-black text-lg sm:text-xl leading-tight">บันทึกเบิกยาสำเร็จ!</h3>
                <p className="text-xs sm:text-sm text-emerald-100 mt-0.5">
                  ตัดคลังในแล้ว {successData.amount.toLocaleString()} {successData.mainUnit || successData.unit}
                  {successData.factor > 1 && (
                    <span className="font-bold text-amber-200">
                      {' '}(แบ่งบรรจุได้ +{successData.counterYield.toLocaleString()} {successData.counterUnit} วางเคาน์เตอร์)
                    </span>
                  )}
                  {' '}(Lot: {successData.lotno})
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 bg-emerald-800/60 p-3 rounded-xl text-center">
              <div>
                <div className="text-xs text-emerald-200 font-medium">📦 คงเหลือคลังยาใน:</div>
                <div className="font-mono text-lg sm:text-xl font-black text-white mt-0.5">
                  {successData.newMainStore.toLocaleString()} {successData.mainUnit || successData.unit}
                </div>
              </div>
              <div>
                <div className="text-xs text-emerald-200 font-medium">💊 พร้อมจ่ายเคาน์เตอร์:</div>
                <div className="font-mono text-lg sm:text-xl font-black text-white mt-0.5">
                  {successData.newCounter.toLocaleString()} {successData.counterUnit || successData.unit}
                </div>
              </div>
            </div>

            {/* Clear Next Step Guidance for Both iPhone & Android */}
            <div className="bg-emerald-800/80 p-2.5 rounded-xl text-center space-y-1">
              <div className="text-xs font-extrabold text-amber-200 flex items-center justify-center gap-1.5">
                <Smartphone className="w-4 h-4 text-amber-300" />
                <span>ต้องการเบิกยาตัวต่อไป:</span>
              </div>
              <div className="text-[11px] sm:text-xs text-emerald-100 font-medium">
                ใช้แอพกล้องของ iPhone/Android ส่องป้าย QR ที่ชั้นยา หรือกดปุ่มสแกนด้านล่าง
              </div>
            </div>

            <div className="pt-1 flex items-center gap-2">
              {canUseLiveCamera ? (
                <button
                  type="button"
                  onClick={() => {
                    setSuccessData(null);
                    handleClearDrug();
                    startCamera();
                  }}
                  className="flex-1 py-3 bg-white text-emerald-950 font-black text-sm rounded-xl shadow-md active:scale-95 transition-transform flex items-center justify-center space-x-1.5 cursor-pointer"
                >
                  <Camera className="w-4 h-4 text-emerald-600" />
                  <span>📸 สแกนยาตัวต่อไป</span>
                </button>
              ) : (
                <label
                  htmlFor="mobile-qr-photo-input"
                  onClick={() => {
                    setSuccessData(null);
                    handleClearDrug();
                  }}
                  className="flex-1 py-3 bg-white text-emerald-950 font-black text-sm rounded-xl shadow-md active:scale-95 transition-transform flex items-center justify-center space-x-1.5 cursor-pointer"
                >
                  <Camera className="w-4 h-4 text-emerald-600" />
                  <span>📸 สแกนยาตัวต่อไป</span>
                </label>
              )}

              <button
                type="button"
                onClick={() => setSuccessData(null)}
                className="px-3.5 py-3 bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs sm:text-sm rounded-xl active:scale-95 transition-transform cursor-pointer"
              >
                เบิกเพิ่ม
              </button>
            </div>
          </div>
        ) : loading ? (
          <div className="bg-white rounded-2xl p-8 text-center space-y-3 shadow-xs my-auto">
            <div className="w-8 h-8 border-3 border-emerald-600 border-t-transparent rounded-full animate-spin mx-auto" />
            <div className="text-sm font-bold text-slate-600">กำลังดึงข้อมูลยาและ Lot คงเหลือ...</div>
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
          const presetVals = (isRepackaged || isFloorStock) ? [1, 2, 3, 5] : [10, 50, 100, 250, 500];

          return (
          /* 2. Drug Requisition Screen (Responsive layout — never clips bottom button) */
          <div className="flex flex-col gap-2.5">
            
            {/* Card 1: Drug Info & Dual Balances */}
            <div className="bg-white rounded-2xl p-3 sm:p-3.5 border border-slate-200 shadow-2xs space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-mono text-xs sm:text-sm font-black px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800">
                    JHCIS: {drugInfo.drug.drugcode}
                  </span>
                  {drugInfo.drug.hosdrugcode && (
                    <span className="font-mono text-xs font-bold px-1.5 py-0.5 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200">
                      รพ: {drugInfo.drug.hosdrugcode}
                    </span>
                  )}
                  {isRepackaged && (
                    <span className="text-[11px] font-extrabold px-1.5 py-0.5 rounded-lg bg-amber-100 text-amber-900 border border-amber-300">
                      1 {mainUnit} = {factor} {counterUnit}
                    </span>
                  )}
                  {isFloorStock && (
                    <span className="text-[11px] font-extrabold px-1.5 py-0.5 rounded-lg bg-sky-100 text-sky-900 border border-sky-300">
                      {isNebulizer ? '🌬️' : '💉'} {floorStock?.department || 'ยาห้องทำแผล'} (Floor Stock)
                      {Number(floorStock?.budDays) > 0 ? ` • BUD ${floorStock.budDays} วัน` : ''}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleClearDrug}
                  className="text-xs text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-2 py-0.5 rounded-lg font-bold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <RefreshCw className="w-3 h-3 text-slate-500" />
                  <span>สแกนยาอื่น</span>
                </button>
              </div>

              <div>
                <h2 className="text-base sm:text-lg font-black text-slate-900 leading-tight line-clamp-2">
                  {drugInfo.drug.drugname}
                </h2>
                {drugInfo.drug.drugnamethai && (
                  <p className="text-xs sm:text-sm text-slate-500 font-medium truncate mt-0.5">
                    {drugInfo.drug.drugnamethai}
                  </p>
                )}
              </div>

              {/* 2 Big Stock Comparison Boxes */}
              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <div className="p-2 rounded-xl bg-emerald-50 border-2 border-emerald-300 text-center">
                  <div className="text-[11px] sm:text-xs font-bold text-emerald-800 leading-tight">📦 คลังใน (เหลือเบิก)</div>
                  <div className="text-lg sm:text-xl font-black text-emerald-950 font-mono mt-0.5">
                    {(drugInfo.hybridSummary?.mainStoreBalance ?? 0).toLocaleString()} <span className="text-xs font-semibold text-emerald-700">{mainUnit}</span>
                  </div>
                  {isRepackaged && (
                    <div className="text-[10px] font-bold text-emerald-700 font-mono mt-0.5">
                      (= {((drugInfo.hybridSummary?.mainStoreBalance ?? 0) * factor).toLocaleString()} {counterUnit})
                    </div>
                  )}
                </div>

                <div className="p-2 rounded-xl bg-blue-50 border-2 border-blue-300 text-center">
                  <div className="text-[11px] sm:text-xs font-bold text-blue-800 leading-tight">
                    {isFloorStock ? `${isNebulizer ? '🌬️' : '💉'} ใช้ใน JHCIS (ไม่หักขวด)` : '💊 เคาน์เตอร์พร้อมจ่าย'}
                  </div>
                  {isFloorStock ? (
                    <>
                      <div className="text-lg sm:text-xl font-black text-sky-950 font-mono mt-0.5">
                        {(drugInfo.hybridSummary?.totalDispensed ?? 0).toLocaleString()} <span className="text-xs font-semibold text-sky-700">ครั้ง</span>
                      </div>
                      {openedBottle?.budExpireDate && (
                        <div className={`text-[10px] font-bold mt-0.5 ${
                          openedBottle.isBudExpired ? 'text-rose-600' : openedBottle.isBudNearExpiry ? 'text-amber-700' : 'text-emerald-700'
                        }`}>
                          {openedBottle.isBudExpired
                            ? `ครบ BUD ${openedBottle.budDays} วันแล้ว`
                            : `ขวดเปิดเหลือ ${openedBottle.daysUntilBud} วัน`}
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="text-lg sm:text-xl font-black text-blue-950 font-mono mt-0.5">
                        {(drugInfo.hybridSummary?.counterBalance ?? 0).toLocaleString()} <span className="text-xs font-semibold text-blue-700">{counterUnit}</span>
                      </div>
                      {isRepackaged && (
                        <div className="text-[10px] font-bold text-blue-700 font-mono mt-0.5">
                          รวม รพ.สต.: {(drugInfo.hybridSummary?.trackedPcuBalance ?? drugInfo.hybridSummary?.totalPcuBalance ?? 0).toLocaleString()} {counterUnit}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {isRepackaged && (
                <div className="p-2 bg-amber-50/90 border border-amber-300 rounded-xl text-xs text-amber-900 flex items-start space-x-2">
                  <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="leading-snug">
                    <span className="font-extrabold text-amber-950">📦 ยาบรรจุคลังในเป็น {mainUnit} 500g: </span>
                    เบิกเป็น {mainUnit} เพื่อนำมาแบ่งบรรจุใส่{counterUnit} 10g ที่หน้าเคาน์เตอร์ (<span className="font-mono font-bold text-amber-950">1 {mainUnit} = {factor} {counterUnit}</span>)
                  </div>
                </div>
              )}

              {isFloorStock && (
                <div className="p-2.5 bg-sky-50/90 border border-sky-300 rounded-xl text-xs text-sky-950 space-y-2">
                  <div className="flex items-start space-x-2">
                    <span className="text-base shrink-0">{isNebulizer ? '🌬️' : '💉'}</span>
                    <div className="leading-snug">
                      <span className="font-extrabold text-sky-950">
                        {isNebulizer ? 'ยาแบ่งผสม/พ่นยาใช้ร่วม' : 'ยาหัตถการใช้ในห้องทำแผล'} ({floorStock?.department || 'Floor Stock'}):{' '}
                      </span>
                      {floorStock?.procedureNotice || `เบิกออกไปเป็น${mainUnit} เพื่อใช้ร่วมหลายราย ไม่ได้จ่ายทั้งขวด ยอดคลังในตัดตามจำนวน${mainUnit}ที่เบิก`}
                    </div>
                  </div>
                  {openedBottle && (
                    <div className={`rounded-lg border p-2 flex flex-wrap items-center justify-between gap-2 ${
                      openedBottle.isBudExpired
                        ? 'bg-rose-50 border-rose-300 text-rose-950'
                        : openedBottle.isBudNearExpiry
                          ? 'bg-amber-50 border-amber-300 text-amber-950'
                          : 'bg-white border-sky-200 text-slate-800'
                    }`}>
                      <div className="text-[11px] leading-tight space-y-0.5">
                        <div className="font-bold">
                          {openedBottle.isBudExpired ? '⛔ ครบอายุหลังเปิดขวดแล้ว' : openedBottle.isBudNearExpiry ? '⏳ ขวดเปิดใกล้ครบอายุ' : '🧴 ขวดที่เปิดใช้อยู่'} (Lot: {openedBottle.lotno})
                        </div>
                        <div className="text-slate-600">
                          เปิดเมื่อ {openedBottle.openedDate}
                          {openedBottle.budExpireDate
                            ? (openedBottle.isBudExpired
                              ? ` • เลยกำหนด ${Math.abs(openedBottle.daysUntilBud)} วัน`
                              : ` • ใช้ได้ถึง ${openedBottle.budExpireDate} (เหลือ ${openedBottle.daysUntilBud} วัน)`)
                            : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCloseOpenedBottle(openedBottle.transferId)}
                        disabled={closingBottle}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border shrink-0 disabled:opacity-50 ${
                          openedBottle.isBudExpired
                            ? 'bg-rose-600 text-white border-rose-700'
                            : 'bg-slate-50 text-slate-700 border-slate-300'
                        }`}
                      >
                        {closingBottle ? 'กำลังบันทึก...' : 'ปิด / ทิ้งขวดเดิมแล้ว'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Card 2: Lot & Amount Form */}
            <form onSubmit={handleWithdraw} className="bg-white rounded-2xl p-3 sm:p-3.5 border-2 border-emerald-500/70 shadow-sm flex flex-col gap-3">
              
              {/* Lot Selector (Tappable Cards — shows full Lot, Expiry & Remaining without clipping) */}
              <div className="space-y-1.5">
                <div className="flex justify-between items-center text-xs font-extrabold text-slate-800">
                  <span className="flex items-center gap-1">
                    <Layers className="w-3.5 h-3.5 text-emerald-600" />
                    <span>เลือก Lot ที่เบิกจากคลังใน *</span>
                  </span>
                  <span className="text-emerald-700 font-bold text-[11px]">เรียงตาม FEFO</span>
                </div>

                {(!drugInfo.mainStoreLots || drugInfo.mainStoreLots.length === 0) ? (
                  <input
                    type="text"
                    value={selectedLot}
                    onChange={(e) => setSelectedLot(e.target.value)}
                    placeholder="ระบุเลข Lot..."
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-mono font-bold"
                  />
                ) : (
                  <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
                    {drugInfo.mainStoreLots.map((l, i) => {
                      const expNorm = normalizeExpVal(l.dateexpire);
                      const rem = Number(l.remaining || 0);
                      const initAmt = Number(l.initialAmount ?? l.amount ?? l.remaining ?? 0);
                      const optDisabled = rem <= 0 && hasAnyStockLot;
                      const isSelected = selectedLot === (l.lotno || 'N/A') && normalizeExpVal(selectedExp) === expNorm;
                      const firstAvailableIdx = drugInfo.mainStoreLots.findIndex(x => Number(x.remaining || 0) > 0);
                      const isFefoRecommended = i === firstAvailableIdx && rem > 0;
                      return (
                        <button
                          key={`${l.lotno}_${expNorm}_${i}`}
                          type="button"
                          disabled={optDisabled}
                          onClick={() => {
                            setSelectedLot(l.lotno || 'N/A');
                            setSelectedExp(expNorm);
                          }}
                          className={`w-full text-left p-2.5 rounded-xl border transition-all flex flex-col gap-1 ${
                            optDisabled
                              ? 'opacity-50 cursor-not-allowed bg-slate-50 border-slate-200'
                              : isSelected
                                ? 'border-emerald-500 bg-emerald-50/80 ring-1 ring-emerald-400 cursor-pointer'
                                : 'border-slate-200 bg-white hover:border-emerald-300 cursor-pointer'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                              <span className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                isSelected ? 'border-emerald-600 bg-emerald-600' : 'border-slate-300 bg-white'
                              }`}>
                                {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                              </span>
                              <span className="font-mono text-xs sm:text-sm font-extrabold text-slate-900 break-all">
                                Lot {l.lotno || 'N/A'}
                              </span>
                              {isFefoRecommended && (
                                <span className="text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300 px-1.5 py-0.2 rounded">
                                  แนะนำ FEFO
                                </span>
                              )}
                            </div>
                            <span className={`text-xs font-mono font-black whitespace-nowrap shrink-0 ${
                              rem <= 0 ? 'text-rose-600' : 'text-emerald-700'
                            }`}>
                              {rem <= 0 ? 'หมดแล้ว' : `เหลือ ${rem.toLocaleString()} ${mainUnit}`}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-[11px] text-slate-500 pl-5 gap-2">
                            <span>หมดอายุ: <strong className="font-mono text-slate-700">{l.dateexpire || 'ไม่ระบุ'}</strong></span>
                            <span className="font-mono whitespace-nowrap shrink-0">ตั้งต้น {initAmt.toLocaleString()}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Amount Input & Preset Pills */}
              <div className="space-y-1.5 shrink-0">
                <div className="flex justify-between items-center text-xs font-extrabold text-slate-800">
                  <span>ระบุจำนวนที่เบิก ({mainUnit}) *</span>
                  {currentSelectedLotObj && (
                    <span className="font-bold text-emerald-700 text-[11px]">
                      Lot นี้มี {Number(currentSelectedLotObj.remaining || 0).toLocaleString()} {mainUnit}
                    </span>
                  )}
                </div>

                {/* Preset Pills */}
                <div className="flex flex-wrap gap-1.5 justify-center">
                  {presetVals.map(val => {
                    const pillDisabled = val > maxAllowed;
                    return (
                      <button
                        key={val}
                        type="button"
                        disabled={pillDisabled}
                        onClick={() => setWithdrawAmount(String(val))}
                        className={`px-3 py-1 rounded-lg text-xs font-mono font-bold border transition-colors ${
                          pillDisabled
                            ? 'bg-slate-100 text-slate-400 border-slate-200 opacity-50 cursor-not-allowed'
                            : Number(withdrawAmount) === val
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs cursor-pointer'
                              : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200 cursor-pointer'
                        }`}
                      >
                        +{val} {(isRepackaged || isFloorStock) ? mainUnit : ''}
                      </button>
                    );
                  })}
                  {maxAllowed > 0 && (
                    <button
                      type="button"
                      onClick={() => setWithdrawAmount(String(maxAllowed))}
                      className="px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 cursor-pointer"
                    >
                      ยก Lot ({maxAllowed.toLocaleString()})
                    </button>
                  )}
                </div>

                {/* Big Input Number (compact sans-serif placeholder so Thai hint never clips) */}
                <input
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max={maxAllowed > 0 ? maxAllowed : undefined}
                  required
                  disabled={isOutOfStock}
                  value={withdrawAmount}
                  onChange={(e) => setWithdrawAmount(e.target.value)}
                  placeholder={isOutOfStock ? 'หมดคลัง (0)' : `กรอกจำนวน (ไม่เกิน ${maxAllowed.toLocaleString()} ${mainUnit})`}
                  className={`w-full px-3 py-2.5 border-2 rounded-xl text-2xl font-mono font-extrabold tabular-nums tracking-normal focus:outline-none text-center placeholder:font-sans placeholder:text-sm placeholder:font-medium placeholder:tracking-normal placeholder:text-slate-400 ${
                    isOutOfStock
                      ? 'border-slate-300 bg-slate-100 text-slate-400 cursor-not-allowed'
                      : isExceeding
                        ? 'border-rose-500 bg-rose-50/40 text-rose-900'
                        : 'border-emerald-500 bg-emerald-50/20 text-emerald-950 focus:bg-white'
                  }`}
                />

                {isOutOfStock && (
                  <div className="p-1.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-center text-rose-700">
                    ⚠️ คลังยาใน / Lot นี้หมดแล้ว (คงเหลือ 0 {mainUnit})
                  </div>
                )}
                {isExceeding && !isOutOfStock && (
                  <div className="p-1.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-center text-rose-700">
                    ⚠️ เกินยอดคงเหลือที่เบิกได้สูงสุด ({maxAllowed.toLocaleString()} {mainUnit})
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <label className="text-[11px] font-bold text-slate-700 shrink-0">
                    วันที่เบิก{withdrawalPolicy.lockDaysEnabled ? ` (🔒 เฉพาะวัน${(withdrawalPolicy.allowedDayNames || ['จันทร์']).join('/')})` : ''}:
                  </label>
                  <input
                    type="date"
                    value={withdrawDate}
                    onChange={(e) => setWithdrawDate(e.target.value)}
                    className={`px-2 py-1 border rounded-lg text-xs font-mono font-bold ${
                      isDisallowedDay ? 'border-rose-500 bg-rose-50 text-rose-900' : 'border-slate-300 bg-white text-slate-800'
                    }`}
                  />
                </div>
                {!isFloorStock && (
                  <label className="flex items-start gap-2 p-2 rounded-xl bg-amber-50/70 border border-amber-200 cursor-pointer text-[11px]">
                    <input
                      type="checkbox"
                      checked={excludeSameDayDispense}
                      onChange={(e) => setExcludeSameDayDispense(e.target.checked)}
                      className="mt-0.5 rounded border-amber-400 text-amber-600"
                    />
                    <span className="leading-snug text-amber-950 font-semibold">
                      ไม่หักยอดจ่ายยาเก่าในวันที่เบิก (เริ่มตัด Lot ใหม่วันถัดไป)
                    </span>
                  </label>
                )}
                {isDisallowedDay && (
                  <div className="p-1.5 rounded-xl bg-rose-50 border border-rose-300 text-[11px] font-bold text-center text-rose-900 flex flex-wrap items-center justify-center gap-1.5">
                    <span>🔒 เปิดเบิกเฉพาะวัน{(withdrawalPolicy.allowedDayNames || ['จันทร์']).join(', ')}เท่านั้น</span>
                    <button
                      type="button"
                      onClick={() => setWithdrawDate(withdrawalPolicy.latestAllowedDate || getLatestAllowedDate(withdrawalPolicy.allowedDays))}
                      className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold"
                    >
                      ใช้{(withdrawalPolicy.allowedDayNames || ['จันทร์'])[0]}ล่าสุด
                    </button>
                  </div>
                )}
                {isBeforeCountDate && (
                  <div className="p-1.5 rounded-xl bg-amber-50 border border-amber-300 text-[11px] font-bold text-center text-amber-900">
                    ⚠️ วันที่เบิก ({withdrawDate}) ก่อนวันนับสต็อกของรายการนี้ ({minWithdrawDate})
                  </div>
                )}

                {isRepackaged && (
                  <div className="p-1.5 bg-emerald-50 rounded-xl border border-emerald-300 text-xs text-center text-emerald-950 shadow-2xs">
                    👉 เบิก <span className="font-mono font-black">{withdrawAmount || 0}</span> {mainUnit} → จะได้รับ <span className="font-mono font-black text-emerald-700 text-sm">{(Number(withdrawAmount || 0) * factor).toLocaleString()}</span> {counterUnit} วางพร้อมจ่ายที่เคาน์เตอร์
                  </div>
                )}
              </div>

              {/* Action Button: Single Clear Confirm Button */}
              <div className="pt-1 shrink-0">
                <button
                  type="submit"
                  disabled={submitting || !withdrawAmount || numericWithdraw <= 0 || isOutOfStock || isExceeding || isBeforeCountDate || isDisallowedDay}
                  className="w-full py-3.5 px-3 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-xl font-extrabold text-sm sm:text-base leading-snug shadow-md active:scale-98 transition-all cursor-pointer flex items-center justify-center space-x-2"
                >
                  <Check className="w-5 h-5 shrink-0" />
                  <span>
                    {submitting ? 'กำลังบันทึกตัดคลังยาใน...' : `ยืนยันเบิกออกไปเคาน์เตอร์ (ตัดคลังใน ${withdrawAmount ? `${withdrawAmount} ${mainUnit}` : ''})`}
                  </span>
                </button>
              </div>
            </form>
          </div>
          );
        })() : (
          
          /* 3. Initial Scan Screen (Works smoothly on both iPhone & Android) */
          <div className="flex-1 flex flex-col gap-3">
            {/* Guide Card */}
            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm text-center space-y-3 shrink-0">
              <div className="w-14 h-14 rounded-2xl bg-emerald-50 border-2 border-emerald-500/40 text-emerald-600 flex items-center justify-center mx-auto shadow-2xs">
                <QrCode className="w-7 h-7" />
              </div>

              <div>
                <h2 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">
                  สแกน QR Code เบิกยาคลังใน
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 max-w-xs mx-auto mt-0.5">
                  ส่องกล้องหรือถ่ายภาพป้าย QR บนชั้นยา เพื่อเปิดหน้าเบิกและตัดสต็อก
                </p>
              </div>

              {/* 2 Primary Action Buttons */}
              <div className="space-y-2 pt-1">
                {canUseLiveCamera ? (
                  <>
                    <button
                      type="button"
                      onClick={startCamera}
                      className="w-full py-3.5 px-4 bg-emerald-600 hover:bg-emerald-700 active:scale-98 text-white rounded-xl font-black text-sm sm:text-base flex items-center justify-center space-x-2 shadow-md shadow-emerald-600/20 cursor-pointer transition-all"
                    >
                      <Camera className="w-5 h-5" />
                      <span>📸 เปิดกล้องสแกน QR Code</span>
                    </button>

                    <label
                      htmlFor="mobile-qr-photo-input"
                      className="w-full py-2.5 px-4 bg-slate-800 hover:bg-slate-900 active:scale-98 text-white rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center space-x-2 cursor-pointer transition-all"
                    >
                      <Camera className="w-4 h-4 text-emerald-400" />
                      <span>📷 ถ่ายรูปป้ายยา (iPhone & Android)</span>
                    </label>
                  </>
                ) : (
                  <>
                    <label
                      htmlFor="mobile-qr-photo-input"
                      className="w-full py-3.5 px-4 bg-emerald-600 hover:bg-emerald-700 active:scale-98 text-white rounded-xl font-black text-sm sm:text-base flex items-center justify-center space-x-2 shadow-md shadow-emerald-600/20 cursor-pointer transition-all"
                    >
                      <Camera className="w-5 h-5" />
                      <span>📸 ถ่ายรูปป้าย QR เพื่อสแกน (กล้องมือถือ)</span>
                    </label>

                    <label
                      htmlFor="mobile-qr-gallery-input"
                      className="w-full py-2.5 px-4 bg-slate-800 hover:bg-slate-900 active:scale-98 text-white rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center space-x-2 cursor-pointer transition-all"
                    >
                      <Camera className="w-4 h-4 text-emerald-400" />
                      <span>🖼️ เลือกรูปป้าย QR / ถ่ายภาพ</span>
                    </label>

                    <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 leading-snug">
                      📱 <b>เคล็ดลับ iPhone:</b> แตะปุ่มเขียวด้านบนเพื่อถ่ายป้าย QR <i>หรือ</i> เปิด <b>แอปกล้องปกติของ iPhone</b> ส่องป้าย QR ที่ชั้นยาแล้วแตะแถบเหลืองก็ได้ทันที
                    </p>
                  </>
                )}
              </div>
            </div>

            {/* Quick Search Card (Supports typing + USB/Bluetooth 2D barcode scanner) */}
            <div className="bg-white rounded-2xl p-3 border border-slate-200 shadow-2xs space-y-1.5 relative shrink-0">
              <div className="text-xs sm:text-sm font-extrabold text-slate-700 flex items-center space-x-1.5">
                <Search className="w-3.5 h-3.5 text-emerald-600" />
                <span>หรือค้นหาชื่อยา / ยิงบาร์โค้ดเพื่อเบิก:</span>
              </div>
              <div className="relative">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (/JHCIS-DRUG:|\/(?:m|substock\/m|substock)\/|scan=|drug=/i.test(val)) {
                      const code = parseDrugCodeFromUrlOrText(val);
                      if (code) {
                        setCurrentDrugCode(code);
                        setSearchQuery('');
                        return;
                      }
                    }
                    setSearchQuery(val);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && searchQuery.trim()) {
                      e.preventDefault();
                      const raw = searchQuery.trim();
                      if (/JHCIS-DRUG:|\/(?:m|substock\/m|substock)\/|scan=|drug=/i.test(raw)) {
                        const code = parseDrugCodeFromUrlOrText(raw);
                        if (code) {
                          setCurrentDrugCode(code);
                          setSearchQuery('');
                          return;
                        }
                      }
                      const exact = allDrugs.find(d => String(d.drugcode).trim().toLowerCase() === raw.toLowerCase());
                      if (exact) {
                        setCurrentDrugCode(exact.drugcode);
                        setSearchQuery('');
                      } else if (filteredDrugs.length === 1) {
                        setCurrentDrugCode(filteredDrugs[0].drugcode);
                        setSearchQuery('');
                      }
                    }
                  }}
                  placeholder="พิมพ์ชื่อยา / รหัสยา หรือยิงบาร์โค้ด..."
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm font-semibold text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:border-emerald-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {filteredDrugs.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white rounded-xl border border-slate-200 shadow-xl divide-y divide-slate-100 max-h-48 overflow-y-auto">
                  {filteredDrugs.map(d => (
                    <button
                      key={d.drugcode}
                      type="button"
                      onClick={() => {
                        setCurrentDrugCode(d.drugcode);
                        setSearchQuery('');
                      }}
                      className="w-full text-left p-2.5 hover:bg-emerald-50 transition-colors flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-bold text-slate-900 truncate">{d.drugname}</div>
                        <div className="text-[11px] text-slate-500">
                          รหัส: <strong className="font-mono text-slate-700">{d.drugcode}</strong> {d.hosdrugcode && `(รพ: ${d.hosdrugcode})`}
                        </div>
                      </div>
                      <span className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-lg shrink-0">
                        เลือกเบิก &rarr;
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="p-2.5 rounded-xl bg-emerald-50/90 border border-emerald-200 text-xs text-emerald-900 shrink-0 text-center font-bold">
              💡 สามารถเปิดแอพกล้องปกติของ iPhone หรือ Android ส่องป้าย QR ที่ชั้นยาได้โดยตรง
            </div>
          </div>
        )}

      </main>

      {/* Camera Scanner Modal Overlay */}
      {showScanner && (
        <div className="fixed inset-0 z-50 bg-black/95 flex flex-col justify-between p-4 animate-fade-in overflow-hidden select-none">
          <div className="flex items-center justify-between text-white pt-2">
            <div className="flex items-center space-x-2">
              <ScanLine className="w-5 h-5 text-emerald-400 animate-pulse" />
              <span className="font-extrabold text-sm sm:text-base">ส่องกล้องที่ป้าย QR Code ยา...</span>
            </div>
            <button
              type="button"
              onClick={stopCamera}
              className="p-2 rounded-full bg-white/20 text-white hover:bg-white/30 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="relative my-auto flex items-center justify-center">
            <video
              ref={videoRef}
              className="w-full max-w-sm rounded-2xl border-2 border-emerald-400 shadow-2xl aspect-square object-cover bg-black"
              playsInline
              muted
            />
            {/* Target Reticle */}
            <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
              <div className="w-48 h-48 border-2 border-dashed border-emerald-300 rounded-xl" />
            </div>
          </div>

          <div className="text-center space-y-2 pb-4">
            {scannerError ? (
              <div className="text-xs text-amber-300 bg-amber-950/80 p-2.5 rounded-xl max-w-xs mx-auto">
                {scannerError}
              </div>
            ) : null}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-4 py-2.5 bg-white/20 hover:bg-white/30 text-white rounded-xl text-xs sm:text-sm font-bold inline-flex items-center space-x-1.5 cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              <span>หรือเลือกถ่ายรูปสแกน</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
