import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  FileSearch,
  RefreshCw,
  Download,
  Search,
  AlertOctagon,
  AlertTriangle,
  CalendarOff,
  CalendarX2,
  TrendingDown,
  PackageX,
  ArrowLeftRight,
  CheckCircle2,
  FileSpreadsheet,
  Users,
  QrCode,
  ClipboardCheck,
  FileText,
  Info,
  Loader2
} from 'lucide-react';
import { api } from '../services/api';

const CATEGORY_META = [
  {
    key: 'jhcisOutliers',
    code: 'ก.',
    label: 'คีย์จ่ายยา JHCIS ผิดปกติ',
    shortLabel: 'คีย์จ่าย JHCIS',
    desc: 'พบการลงจ่ายต่อครั้งเป็น 0/ติดลบ, ยาฉีด/ยาน้ำ/ครีม/ยาหยอด ≥ 5 หน่วย หรือยาทั่วไป ≥ 300 หน่วย ควรตรวจ visitno ใน JHCIS ว่าคีย์ผิดหรือนัดรับยาหลายเดือนจริง',
    color: 'rose',
    icon: AlertOctagon,
    badgeBg: 'bg-rose-50 border-rose-200 text-rose-800',
    activeRing: 'ring-2 ring-rose-500 border-rose-400 bg-rose-50/70'
  },
  {
    key: 'expiredWithStock',
    code: 'ข.',
    label: 'ยาหมดอายุยังมีคงเหลือ',
    shortLabel: 'หมดอายุคงเหลือ',
    desc: 'มียอดคงเหลือใน Lot ที่วันหมดอายุผ่านไปแล้ว (หรือขวดเปิดใช้ Floor Stock เกินกำหนด BUD) ควรตรวจสอบของจริงในคลังและบันทึกตัดจำหน่าย',
    color: 'red',
    icon: CalendarX2,
    badgeBg: 'bg-red-50 border-red-200 text-red-800',
    activeRing: 'ring-2 ring-red-500 border-red-400 bg-red-50/70'
  },
  {
    key: 'missingExpiry',
    code: 'ค.',
    label: 'คงเหลือแต่ไม่ระบุวันหมดอายุ',
    shortLabel: 'ไม่ระบุ Exp',
    desc: 'มี Lot ยาคงเหลือในคลังแต่ยังไม่ได้กรอกวันหมดอายุ (Exp) เช่น LOT-BF69 แนะนำให้เติมวันหมดอายุในเมนูตรวจนับสต็อกยกมาเพื่อให้ระบบ FEFO เรียงลำดับได้ถูกต้อง',
    color: 'amber',
    icon: CalendarOff,
    badgeBg: 'bg-amber-50 border-amber-200 text-amber-800',
    activeRing: 'ring-2 ring-amber-500 border-amber-400 bg-amber-50/70'
  },
  {
    key: 'dispensedExceedsStock',
    code: 'ง.',
    label: 'จ่าย JHCIS เกินยอดยกมา + รับเข้า',
    shortLabel: 'จ่ายเกินสต็อก',
    desc: 'ยอดจ่ายใน JHCIS ช่วงที่เลือกมากกว่ายอดยกมา + ใบรับเข้า (ไม่รวม Floor Stock) สาเหตุที่พบบ่อยคือยังนำเข้าใบรับยาไม่ครบ หรือมียาเก่าค้างหน้าเคาน์เตอร์ก่อนเริ่มเบิกคลังใน',
    color: 'orange',
    icon: TrendingDown,
    badgeBg: 'bg-orange-50 border-orange-200 text-orange-800',
    activeRing: 'ring-2 ring-orange-500 border-orange-400 bg-orange-50/70'
  },
  {
    key: 'dispensedNoStock',
    code: 'จ.',
    label: 'จ่าย JHCIS แต่ยังไม่มีสต็อก',
    shortLabel: 'จ่ายไม่มีสต็อก',
    desc: 'มีการบันทึกจ่ายยา/เวชภัณฑ์ใน JHCIS แต่ยังไม่มียอดยกมาและยังไม่มีใบรับเข้า อาจเป็นยาโครงการรับฝาก หรือรายการที่ยังไม่เคยนับยอดยกมา / ยังไม่ผูกชื่อใน Excel ใบรับยา',
    color: 'indigo',
    icon: PackageX,
    badgeBg: 'bg-indigo-50 border-indigo-200 text-indigo-800',
    activeRing: 'ring-2 ring-indigo-500 border-indigo-400 bg-indigo-50/70'
  },
  {
    key: 'substockAnomalies',
    code: 'ฉ.',
    label: 'คลังใน/เคาน์เตอร์ติดลบ หรือวันเบิก',
    shortLabel: 'คลังใน/วันเบิก',
    desc: 'ตรวจพบยอดคลังยาในติดลบ, เคาน์เตอร์ติดลบ, มีจ่ายยาใน JHCIS วันเดียวกับวันเบิกครั้งแรก (เสี่ยงหักยาเก่า) หรือมีใบรับ/ใบเบิกก่อนวันที่ตรวจนับ',
    color: 'purple',
    icon: ArrowLeftRight,
    badgeBg: 'bg-purple-50 border-purple-200 text-purple-800',
    activeRing: 'ring-2 ring-purple-500 border-purple-400 bg-purple-50/70'
  }
];

function formatThaiDate(iso) {
  if (!iso || iso === '-') return '-';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(iso);
  const y = Number(m[1]) + 543;
  return `${m[3]}/${m[2]}/${y}`;
}

export default function StockAuditView({
  onOpenStockCard,
  onOpenPatientDispense,
  onOpenSubstockQr,
  onNavigateToCount,
  onNavigateToImport
}) {
  const [audit, setAudit] = useState(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [drugTypeFilter, setDrugTypeFilter] = useState('all');
  const [activeCategory, setActiveCategory] = useState('all');
  const [search, setSearch] = useState('');

  const loadAudit = useCallback(async (overrideParams = null) => {
    setLoading(true);
    setError('');
    try {
      const params = overrideParams || {
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
        drugTypeFilter
      };
      const res = await api.getStockHealthAudit(params);
      if (res.success && res.data) {
        setAudit(res.data);
        if (!startDate && res.data.dateRange?.startDate) {
          setStartDate(res.data.dateRange.startDate);
        }
        if (!endDate && res.data.dateRange?.endDate) {
          setEndDate(res.data.dateRange.endDate);
        }
      } else {
        setError(res.message || 'ไม่สามารถตรวจสอบข้อมูลสต็อกได้');
      }
    } catch (e) {
      setError(e.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์');
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, drugTypeFilter]);

  useEffect(() => {
    loadAudit({
      ...(startDate ? { startDate } : {}),
      ...(endDate ? { endDate } : {}),
      drugTypeFilter
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drugTypeFilter]);

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      const res = await api.downloadStockHealthAuditExcel({
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
        drugTypeFilter
      });
      if (!res.success) {
        setError(res.message || 'ส่งออกไฟล์ Excel ไม่สำเร็จ');
      }
    } finally {
      setExporting(false);
    }
  };

  const dateRangeObj = useMemo(() => {
    return audit?.dateRange || (startDate && endDate ? { startDate, endDate } : null);
  }, [audit, startDate, endDate]);

  const filterRows = useCallback((rows = []) => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(r =>
      String(r.drugcode || '').toLowerCase().includes(q) ||
      String(r.drugname || '').toLowerCase().includes(q) ||
      String(r.lotno || '').toLowerCase().includes(q) ||
      String(r.visitno || '').toLowerCase().includes(q) ||
      String(r.reason || '').toLowerCase().includes(q) ||
      String(r.title || '').toLowerCase().includes(q) ||
      String(r.detail || '').toLowerCase().includes(q)
    );
  }, [search]);

  const categoriesToRender = useMemo(() => {
    if (activeCategory === 'all') return CATEGORY_META;
    return CATEGORY_META.filter(c => c.key === activeCategory);
  }, [activeCategory]);

  const renderRowActions = (drugcode, drugname, catKey) => (
    <div className="flex flex-wrap items-center justify-end gap-1">
      {onOpenStockCard && (
        <button
          type="button"
          onClick={() => onOpenStockCard(drugcode, dateRangeObj)}
          className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-emerald-100 text-slate-700 hover:text-emerald-800 text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer"
          title="เปิดบัญชีคุมยา (Stock Card)"
        >
          <FileText className="w-3 h-3" />
          <span>Card</span>
        </button>
      )}
      {onOpenPatientDispense && (catKey === 'jhcisOutliers' || catKey === 'dispensedExceedsStock' || catKey === 'dispensedNoStock' || catKey === 'substockAnomalies') && (
        <button
          type="button"
          onClick={() => onOpenPatientDispense(drugcode, drugname, dateRangeObj)}
          className="px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer"
          title="ดูประวัติการจ่ายยาให้ผู้ป่วยใน JHCIS"
        >
          <Users className="w-3 h-3" />
          <span>คนไข้</span>
        </button>
      )}
      {onOpenSubstockQr && (catKey === 'substockAnomalies' || catKey === 'expiredWithStock') && (
        <button
          type="button"
          onClick={() => onOpenSubstockQr(drugcode)}
          className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer"
          title="เปิดหน้าเบิกยาคลังใน (QR)"
        >
          <QrCode className="w-3 h-3" />
          <span>เบิก</span>
        </button>
      )}
      {onNavigateToCount && (catKey === 'missingExpiry' || catKey === 'dispensedNoStock') && (
        <button
          type="button"
          onClick={onNavigateToCount}
          className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer"
          title="ไปเมนูตรวจนับสต็อกยกมา"
        >
          <ClipboardCheck className="w-3 h-3" />
          <span>นับยอด</span>
        </button>
      )}
      {onNavigateToImport && (catKey === 'dispensedExceedsStock' || catKey === 'dispensedNoStock') && (
        <button
          type="button"
          onClick={onNavigateToImport}
          className="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer"
          title="ไปเมนูนำเข้าใบรับยา"
        >
          <FileSpreadsheet className="w-3 h-3" />
          <span>รับยา</span>
        </button>
      )}
    </div>
  );

  const renderCategoryTable = (meta, rows) => {
    if (rows.length === 0) {
      return (
        <div className="px-5 py-7 flex flex-col items-center justify-center text-center bg-emerald-50/30">
          <CheckCircle2 className="w-8 h-8 text-emerald-500 mb-1.5" />
          <div className="text-sm font-bold text-emerald-800">ไม่พบความผิดปกติในหมวดนี้</div>
          <div className="text-xs text-slate-500 mt-0.5">
            {search.trim() ? 'ไม่มีรายการที่ตรงกับคำค้นหา' : 'ข้อมูลรายการยาในหมวดนี้สัมพันธ์กันเป็นปกติ'}
          </div>
        </div>
      );
    }

    if (meta.key === 'jhcisOutliers') {
      return (
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-600 text-left border-b border-slate-200">
                <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">ระดับ</th>
                <th className="px-3.5 py-2.5 font-bold">รหัส / ชื่อยา</th>
                <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">วันที่ / Visit</th>
                <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">จำนวนจ่าย</th>
                <th className="px-3.5 py-2.5 font-bold">สาเหตุที่ควรตรวจ</th>
                <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r, i) => (
                <tr key={`${r.drugcode}-${r.visitno}-${i}`} className="hover:bg-slate-50/80 transition-colors">
                  <td className="px-3.5 py-2.5 whitespace-nowrap">
                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                      r.severity === 'critical'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}>
                      {r.severity === 'critical' ? 'สำคัญมาก' : 'ควรตรวจ'}
                    </span>
                  </td>
                  <td className="px-3.5 py-2.5 min-w-[200px]">
                    <div className="font-bold text-slate-900">{r.drugname}</div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      รหัส {r.drugcode} • {r.drugtypeShortName}
                    </div>
                  </td>
                  <td className="px-3.5 py-2.5 whitespace-nowrap tabular-nums">
                    <div className="font-semibold text-slate-800">{formatThaiDate(r.visitdate)}</div>
                    <div className="text-[11px] text-slate-500">VN: {r.visitno}</div>
                  </td>
                  <td className="px-3.5 py-2.5 text-right whitespace-nowrap tabular-nums">
                    <span className="font-extrabold text-rose-700">{r.unit.toLocaleString()}</span>{' '}
                    <span className="text-slate-500 text-[11px]">{r.drugunit}</span>
                  </td>
                  <td className="px-3.5 py-2.5 text-slate-700 text-xs">{r.reason}</td>
                  <td className="px-3.5 py-2.5 whitespace-nowrap">{renderRowActions(r.drugcode, r.drugname, meta.key)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    if (meta.key === 'expiredWithStock') {
      return (
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-600 text-left border-b border-slate-200">
                <th className="px-3.5 py-2.5 font-bold">รหัส / ชื่อยา</th>
                <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">เลข Lot</th>
                <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">วันหมดอายุ / BUD</th>
                <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">เลยกำหนด</th>
                <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">คงเหลือ</th>
                <th className="px-3.5 py-2.5 font-bold">แหล่งที่มา</th>
                <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r, i) => (
                <tr key={`${r.drugcode}-${r.lotno}-${i}`} className="hover:bg-red-50/40 transition-colors">
                  <td className="px-3.5 py-2.5 min-w-[200px]">
                    <div className="font-bold text-slate-900">{r.drugname}</div>
                    <div className="text-[11px] text-slate-500 tabular-nums">รหัส {r.drugcode} • {r.drugtypeShortName}</div>
                  </td>
                  <td className="px-3.5 py-2.5 whitespace-nowrap font-semibold text-slate-800">{r.lotno}</td>
                  <td className="px-3.5 py-2.5 whitespace-nowrap tabular-nums font-bold text-red-700">{formatThaiDate(r.dateexpire)}</td>
                  <td className="px-3.5 py-2.5 text-right whitespace-nowrap tabular-nums">
                    <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-800 text-[11px] font-bold">
                      {r.overdueDays.toLocaleString()} วัน
                    </span>
                  </td>
                  <td className="px-3.5 py-2.5 text-right whitespace-nowrap tabular-nums">
                    <span className="font-extrabold text-slate-900">{r.remaining.toLocaleString()}</span>{' '}
                    <span className="text-slate-500 text-[11px]">{r.unit}</span>
                  </td>
                  <td className="px-3.5 py-2.5 text-xs text-slate-600">{r.source}</td>
                  <td className="px-3.5 py-2.5 whitespace-nowrap">{renderRowActions(r.drugcode, r.drugname, meta.key)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    if (meta.key === 'missingExpiry') {
      return (
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-600 text-left border-b border-slate-200">
                <th className="px-3.5 py-2.5 font-bold">รหัส / ชื่อยา</th>
                <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">เลข Lot</th>
                <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">คงเหลือคลังใน</th>
                <th className="px-3.5 py-2.5 font-bold">แหล่งที่มา</th>
                <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r, i) => (
                <tr key={`${r.drugcode}-${r.lotno}-${i}`} className="hover:bg-amber-50/40 transition-colors">
                  <td className="px-3.5 py-2.5 min-w-[220px]">
                    <div className="font-bold text-slate-900">{r.drugname}</div>
                    <div className="text-[11px] text-slate-500 tabular-nums">รหัส {r.drugcode} • {r.drugtypeShortName}</div>
                  </td>
                  <td className="px-3.5 py-2.5 whitespace-nowrap">
                    <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold">
                      {r.lotno}
                    </span>
                  </td>
                  <td className="px-3.5 py-2.5 text-right whitespace-nowrap tabular-nums">
                    <span className="font-extrabold text-slate-900">{r.remaining.toLocaleString()}</span>{' '}
                    <span className="text-slate-500 text-[11px]">{r.unit}</span>
                  </td>
                  <td className="px-3.5 py-2.5 text-xs text-slate-600">{r.source}</td>
                  <td className="px-3.5 py-2.5 whitespace-nowrap">{renderRowActions(r.drugcode, r.drugname, meta.key)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    if (meta.key === 'dispensedExceedsStock') {
      return (
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-600 text-left border-b border-slate-200">
                <th className="px-3.5 py-2.5 font-bold">รหัส / ชื่อยา</th>
                <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">ยกมา + รับเข้า</th>
                <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">รวมมีในระบบ</th>
                <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">จ่าย JHCIS</th>
                <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">ส่วนต่าง</th>
                <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.drugcode} className="hover:bg-orange-50/40 transition-colors">
                  <td className="px-3.5 py-2.5 min-w-[220px]">
                    <div className="font-bold text-slate-900">{r.drugname}</div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      รหัส {r.drugcode} • {r.drugtypeShortName}
                      {r.conversionFactor > 1 ? ` • อัตราแปลง ×${r.conversionFactor}` : ''}
                    </div>
                  </td>
                  <td className="px-3.5 py-2.5 text-right whitespace-nowrap tabular-nums text-slate-700">
                    {r.broughtForward.toLocaleString()} + {r.totalReceived.toLocaleString()}{' '}
                    <span className="text-[11px] text-slate-500">{r.mainStoreUnit}</span>
                  </td>
                  <td className="px-3.5 py-2.5 text-right whitespace-nowrap tabular-nums font-semibold text-slate-800">
                    {r.totalAvailable.toLocaleString()}{' '}
                    <span className="text-[11px] text-slate-500">{r.counterUnit}</span>
                  </td>
                  <td className="px-3.5 py-2.5 text-right whitespace-nowrap tabular-nums font-bold text-slate-900">
                    {r.totalDispensed.toLocaleString()}{' '}
                    <span className="text-[11px] text-slate-500">{r.counterUnit}</span>
                  </td>
                  <td className="px-3.5 py-2.5 text-right whitespace-nowrap tabular-nums">
                    <span className="px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 text-xs font-extrabold">
                      {r.shortage.toLocaleString()}
                    </span>
                  </td>
                  <td className="px-3.5 py-2.5 whitespace-nowrap">{renderRowActions(r.drugcode, r.drugname, meta.key)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    if (meta.key === 'dispensedNoStock') {
      return (
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-600 text-left border-b border-slate-200">
                <th className="px-3.5 py-2.5 font-bold">รหัส / ชื่อยา</th>
                <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">ประเภท</th>
                <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">จ่าย JHCIS รวม</th>
                <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">จ่ายล่าสุด</th>
                <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.drugcode} className="hover:bg-indigo-50/40 transition-colors">
                  <td className="px-3.5 py-2.5 min-w-[240px]">
                    <div className="font-bold text-slate-900">{r.drugname}</div>
                    <div className="text-[11px] text-slate-500 tabular-nums">รหัส {r.drugcode}</div>
                  </td>
                  <td className="px-3.5 py-2.5 whitespace-nowrap">
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-semibold">
                      {r.drugtypeShortName}
                    </span>
                  </td>
                  <td className="px-3.5 py-2.5 text-right whitespace-nowrap tabular-nums">
                    <span className="font-extrabold text-indigo-700">{r.totalDispensed.toLocaleString()}</span>{' '}
                    <span className="text-[11px] text-slate-500">{r.unit}</span>
                  </td>
                  <td className="px-3.5 py-2.5 whitespace-nowrap tabular-nums text-xs text-slate-600">
                    {formatThaiDate(r.lastDispenseDate)}
                  </td>
                  <td className="px-3.5 py-2.5 whitespace-nowrap">{renderRowActions(r.drugcode, r.drugname, meta.key)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    // substockAnomalies
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-xs sm:text-sm">
          <thead>
            <tr className="bg-slate-50 text-slate-600 text-left border-b border-slate-200">
              <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">ระดับ</th>
              <th className="px-3.5 py-2.5 font-bold">รหัส / ชื่อยา</th>
              <th className="px-3.5 py-2.5 font-bold whitespace-nowrap">ประเด็น</th>
              <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">คลังใน / เคาน์เตอร์</th>
              <th className="px-3.5 py-2.5 font-bold">รายละเอียด</th>
              <th className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">จัดการ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r, i) => (
              <tr key={`${r.drugcode}-${r.anomalyType}-${i}`} className="hover:bg-purple-50/40 transition-colors">
                <td className="px-3.5 py-2.5 whitespace-nowrap">
                  <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                    r.severity === 'critical'
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}>
                    {r.severity === 'critical' ? 'สำคัญมาก' : 'ควรตรวจ'}
                  </span>
                </td>
                <td className="px-3.5 py-2.5 min-w-[200px]">
                  <div className="font-bold text-slate-900">{r.drugname}</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">รหัส {r.drugcode} • {r.drugtypeShortName}</div>
                </td>
                <td className="px-3.5 py-2.5 whitespace-nowrap font-bold text-purple-800 text-xs">{r.title}</td>
                <td className="px-3.5 py-2.5 text-right whitespace-nowrap tabular-nums text-xs">
                  <span className={r.mainStoreBalance < 0 ? 'text-rose-700 font-extrabold' : 'text-emerald-700 font-bold'}>
                    {r.mainStoreBalance.toLocaleString()}
                  </span>
                  <span className="text-slate-400"> / </span>
                  <span className={r.counterBalance < 0 ? 'text-rose-700 font-extrabold' : 'text-blue-700 font-bold'}>
                    {r.counterBalance.toLocaleString()}
                  </span>
                </td>
                <td className="px-3.5 py-2.5 text-xs text-slate-700 min-w-[220px]">{r.detail}</td>
                <td className="px-3.5 py-2.5 whitespace-nowrap">{renderRowActions(r.drugcode, r.drugname, meta.key)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  const totalIssues = audit?.summary?.totalIssues || 0;
  const criticalCount = audit?.summary?.criticalCount || 0;

  return (
    <div className="max-w-[1440px] mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4">
      {/* Header Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-emerald-700 via-teal-700 to-slate-800 text-white p-4 sm:p-5 shadow-md">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <FileSearch className="w-6 h-6 text-emerald-100" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-black tracking-tight">
                ตรวจสอบความผิดปกติสต็อก & ข้อมูล JHCIS
              </h1>
              <p className="text-xs sm:text-sm text-emerald-100/90 mt-0.5">
                สแกนหาข้อผิดพลาดจากการบันทึกข้อมูลจริงทั้งระบบ (คีย์จ่ายผิด, ยาหมดอายุ, ไม่ระบุวันหมดอายุ, จ่ายเกินสต็อก, จ่ายไม่มีสต็อก และวันเบิกคลังใน)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => loadAudit()}
              disabled={loading}
              className="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              <span>สแกนใหม่</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={exporting || loading}
              className="px-3.5 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-900 text-xs sm:text-sm font-extrabold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer disabled:opacity-60"
            >
              {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              <span>ส่งออก Excel (.xlsx)</span>
            </button>
          </div>
        </div>

        {/* Summary Strip */}
        {audit && (
          <div className="mt-4 pt-3 border-t border-white/15 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-emerald-50 tabular-nums">
            <span>
              รายการยาที่ตรวจ: <strong className="text-white">{audit.totalActiveDrugs?.toLocaleString()}</strong> รายการ (เฉพาะ 1:ใช้ยา)
            </span>
            <span>
              ช่วงวันที่: <strong className="text-white">{formatThaiDate(audit.dateRange?.startDate)} – {formatThaiDate(audit.dateRange?.endDate)}</strong>
            </span>
            <span>
              พบประเด็นทั้งหมด: <strong className="text-amber-300">{totalIssues.toLocaleString()}</strong> รายการ
              {criticalCount > 0 && (
                <span className="ml-1.5 px-2 py-0.5 rounded-full bg-rose-500 text-white font-bold">
                  สำคัญมาก {criticalCount.toLocaleString()}
                </span>
              )}
            </span>
            <span className="ml-auto text-emerald-200/80 text-[11px]">
              ตรวจล่าสุด: {new Date(audit.generatedAt).toLocaleString('th-TH')}
            </span>
          </div>
        )}
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label className="text-[11px] font-bold text-slate-500">ตั้งแต่วันที่</label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs sm:text-sm font-medium text-slate-800 focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-[11px] font-bold text-slate-500">ถึงวันที่</label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs sm:text-sm font-medium text-slate-800 focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-[11px] font-bold text-slate-500">กลุ่มเวชภัณฑ์</label>
          <select
            value={drugTypeFilter}
            onChange={(e) => setDrugTypeFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs sm:text-sm font-semibold text-slate-800 bg-white focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none"
          >
            <option value="all">ทุกกลุ่มเวชภัณฑ์</option>
            <option value="01">ยาแผนปัจจุบัน (01)</option>
            <option value="10">ยาสมุนไพร (10)</option>
            <option value="03,11">เวชภัณฑ์มิใช่ยา (03, 11)</option>
          </select>
        </div>
        <button
          type="button"
          onClick={() => loadAudit()}
          disabled={loading}
          className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold cursor-pointer transition-colors disabled:opacity-60 h-[36px]"
        >
          ค้นหาตามช่วงวันที่
        </button>

        <div className="flex-1 min-w-[200px] flex flex-col gap-1">
          <label className="text-[11px] font-bold text-slate-500">กรองชื่อยา / รหัส / Lot / Visit</label>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="พิมพ์คำค้นหา..."
              className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-slate-300 text-xs sm:text-sm text-slate-800 focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none"
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-800 font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 6 KPI Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
        {CATEGORY_META.map((meta) => {
          const Icon = meta.icon;
          const count = audit?.summary?.counts?.[meta.key] ?? 0;
          const isSelected = activeCategory === meta.key;
          return (
            <button
              key={meta.key}
              type="button"
              onClick={() => setActiveCategory(isSelected ? 'all' : meta.key)}
              className={`text-left rounded-2xl p-3 border transition-all cursor-pointer bg-white hover:shadow-sm ${
                isSelected ? meta.activeRing : 'border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className={`text-[11px] font-extrabold px-1.5 py-0.5 rounded border ${meta.badgeBg}`}>
                  {meta.code} {meta.shortLabel}
                </span>
                <Icon className={`w-4 h-4 shrink-0 ${count > 0 ? 'text-slate-700' : 'text-emerald-500'}`} />
              </div>
              <div className={`text-2xl font-black mt-2 tabular-nums ${count > 0 ? 'text-slate-900' : 'text-emerald-600'}`}>
                {loading && !audit ? '—' : count.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                {count > 0 ? 'คลิกเพื่อดูเฉพาะหมวดนี้' : 'ปกติ'}
              </div>
            </button>
          );
        })}
      </div>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setActiveCategory('all')}
          className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
            activeCategory === 'all'
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
          }`}
        >
          แสดงทุกหมวด ({totalIssues.toLocaleString()})
        </button>
        {CATEGORY_META.map((meta) => {
          const count = audit?.summary?.counts?.[meta.key] ?? 0;
          return (
            <button
              key={meta.key}
              type="button"
              onClick={() => setActiveCategory(meta.key)}
              className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
                activeCategory === meta.key
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {meta.code} {meta.shortLabel} ({count.toLocaleString()})
            </button>
          );
        })}
      </div>

      {/* Loading Skeleton */}
      {loading && !audit ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center justify-center text-slate-500">
          <Loader2 className="w-8 h-8 animate-spin text-emerald-600 mb-2" />
          <div className="text-sm font-bold">กำลังสแกนตรวจสอบรายการยาและฐานข้อมูล JHCIS ทั้งระบบ...</div>
        </div>
      ) : (
        <div className="space-y-4">
          {categoriesToRender.map((meta) => {
            const Icon = meta.icon;
            const rawRows = audit?.categories?.[meta.key] || [];
            const filteredRows = filterRows(rawRows);
            return (
              <section key={meta.key} className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${meta.badgeBg}`}>
                      <Icon className="w-4.5 h-4.5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-sm sm:text-base font-black text-slate-900">
                          {meta.code} {meta.label}
                        </h2>
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold tabular-nums border ${
                          filteredRows.length > 0 ? meta.badgeBg : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        }`}>
                          {filteredRows.length.toLocaleString()} รายการ
                          {filteredRows.length !== rawRows.length && ` (จาก ${rawRows.length.toLocaleString()})`}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5 flex items-start gap-1">
                        <Info className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        <span>{meta.desc}</span>
                      </p>
                    </div>
                  </div>
                </div>
                {renderCategoryTable(meta, filteredRows)}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
