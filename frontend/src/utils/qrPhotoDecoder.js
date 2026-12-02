import jsQR from 'jsqr';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import zxingReaderWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

let zxingInitPromise = null;

async function ensureZXingReady() {
  if (!zxingInitPromise) {
    zxingInitPromise = Promise.resolve()
      .then(() =>
        prepareZXingModule({
          overrides: {
            locateFile: (filePath, prefix) =>
              filePath.endsWith('.wasm') ? zxingReaderWasmUrl : `${prefix}${filePath}`
          },
          fireImmediately: true
        })
      )
      .then(() => true)
      .catch(() => false);
  }
  return zxingInitPromise;
}

const ZXING_OPTS = {
  formats: ['QRCode'],
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  tryDownscale: true,
  binarizer: 'LocalAverage',
  maxNumberOfSymbols: 1
};

async function decodeCanvasWithZXing(canvas, zxingOk, denoise = false) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

  if (zxingOk) {
    try {
      const results = await readBarcodes(imageData, {
        ...ZXING_OPTS,
        tryDenoise: denoise
      });
      const text = results?.[0]?.text;
      if (text) return { text, engine: 'zxing-canvas' };
    } catch (e) {}
  }

  return null;
}

function decodeCanvasWithJsQR(canvas, enhanceContrast = false) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);

  if (enhanceContrast) {
    const d = imgData.data;
    let minL = 255;
    let maxL = 0;
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (lum < minL) minL = lum;
      if (lum > maxL) maxL = lum;
    }
    const range = Math.max(1, maxL - minL);
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const stretched = ((lum - minL) * 255) / range;
      const val = stretched < 118 ? 0 : stretched > 142 ? 255 : stretched;
      d[i] = val;
      d[i + 1] = val;
      d[i + 2] = val;
    }
  }

  const res = jsQR(imgData.data, imgData.width, imgData.height, {
    inversionAttempts: 'attemptBoth'
  });
  return res && res.data ? { text: res.data, engine: 'jsqr' } : null;
}

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, objectUrl });
    img.onerror = () => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch (e) {}
      reject(
        new Error(
          'ไม่สามารถเปิดไฟล์ภาพจากกล้องได้ (หาก iPhone บันทึกเป็น HEIC แนะนำใช้แอปกล้องปกติของ iPhone ส่องป้าย QR ที่ชั้นยาโดยตรง)'
        )
      );
    };
    img.src = objectUrl;
  });
}

function drawRegionToCanvas(img, sx, sy, sw, sh, dw, dh) {
  const canvas = document.createElement('canvas');
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
  return canvas;
}

/**
 * ถอดรหัส QR Code จากไฟล์ภาพถ่ายกล้อง iPhone / Android แบบ Offline 100% บน LAN
 * ใช้ ZXing-cpp WASM เป็นตัวหลัก + Native BarcodeDetector + Browser HEIC/EXIF Canvas + jsQR fallback
 */
export async function decodeQrFromImageFile(file) {
  if (!file) {
    return { text: null, engine: 'none', error: 'ไม่พบไฟล์รูปภาพที่เลือก' };
  }

  const zxingOk = await ensureZXingReady();

  // Pass 1: ส่งไฟล์ให้ C++ ZXing-cpp WASM อ่านตรงๆ ก่อน (เร็วและแม่นยำสูงสุดสำหรับ JPEG/PNG)
  if (zxingOk) {
    try {
      const results = await readBarcodes(file, ZXING_OPTS);
      const text = results?.[0]?.text;
      if (text) {
        return { text, engine: 'zxing-file' };
      }
    } catch (e) {}
  }

  // Pass 2: ให้ Browser ถอดภาพ HEIC / EXIF Rotation ลง Canvas (สำคัญมากสำหรับภาพถ่าย iPhone)
  let loaded;
  try {
    loaded = await loadImageFromFile(file);
  } catch (err) {
    return { text: null, engine: 'error', error: err.message };
  }

  const { img, objectUrl } = loaded;
  try {
    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;
    if (!naturalW || !naturalH) {
      return { text: null, engine: 'error', error: 'ไฟล์ภาพไม่สมบูรณ์' };
    }

    // 2a. Native BarcodeDetector (ถ้าเบราว์เซอร์รองรับ)
    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const barcodes = await detector.detect(img);
        if (barcodes.length > 0 && barcodes[0].rawValue) {
          return { text: barcodes[0].rawValue, engine: 'native-barcode-detector' };
        }
      } catch (e) {}
    }

    // 2b. Full-frame multi-scale (1600px -> 960px) ด้วย ZXing + jsQR fallback
    for (const maxDim of [1600, 960]) {
      const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
      const dw = Math.max(1, Math.round(naturalW * scale));
      const dh = Math.max(1, Math.round(naturalH * scale));
      const canvas = drawRegionToCanvas(img, 0, 0, naturalW, naturalH, dw, dh);

      const zHit = await decodeCanvasWithZXing(canvas, zxingOk, maxDim === 960);
      if (zHit) return zHit;

      if (maxDim === 960) {
        const jHit = decodeCanvasWithJsQR(canvas, false) || decodeCanvasWithJsQR(canvas, true);
        if (jHit) return jHit;
      }
    }

    // 2c. Multi-level center crops (72%, 50%, 34%) สำหรับป้าย QR เล็กๆ หรือถ่ายจากหน้าจอ
    const minSide = Math.min(naturalW, naturalH);
    if (minSide > 180) {
      for (const ratio of [0.72, 0.5, 0.34]) {
        const cropSize = Math.max(120, Math.round(minSide * ratio));
        const sx = Math.max(0, Math.round((naturalW - cropSize) / 2));
        const sy = Math.max(0, Math.round((naturalH - cropSize) / 2));
        const canvas = drawRegionToCanvas(img, sx, sy, cropSize, cropSize, 800, 800);

        const zHit = await decodeCanvasWithZXing(canvas, zxingOk, ratio <= 0.5);
        if (zHit) return zHit;

        if (ratio === 0.5) {
          const jHit = decodeCanvasWithJsQR(canvas, false) || decodeCanvasWithJsQR(canvas, true);
          if (jHit) return jHit;
        }
      }

      // 2d. 4 overlapping 60%x60% quadrant crops (กรณี QR ไม่อยู่ตรงกลางภาพพอดี)
      const qW = Math.round(naturalW * 0.6);
      const qH = Math.round(naturalH * 0.6);
      const quadrants = [
        [0, 0],
        [naturalW - qW, 0],
        [0, naturalH - qH],
        [naturalW - qW, naturalH - qH]
      ];
      for (const [qx, qy] of quadrants) {
        const canvas = drawRegionToCanvas(img, Math.max(0, qx), Math.max(0, qy), qW, qH, 720, 720);
        const zHit = await decodeCanvasWithZXing(canvas, zxingOk, false);
        if (zHit) return zHit;
      }
    }

    return { text: null, engine: 'none' };
  } finally {
    try {
      URL.revokeObjectURL(objectUrl);
    } catch (e) {}
  }
}
