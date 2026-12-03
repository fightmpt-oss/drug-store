// Dedicated Thermal Sticker & A4 Grid Print Engine for JHCIS Drug Store
// รองรับสติกเกอร์ความร้อน 50x25 มม. (แนวนอน), 25x50 มม. (แนวตั้ง) และกระดาษ A4

export const LABEL_PRESETS = [
  {
    id: 'thermal_50x25',
    label: 'สติกเกอร์ความร้อน 50 × 25 มม. (แนวนอน — แนะนำ)',
    shortLabel: '50 × 25 มม. (แนวนอน)',
    widthMm: 50,
    heightMm: 25,
    isThermal: true
  },
  {
    id: 'thermal_25x50',
    label: 'สติกเกอร์ความร้อน 25 × 50 มม. (แนวตั้ง)',
    shortLabel: '25 × 50 มม. (แนวตั้ง)',
    widthMm: 25,
    heightMm: 50,
    isThermal: true
  },
  {
    id: 'a4_grid',
    label: 'กระดาษ A4 (เรียง 3 คอลัมน์)',
    shortLabel: 'A4 (3 คอลัมน์)',
    widthMm: 210,
    heightMm: 297,
    isThermal: false
  }
];

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderStickerCardHtml(item, presetId) {
  const code = String(item.drugcode || '').trim();
  const name = String(item.drugname || code).trim();
  const hosCode = String(item.hosdrugcode || '').trim();
  const unit = String(item.mainStoreUnit || item.drugunit || 'หน่วย').trim();
  const factor = Number(item.conversionFactor) || 1;
  const counterUnit = String(item.counterUnit || '').trim();
  const qrDataUrl = item.qrDataUrl || '';

  const isLongCode = code.length > 10;
  const isLongName = name.length > 28;
  const dualUnitText = factor > 1
    ? `1 ${unit} = ${factor} ${counterUnit || 'หน่วยย่อย'}`
    : `หน่วย: ${unit}`;

  if (presetId === 'thermal_25x50') {
    return `
      <div class="sticker sticker-25x50">
        <div class="qr-box-25x50">
          ${qrDataUrl ? `<img src="${escapeHtml(qrDataUrl)}" alt="${escapeHtml(code)}" />` : ''}
        </div>
        <div class="info-25x50">
          <div class="code-badge ${isLongCode ? 'code-long' : ''}">JHCIS: ${escapeHtml(code)}</div>
          <div class="drug-name-25x50 ${isLongName ? 'name-sm' : ''}">${escapeHtml(name)}</div>
        </div>
        <div class="meta-25x50">
          <div class="unit-line">${escapeHtml(dualUnitText)}</div>
          ${hosCode ? `<div class="hos-line">รพ.: ${escapeHtml(hosCode)}</div>` : ''}
        </div>
      </div>
    `;
  }

  if (presetId === 'thermal_50x25') {
    return `
      <div class="sticker sticker-50x25">
        <div class="qr-box-50x25">
          ${qrDataUrl ? `<img src="${escapeHtml(qrDataUrl)}" alt="${escapeHtml(code)}" />` : ''}
        </div>
        <div class="info-50x25">
          <div class="code-row">
            <span class="code-badge ${isLongCode ? 'code-long' : ''}">JHCIS: ${escapeHtml(code)}</span>
          </div>
          <div class="drug-name-50x25 ${isLongName ? 'name-sm' : ''}">${escapeHtml(name)}</div>
          <div class="meta-50x25">
            <span class="unit-line">${escapeHtml(dualUnitText)}</span>
            ${hosCode ? `<span class="hos-line">รพ.${escapeHtml(hosCode)}</span>` : ''}
          </div>
        </div>
      </div>
    `;
  }

  // A4 3-column grid fallback
  return `
    <div class="sticker sticker-a4">
      <div class="qr-box-a4">
        ${qrDataUrl ? `<img src="${escapeHtml(qrDataUrl)}" alt="${escapeHtml(code)}" />` : ''}
      </div>
      <div class="info-a4">
        <div class="code-row">
          <span class="code-badge ${isLongCode ? 'code-long' : ''}">JHCIS: ${escapeHtml(code)}</span>
          ${hosCode ? `<span class="hos-pill">รพ.: ${escapeHtml(hosCode)}</span>` : ''}
        </div>
        <div class="drug-name-a4">${escapeHtml(name)}</div>
        <div class="meta-a4">
          <span>คลังใน: <strong>${Number(item.mainStoreBalance || 0).toLocaleString()}</strong> ${escapeHtml(unit)}</span>
          ${factor > 1 ? `<span class="conv-pill">${escapeHtml(dualUnitText)}</span>` : ''}
        </div>
      </div>
    </div>
  `;
}

export function buildStickerPrintHtml(items, { presetId = 'thermal_50x25', copies = 1 } = {}) {
  const safeCopies = Math.max(1, Math.min(20, Number(copies) || 1));
  const list = Array.isArray(items) ? items : [];
  const expanded = [];
  for (const item of list) {
    for (let i = 0; i < safeCopies; i += 1) {
      expanded.push(item);
    }
  }

  const origin = typeof window !== 'undefined' && window.location ? window.location.origin : '';
  const pageRule =
    presetId === 'thermal_25x50'
      ? '@page { size: 25mm 50mm; margin: 0 !important; }'
      : presetId === 'thermal_50x25'
      ? '@page { size: 50mm 25mm; margin: 0 !important; }'
      : '@page { size: A4 portrait; margin: 8mm; }';

  const cardsHtml = expanded.map((it) => renderStickerCardHtml(it, presetId)).join('\n');

  const bodyContent = presetId === 'a4_grid'
    ? `<div class="a4-grid">${cardsHtml}</div>`
    : cardsHtml;

  return `<!doctype html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>พิมพ์สติกเกอร์ QR คลังยา</title>
  <style>
    @font-face {
      font-family: 'Noto Sans Thai';
      font-style: normal;
      font-weight: 100 900;
      font-display: swap;
      src: url('${origin}/fonts/noto-sans-thai-variable-thai.woff2') format('woff2');
      unicode-range: U+02D7, U+0303, U+0331, U+0E01-0E5B, U+200C-200D, U+25CC;
    }
    @font-face {
      font-family: 'Noto Sans Thai';
      font-style: normal;
      font-weight: 100 900;
      font-display: swap;
      src: url('${origin}/fonts/noto-sans-thai-variable-latin.woff2') format('woff2');
      unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
    }

    ${pageRule}

    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }

    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff;
      color: #000000;
      font-family: 'Noto Sans Thai', 'Tahoma', sans-serif;
      font-variant-numeric: tabular-nums;
    }

    /* ============ 50 x 25 mm Landscape Thermal Sticker ============ */
    .sticker-50x25 {
      width: 50mm;
      height: 25mm;
      padding: 1.4mm 1.8mm;
      display: flex;
      align-items: center;
      gap: 1.8mm;
      overflow: hidden;
      page-break-after: always;
      break-after: page;
    }
    .sticker-50x25:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .qr-box-50x25 {
      width: 20.5mm;
      height: 20.5mm;
      flex: 0 0 20.5mm;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .qr-box-50x25 img {
      width: 20.5mm;
      height: 20.5mm;
      display: block;
      image-rendering: pixelated;
    }
    .info-50x25 {
      flex: 1 1 auto;
      min-width: 0;
      height: 100%;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 0.7mm;
      overflow: hidden;
    }
    .code-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 1mm;
    }
    .code-badge {
      display: inline-block;
      background: #000000;
      color: #ffffff;
      font-size: 7.2pt;
      font-weight: 800;
      line-height: 1.15;
      padding: 0.4mm 1.2mm;
      border-radius: 0.8mm;
      max-width: 100%;
    }
    .code-badge.code-long {
      font-size: 5.5pt;
      word-break: break-all;
      line-height: 1.08;
    }
    .drug-name-50x25 {
      font-size: 8.5pt;
      font-weight: 800;
      line-height: 1.16;
      color: #000000;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      word-break: break-word;
    }
    .drug-name-50x25.name-sm {
      font-size: 7.4pt;
      line-height: 1.12;
    }
    .meta-50x25 {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 1mm;
      font-size: 6.5pt;
      font-weight: 700;
      color: #000000;
      line-height: 1.15;
      white-space: nowrap;
      overflow: hidden;
    }
    .meta-50x25 .unit-line {
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .meta-50x25 .hos-line {
      border: 0.25mm solid #000000;
      padding: 0 0.9mm;
      border-radius: 0.6mm;
      font-size: 6pt;
      flex-shrink: 0;
    }

    /* ============ 25 x 50 mm Portrait Thermal Sticker ============ */
    .sticker-25x50 {
      width: 25mm;
      height: 50mm;
      padding: 1.6mm 1.4mm;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: space-between;
      text-align: center;
      overflow: hidden;
      page-break-after: always;
      break-after: page;
    }
    .sticker-25x50:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .qr-box-25x50 {
      width: 20.5mm;
      height: 20.5mm;
      flex: 0 0 20.5mm;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .qr-box-25x50 img {
      width: 20.5mm;
      height: 20.5mm;
      display: block;
      image-rendering: pixelated;
    }
    .info-25x50 {
      width: 100%;
      flex: 1 1 auto;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 0.8mm;
      overflow: hidden;
      padding: 0.6mm 0;
    }
    .drug-name-25x50 {
      font-size: 7.8pt;
      font-weight: 800;
      line-height: 1.14;
      color: #000000;
      display: -webkit-box;
      -webkit-line-clamp: 3;
      -webkit-box-orient: vertical;
      overflow: hidden;
      word-break: break-word;
    }
    .drug-name-25x50.name-sm {
      font-size: 6.9pt;
    }
    .meta-25x50 {
      width: 100%;
      border-top: 0.2mm dashed #000000;
      padding-top: 0.7mm;
      font-size: 6.2pt;
      font-weight: 700;
      line-height: 1.15;
    }

    /* ============ A4 3-Column Grid ============ */
    .a4-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 3mm;
    }
    .sticker-a4 {
      border: 0.3mm solid #94a3b8;
      border-radius: 2mm;
      padding: 2.5mm;
      display: flex;
      align-items: center;
      gap: 2.5mm;
      break-inside: avoid;
      page-break-inside: avoid;
      background: #ffffff;
    }
    .qr-box-a4 {
      width: 19mm;
      height: 19mm;
      flex: 0 0 19mm;
    }
    .qr-box-a4 img {
      width: 19mm;
      height: 19mm;
      display: block;
      image-rendering: pixelated;
    }
    .info-a4 {
      flex: 1;
      min-width: 0;
    }
    .hos-pill {
      font-size: 6.5pt;
      font-weight: 700;
      border: 0.25mm solid #64748b;
      padding: 0.2mm 1mm;
      border-radius: 0.8mm;
    }
    .drug-name-a4 {
      font-size: 8.5pt;
      font-weight: 800;
      line-height: 1.2;
      margin-top: 0.8mm;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .meta-a4 {
      margin-top: 0.8mm;
      font-size: 7pt;
      color: #334155;
      display: flex;
      flex-wrap: wrap;
      gap: 1mm;
    }
    .conv-pill {
      background: #fef3c7;
      border: 0.2mm solid #f59e0b;
      padding: 0 1mm;
      border-radius: 0.8mm;
      font-weight: 700;
    }
  </style>
</head>
<body>
  ${bodyContent}
</body>
</html>`;
}

export function printDrugStickers(items, { presetId = 'thermal_50x25', copies = 1 } = {}) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (list.length === 0) return false;

  const html = buildStickerPrintHtml(list, { presetId, copies });

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  document.body.appendChild(iframe);

  const cleanup = () => {
    try {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    } catch (e) {}
  };

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    cleanup();
    return false;
  }

  doc.open();
  doc.write(html);
  doc.close();

  let printed = false;
  const triggerPrint = () => {
    if (printed) return;
    printed = true;
    try {
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
    } catch (e) {
      cleanup();
    }
  };

  iframe.contentWindow.addEventListener('afterprint', () => {
    setTimeout(cleanup, 300);
  });

  const images = Array.from(doc.images || []);
  const imgPromises = images.map((img) => {
    if (img.complete) return Promise.resolve();
    return new Promise((resolve) => {
      img.addEventListener('load', resolve, { once: true });
      img.addEventListener('error', resolve, { once: true });
    });
  });
  const fontsReady = doc.fonts?.ready ? doc.fonts.ready.catch(() => {}) : Promise.resolve();

  Promise.race([
    Promise.all([...imgPromises, fontsReady]),
    new Promise((resolve) => setTimeout(resolve, 600))
  ]).then(() => {
    setTimeout(triggerPrint, 60);
  });

  // Fallback cleanup
  setTimeout(cleanup, 60000);
  return true;
}
