"use strict";

/**
 * FuTECH Inventory System — Offline Permanent QR Code, Code 128 Barcode & Label Printing Engine.
 * Exposes global `window.UnitCodes` (and CommonJS export when tested under Node).
 * Zero external CDN dependencies; requires `window.qrcodegen` (public/vendor/qrcodegen.js).
 */
(function (root) {
  const BASE_URL_STORAGE_KEY = "futech_qr_base_url";

  // ISO/IEC 15417 Code 128 symbol patterns (values 0..105 are 11 modules; Stop 106 is 13 modules).
  const CODE128_PATTERNS = [
    "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312",
    "132212", "221213", "221312", "231212", "112232", "122132", "122231", "113222",
    "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131",
    "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321",
    "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
    "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121",
    "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321",
    "331121", "312113", "312311", "332111", "314111", "221411", "431111", "111224",
    "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114",
    "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
    "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112",
    "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113",
    "114311", "411113", "411311", "113141", "114131", "311141", "411131", "211412",
    "211214", "211232", "2331112",
  ];

  const CODE128_START_B = 104;
  const CODE128_START_C = 105;
  const CODE128_CODE_C = 99;
  const CODE128_CODE_B = 100;
  const CODE128_STOP = 106;

  const PRINT_PRESETS = {
    a4: {
      id: "a4",
      label: "A4 Sticker Sheet (2 × 5 grid)",
      shortLabel: "A4 Grid (2 × 5)",
      cardClass: "sticker-a4",
    },
    thermal_100x50: {
      id: "thermal_100x50",
      label: "Thermal 100 × 50 mm (4 × 2 in)",
      shortLabel: "Thermal 100 × 50 mm",
      cardClass: "sticker-100x50",
    },
    thermal_70x40: {
      id: "thermal_70x40",
      label: "Thermal 70 × 40 mm",
      shortLabel: "Thermal 70 × 40 mm",
      cardClass: "sticker-70x40",
    },
  };

  let modalInstance = null;
  let activeUnits = [];
  let activeLabels = {};
  let activePreset = "a4";

  function esc(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function safeStorageGet(key) {
    try {
      if (typeof localStorage !== "undefined") {
        return localStorage.getItem(key) || "";
      }
    } catch (_) {
      // Ignore storage restrictions
    }
    return "";
  }

  function safeStorageSet(key, value) {
    try {
      if (typeof localStorage !== "undefined") {
        if (value) {
          localStorage.setItem(key, value);
        } else {
          localStorage.removeItem(key);
        }
      }
    } catch (_) {
      // Ignore storage restrictions
    }
  }

  function getPublicPathPrefix() {
    if (typeof window === "undefined" || !window.location) {
      return "/public";
    }
    const pathname = window.location.pathname || "/";
    const publicMatch = pathname.match(/^(.*\/public)(?:\/|$)/i);
    if (publicMatch) {
      return publicMatch[1].replace(/\/+$/, "");
    }
    return pathname.replace(/\/[^/]*$/, "").replace(/\/+$/, "");
  }

  function getBaseUrl(override) {
    const publicPath = getPublicPathPrefix();
    const rawOverride =
      typeof override === "string" ? override.trim() : "";
    const custom = rawOverride || safeStorageGet(BASE_URL_STORAGE_KEY).trim();

    if (custom) {
      const cleaned = custom.replace(/\/+$/, "");
      let candidate = cleaned;
      if (!/^https?:\/\//i.test(candidate)) {
        const proto =
          typeof window !== "undefined" &&
          window.location &&
          /^https?:$/i.test(window.location.protocol)
            ? window.location.protocol
            : "http:";
        candidate = `${proto}//${candidate}`;
      }
      try {
        const parsed = new URL(candidate);
        const parsedPath = parsed.pathname.replace(/\/+$/, "");
        if (!parsedPath) {
          return `${parsed.origin}${publicPath}`;
        }
        if (/\/public$/i.test(parsedPath)) {
          return `${parsed.origin}${parsedPath}`;
        }
        return `${parsed.origin}${publicPath}`;
      } catch (_) {
        return `${cleaned}${publicPath}`;
      }
    }

    const origin =
      typeof window !== "undefined" &&
      window.location &&
      window.location.origin &&
      window.location.origin !== "null"
        ? window.location.origin.replace(/\/+$/, "")
        : "";
    return `${origin}${publicPath}`;
  }

  function buildPermanentUnitUrl(unitId, baseOriginOverride) {
    const id = Number(unitId);
    if (!Number.isFinite(id) || id <= 0) {
      throw new RangeError("Invalid unit ID for permanent QR URL");
    }
    return `${getBaseUrl(baseOriginOverride)}/units.html?screen=${Math.trunc(id)}`;
  }

  function getQrGen() {
    if (root && root.qrcodegen && root.qrcodegen.QrCode) {
      return root.qrcodegen;
    }
    if (typeof window !== "undefined" && window.qrcodegen && window.qrcodegen.QrCode) {
      return window.qrcodegen;
    }
    return null;
  }

  function renderQrSvg(text, options = {}) {
    const payload = String(text ?? "");
    const qrlib = getQrGen();
    if (!qrlib) {
      return `<div class="unit-code-fallback">QR generator unavailable</div>`;
    }
    if (!payload) {
      return `<div class="unit-code-fallback">No QR payload</div>`;
    }

    const ecc = options.ecc || qrlib.QrCode.Ecc.MEDIUM;
    const border = Number.isInteger(options.border) && options.border >= 0 ? options.border : 4;
    const qr = qrlib.QrCode.encodeText(payload, ecc);
    const size = qr.size;
    const viewSize = size + border * 2;

    // Build a single crisp SVG path merging horizontal runs of adjacent dark modules.
    const parts = [];
    for (let y = 0; y < size; y++) {
      let x = 0;
      while (x < size) {
        if (!qr.getModule(x, y)) {
          x++;
          continue;
        }
        let run = 1;
        while (x + run < size && qr.getModule(x + run, y)) {
          run++;
        }
        parts.push(`M${x + border},${y + border}h${run}v1h-${run}z`);
        x += run;
      }
    }

    const ariaLabel = options.ariaLabel || `QR code for ${payload}`;
    const clsAttr = options.className ? ` class="${esc(options.className)}"` : "";
    const dimAttrs =
      options.width || options.height
        ? `${options.width ? ` width="${esc(options.width)}"` : ""}${options.height ? ` height="${esc(options.height)}"` : ""}`
        : "";

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}"` +
      ` shape-rendering="crispEdges" role="img" aria-label="${esc(ariaLabel)}"${clsAttr}${dimAttrs}>` +
      `<rect width="100%" height="100%" fill="#ffffff"/>` +
      `<path d="${parts.join("")}" fill="#000000"/>` +
      `</svg>`
    );
  }

  function countConsecutiveDigits(str, startIndex) {
    let count = 0;
    while (startIndex + count < str.length) {
      const code = str.charCodeAt(startIndex + count);
      if (code < 48 || code > 57) {
        break;
      }
      count++;
    }
    return count;
  }

  /**
   * Encodes printable ASCII (32..126) into ISO/IEC 15417 Code 128 symbol values,
   * automatically switching between Code B and Code C for compact numeric runs.
   */
  function encodeCode128Values(value) {
    const str = String(value ?? "");
    if (!str.length) {
      return null;
    }
    for (let i = 0; i < str.length; i++) {
      const cc = str.charCodeAt(i);
      if (cc < 32 || cc > 126) {
        return null;
      }
    }

    const codes = [];
    const startDigits = countConsecutiveDigits(str, 0);
    let mode;
    let i = 0;

    // Start in Code C if entire string is 2 digits or starts with >= 4 digits
    if (startDigits >= 4 || (startDigits === 2 && str.length === 2)) {
      mode = "C";
      codes.push(CODE128_START_C);
    } else {
      mode = "B";
      codes.push(CODE128_START_B);
    }

    while (i < str.length) {
      if (mode === "C") {
        const digits = countConsecutiveDigits(str, i);
        if (digits >= 2) {
          codes.push(parseInt(str.slice(i, i + 2), 10));
          i += 2;
        } else {
          codes.push(CODE128_CODE_B);
          mode = "B";
        }
      } else {
        const digits = countConsecutiveDigits(str, i);
        const atEnd = i + digits === str.length;
        // Switch to Code C if >= 4 digits at end of string, or >= 6 digits mid-string
        if ((atEnd && digits >= 4) || digits >= 6) {
          if (digits % 2 === 1) {
            // Encode the leading odd digit in Code B so the rest aligns cleanly in pairs
            codes.push(str.charCodeAt(i) - 32);
            i += 1;
          }
          codes.push(CODE128_CODE_C);
          mode = "C";
        } else {
          codes.push(str.charCodeAt(i) - 32);
          i += 1;
        }
      }
    }

    // Modulo-103 check character
    let weightedSum = codes[0];
    for (let pos = 1; pos < codes.length; pos++) {
      weightedSum += codes[pos] * pos;
    }
    const checkValue = weightedSum % 103;
    codes.push(checkValue);
    codes.push(CODE128_STOP);

    return {
      codes,
      checkValue,
      totalModules: (codes.length - 1) * 11 + 13,
    };
  }

  function renderBarcodeSvg(value, options = {}) {
    const raw = String(value ?? "");
    const encoded = encodeCode128Values(raw);
    if (!encoded) {
      const msg = raw
        ? "Barcode unavailable (non-ASCII serial)"
        : "No serial number recorded";
      return `<div class="unit-code-fallback">${esc(msg)}</div>`;
    }

    const quietZone =
      Number.isInteger(options.quietZone) && options.quietZone >= 10
        ? options.quietZone
        : 10;
    const barHeight =
      Number.isFinite(options.barHeight) && options.barHeight > 0
        ? options.barHeight
        : 48;
    const showText = options.showText !== false;
    const topPad = 2;
    const textHeight = showText ? 16 : 0;
    const bottomPad = showText ? 3 : 2;
    const totalWidth = encoded.totalModules + quietZone * 2;
    const totalHeight = topPad + barHeight + textHeight + bottomPad;

    const pathParts = [];
    let cursorX = quietZone;
    for (const symVal of encoded.codes) {
      const pattern = CODE128_PATTERNS[symVal];
      for (let idx = 0; idx < pattern.length; idx++) {
        const w = Number(pattern[idx]);
        if (idx % 2 === 0) {
          pathParts.push(`M${cursorX},${topPad}h${w}v${barHeight}h-${w}z`);
        }
        cursorX += w;
      }
    }

    const ariaLabel = options.ariaLabel || `Code 128 barcode for ${raw}`;
    const clsAttr = options.className ? ` class="${esc(options.className)}"` : "";
    const fontSize = totalWidth < 110 ? 10 : 12;
    const textY = topPad + barHeight + 13;
    const textEl = showText
      ? `<text x="${totalWidth / 2}" y="${textY}" text-anchor="middle"` +
        ` font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace"` +
        ` font-size="${fontSize}" font-weight="600" fill="#000000" letter-spacing="0.4">${esc(raw)}</text>`
      : "";

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} ${totalHeight}"` +
      ` preserveAspectRatio="xMidYMid meet" shape-rendering="crispEdges" role="img"` +
      ` aria-label="${esc(ariaLabel)}"${clsAttr}>` +
      `<rect width="100%" height="100%" fill="#ffffff"/>` +
      `<path d="${pathParts.join("")}" fill="#000000"/>` +
      textEl +
      `</svg>`
    );
  }

  function parseScannedCode(rawText) {
    const trimmed = String(rawText ?? "").trim();
    if (!trimmed) {
      return null;
    }
    const match = trimmed.match(/[?&]screen=(\d+)/i);
    if (match) {
      const id = Number(match[1]);
      if (Number.isFinite(id) && id > 0) {
        return { type: "id", id };
      }
    }
    return { type: "code", code: trimmed };
  }

  function renderOverviewCard(unit) {
    if (!unit || !unit.id) {
      return "";
    }
    const id = Number(unit.id);
    const permanentUrl = buildPermanentUnitUrl(id);
    const qrSvg = renderQrSvg(permanentUrl, {
      ariaLabel: `Permanent QR code for ${unit.serial_number || "screen " + id}`,
    });
    const barcodeSvg = renderBarcodeSvg(unit.serial_number || "", {
      showText: true,
      barHeight: 46,
      ariaLabel: `Code 128 barcode for ${unit.serial_number || ""}`,
    });

    return (
      `<div class="unit-codes-card">` +
      `<div class="unit-codes-header">` +
      `<div>` +
      `<div class="eyebrow">PERMANENT QR &amp; BARCODE</div>` +
      `<div class="cell-secondary">One permanent QR code for this screen's lifetime</div>` +
      `</div>` +
      `<button type="button" class="btn btn-sm btn-outline-primary" data-act="print-label" data-id="${id}">Print Label</button>` +
      `</div>` +
      `<div class="unit-codes-grid">` +
      `<div class="unit-code-box">` +
      qrSvg +
      `<div class="unit-code-caption">Scan with phone or 2D scanner for live record</div>` +
      `</div>` +
      `<div class="unit-code-box">` +
      barcodeSvg +
      `<div class="unit-code-caption">Code 128 · Serial Number</div>` +
      `</div>` +
      `</div>` +
      `</div>`
    );
  }

  function formatUnitMeta(unit) {
    const parts = [];
    if (unit.model_name) {
      parts.push(String(unit.model_name).trim());
    }
    if (unit.screen_size) {
      parts.push(String(unit.screen_size).trim());
    }
    return parts.join(" · ") || "FuTECH Screen";
  }

  function buildStickerCardHtml(unit, presetKey, baseOverride) {
    const preset = PRINT_PRESETS[presetKey] || PRINT_PRESETS.a4;
    const isSmall = preset.id === "thermal_70x40";
    const id = Number(unit.id);
    const qrUrl = buildPermanentUnitUrl(id, baseOverride);
    const serial = String(unit.serial_number || "").trim();
    const meta = formatUnitMeta(unit);
    const assetTag = unit.asset_tag ? String(unit.asset_tag).trim() : "";

    const qrSvg = renderQrSvg(qrUrl, {
      border: 4,
      ariaLabel: `QR code for ${serial || "screen " + id}`,
    });
    const barcodeSvg = renderBarcodeSvg(serial, {
      showText: false,
      barHeight: isSmall ? 34 : 42,
      ariaLabel: `Code 128 barcode for ${serial}`,
    });

    return (
      `<div class="sticker-card ${preset.cardClass}">` +
      `<div class="sticker-qr-col">` +
      `<div class="sticker-qr-wrap">${qrSvg}</div>` +
      `<div class="sticker-qr-note">SCAN FOR LIVE RECORD</div>` +
      `</div>` +
      `<div class="sticker-info-col">` +
      `<div class="sticker-brand-row">` +
      `<span class="sticker-brand">FuTECH</span>` +
      `<span class="sticker-unit-id">#${id}</span>` +
      `</div>` +
      `<div class="sticker-serial">${esc(serial || "No Serial")}</div>` +
      `<div class="sticker-meta">${esc(meta)}</div>` +
      (assetTag
        ? `<div class="sticker-asset">Asset: ${esc(assetTag)}</div>`
        : "") +
      `<div class="sticker-barcode-wrap">${barcodeSvg}</div>` +
      `</div>` +
      `</div>`
    );
  }

  function buildPrintDocumentHtml(units, presetKey, baseOverride) {
    const preset = PRINT_PRESETS[presetKey] || PRINT_PRESETS.a4;
    const stickersHtml = units
      .map((u) => buildStickerCardHtml(u, preset.id, baseOverride))
      .join("");

    let pageCss = "";
    let layoutCss = "";

    if (preset.id === "a4") {
      pageCss = "@page { size: A4 portrait; margin: 10mm; }";
      layoutCss = `
        body { margin: 0; padding: 0; }
        .print-sheet {
          display: grid;
          grid-template-columns: repeat(2, 95mm);
          column-gap: 0;
          row-gap: 4mm;
          justify-content: space-between;
          width: 190mm;
          margin: 0 auto;
        }
        .sticker-card {
          width: 95mm;
          height: 50mm;
          padding: 3.5mm 4mm;
          border: 0.35mm dashed #94a3b8;
          border-radius: 2mm;
          break-inside: avoid;
          page-break-inside: avoid;
        }
        .sticker-qr-col { width: 32mm; }
        .sticker-qr-wrap { width: 30mm; height: 30mm; }
        .sticker-brand { font-size: 8.5pt; }
        .sticker-unit-id { font-size: 7.5pt; }
        .sticker-serial { font-size: 11.5pt; }
        .sticker-meta { font-size: 8pt; }
        .sticker-asset { font-size: 7.5pt; }
        .sticker-qr-note { font-size: 5.5pt; }
        .sticker-barcode-wrap { height: 13mm; }
      `;
    } else if (preset.id === "thermal_100x50") {
      pageCss = "@page { size: 100mm 50mm; margin: 0; }";
      layoutCss = `
        body { margin: 0; padding: 0; }
        .print-sheet { display: block; }
        .sticker-card {
          width: 100mm;
          height: 50mm;
          padding: 3.5mm 4mm;
          border: none;
          page-break-after: always;
          break-after: page;
        }
        .sticker-card:last-child {
          page-break-after: auto;
          break-after: auto;
        }
        .sticker-qr-col { width: 34mm; }
        .sticker-qr-wrap { width: 32mm; height: 32mm; }
        .sticker-brand { font-size: 9pt; }
        .sticker-unit-id { font-size: 7.5pt; }
        .sticker-serial { font-size: 12pt; }
        .sticker-meta { font-size: 8.2pt; }
        .sticker-asset { font-size: 7.5pt; }
        .sticker-qr-note { font-size: 5.8pt; }
        .sticker-barcode-wrap { height: 13.5mm; }
      `;
    } else {
      pageCss = "@page { size: 70mm 40mm; margin: 0; }";
      layoutCss = `
        body { margin: 0; padding: 0; }
        .print-sheet { display: block; }
        .sticker-card {
          width: 70mm;
          height: 40mm;
          padding: 2.2mm 2.8mm;
          gap: 2.5mm;
          border: none;
          page-break-after: always;
          break-after: page;
        }
        .sticker-card:last-child {
          page-break-after: auto;
          break-after: auto;
        }
        .sticker-qr-col { width: 24mm; }
        .sticker-qr-wrap { width: 23mm; height: 23mm; }
        .sticker-brand { font-size: 7.5pt; }
        .sticker-unit-id { font-size: 6.5pt; }
        .sticker-serial { font-size: 9.2pt; }
        .sticker-meta { font-size: 6.6pt; }
        .sticker-asset { font-size: 6.2pt; }
        .sticker-qr-note { font-size: 4.8pt; }
        .sticker-barcode-wrap { height: 10.5mm; }
      `;
    }

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>FuTECH Screen Labels</title>
<style>
  ${pageCss}
  * {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  html, body {
    background: #ffffff;
    color: #000000;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
  }
  .sticker-card {
    display: flex;
    align-items: stretch;
    gap: 3.5mm;
    background: #ffffff;
    overflow: hidden;
  }
  .sticker-qr-col {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
  }
  .sticker-qr-wrap {
    display: flex;
    align-items: center;
    justify-content: center;
    background: #ffffff;
  }
  .sticker-qr-wrap svg {
    width: 100%;
    height: 100%;
    display: block;
  }
  .sticker-qr-note {
    margin-top: 1mm;
    font-weight: 700;
    letter-spacing: 0.3px;
    color: #111827;
    text-align: center;
    white-space: nowrap;
  }
  .sticker-info-col {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .sticker-brand-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 2mm;
    border-bottom: 0.4mm solid #105b99;
    padding-bottom: 0.8mm;
  }
  .sticker-brand {
    font-weight: 800;
    letter-spacing: 0.6px;
    color: #105b99;
  }
  .sticker-unit-id {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-weight: 600;
    color: #334155;
  }
  .sticker-serial {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-weight: 800;
    color: #000000;
    line-height: 1.15;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    margin-top: 1mm;
  }
  .sticker-meta {
    color: #1f2937;
    font-weight: 600;
    line-height: 1.2;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sticker-asset {
    color: #374151;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    line-height: 1.15;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sticker-barcode-wrap {
    margin-top: auto;
    padding-top: 1mm;
    width: 100%;
    display: flex;
    align-items: flex-end;
  }
  .sticker-barcode-wrap svg {
    width: 100%;
    height: 100%;
    display: block;
  }
  .unit-code-fallback {
    font-size: 7pt;
    color: #475569;
    border: 0.25mm dashed #94a3b8;
    padding: 1mm 2mm;
    width: 100%;
    text-align: center;
  }
  ${layoutCss}
</style>
</head>
<body>
  <div class="print-sheet">${stickersHtml}</div>
</body>
</html>`;
  }

  function isLocalhostHost() {
    if (typeof window === "undefined" || !window.location) {
      return false;
    }
    const host = (window.location.hostname || "").toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  }

  function ensurePreviewStyles() {
    if (typeof document === "undefined" || document.getElementById("futechStickerPreviewCss")) {
      return;
    }
    const style = document.createElement("style");
    style.id = "futechStickerPreviewCss";
    style.textContent = `
      .label-preview-stage {
        display: flex;
        flex-wrap: wrap;
        gap: 14px;
        justify-content: center;
        padding: 16px;
        background: #f6f9fc;
        border: 1px solid #e2e8f0;
        border-radius: 10px;
      }
      .label-preview-stage .sticker-card {
        display: flex;
        align-items: stretch;
        gap: 12px;
        background: #ffffff;
        color: #111827;
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        padding: 12px 14px;
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06);
        overflow: hidden;
        box-sizing: border-box;
      }
      .label-preview-stage .sticker-a4 {
        width: 356px;
        min-height: 186px;
      }
      .label-preview-stage .sticker-100x50 {
        width: 378px;
        min-height: 188px;
      }
      .label-preview-stage .sticker-70x40 {
        width: 280px;
        min-height: 160px;
        padding: 9px 10px;
        gap: 9px;
      }
      .label-preview-stage .sticker-qr-col {
        flex: 0 0 auto;
        width: 112px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
      }
      .label-preview-stage .sticker-70x40 .sticker-qr-col {
        width: 88px;
      }
      .label-preview-stage .sticker-qr-wrap {
        width: 106px;
        height: 106px;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #ffffff;
      }
      .label-preview-stage .sticker-70x40 .sticker-qr-wrap {
        width: 84px;
        height: 84px;
      }
      .label-preview-stage .sticker-qr-wrap svg,
      .label-preview-stage .sticker-barcode-wrap svg {
        width: 100%;
        height: 100%;
        display: block;
      }
      .label-preview-stage .sticker-qr-note {
        margin-top: 4px;
        font-size: 8px;
        font-weight: 700;
        letter-spacing: 0.4px;
        color: #475569;
        text-align: center;
        white-space: nowrap;
      }
      .label-preview-stage .sticker-70x40 .sticker-qr-note {
        font-size: 7px;
      }
      .label-preview-stage .sticker-info-col {
        flex: 1 1 auto;
        min-width: 0;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
      }
      .label-preview-stage .sticker-brand-row {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 6px;
        border-bottom: 2px solid #105b99;
        padding-bottom: 3px;
      }
      .label-preview-stage .sticker-brand {
        font-size: 12px;
        font-weight: 800;
        letter-spacing: 0.6px;
        color: #105b99;
      }
      .label-preview-stage .sticker-unit-id {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 10px;
        font-weight: 600;
        color: #64748b;
      }
      .label-preview-stage .sticker-serial {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 15px;
        font-weight: 800;
        color: #0f172a;
        line-height: 1.2;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        margin-top: 4px;
      }
      .label-preview-stage .sticker-70x40 .sticker-serial {
        font-size: 12px;
      }
      .label-preview-stage .sticker-meta {
        font-size: 11px;
        font-weight: 600;
        line-height: 1.3;
        color: #334155;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        margin-top: 2px;
        flex-shrink: 0;
      }
      .label-preview-stage .sticker-70x40 .sticker-meta {
        font-size: 9.5px;
      }
      .label-preview-stage .sticker-asset {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 10px;
        line-height: 1.25;
        color: #475569;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        margin-top: 1px;
        flex-shrink: 0;
      }
      .label-preview-stage .sticker-barcode-wrap {
        margin-top: auto;
        padding-top: 6px;
        height: 46px;
        width: 100%;
        flex-shrink: 0;
        overflow: hidden;
        display: flex;
        align-items: flex-end;
      }
      .label-preview-stage .sticker-70x40 .sticker-barcode-wrap {
        height: 36px;
      }
      .unit-code-fallback {
        font-size: 12px;
        color: #64748b;
        background: #f8fafc;
        border: 1px dashed #cbd5e1;
        border-radius: 6px;
        padding: 10px 12px;
        text-align: center;
        width: 100%;
      }
    `;
    document.head.insertBefore(style, document.head.firstChild);
  }

  function ensurePrintModal() {
    ensurePreviewStyles();
    let modalEl = document.getElementById("labelPrintModal");
    if (modalEl) {
      return modalEl;
    }

    const originPlaceholder =
      typeof window !== "undefined" && window.location && window.location.origin
        ? window.location.origin
        : "http://192.168.1.50";

    const localhostNotice = isLocalhostHost()
      ? `<div class="alert alert-warning py-2 px-3 mt-2 mb-0 small" id="labelLocalhostHint">` +
        `<strong>Phone scan tip:</strong> You are viewing this app on <code>${esc(window.location.hostname)}</code>. ` +
        `Enter your server's LAN IP or domain (for example, <code>http://192.168.1.50</code>) so phone cameras can open scanned QR links.` +
        `</div>`
      : "";

    modalEl = document.createElement("div");
    modalEl.id = "labelPrintModal";
    modalEl.className = "modal fade";
    modalEl.tabIndex = -1;
    modalEl.setAttribute("aria-labelledby", "labelPrintModalTitle");
    modalEl.setAttribute("aria-hidden", "true");
    modalEl.innerHTML = `
      <div class="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable">
        <div class="modal-content">
          <div class="modal-header">
            <div>
              <h5 class="modal-title" id="labelPrintModalTitle">Print Screen Labels</h5>
              <div class="small text-muted">Each label includes the permanent QR code and Code 128 serial barcode.</div>
            </div>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
          </div>
          <div class="modal-body">
            <div class="mb-3">
              <label class="form-label small fw-semibold text-uppercase text-muted mb-2">Label Paper Preset</label>
              <div class="label-preset-bar d-flex flex-wrap gap-2" role="group" aria-label="Label preset">
                <button type="button" class="btn btn-sm btn-primary" data-preset="a4">A4 Sticker Sheet (2 × 5 grid)</button>
                <button type="button" class="btn btn-sm btn-outline-secondary" data-preset="thermal_100x50">Thermal 100 × 50 mm (4 × 2 in)</button>
                <button type="button" class="btn btn-sm btn-outline-secondary" data-preset="thermal_70x40">Thermal 70 × 40 mm</button>
              </div>
            </div>
            <div class="mb-3">
              <label for="labelBaseUrlInput" class="form-label small fw-semibold mb-1">Server URL for Phone Scans <span class="text-muted fw-normal">(optional)</span></label>
              <div class="input-group input-group-sm">
                <input type="text" class="form-control" id="labelBaseUrlInput" placeholder="${esc(originPlaceholder)}" autocomplete="off" spellcheck="false">
                <button type="button" class="btn btn-outline-secondary" id="labelBaseUrlReset" title="Use current browser URL">Reset</button>
              </div>
              <div class="form-text small" id="labelResolvedPreviewUrl"></div>
              ${localhostNotice}
            </div>
            <div class="label-preview-stage" id="labelPreviewStage"></div>
          </div>
          <div class="modal-footer d-flex justify-content-between align-items-center">
            <span class="small text-muted fw-semibold" id="labelPrintCount">0 labels ready</span>
            <div class="d-flex gap-2">
              <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>
              <button type="button" class="btn btn-primary" id="labelPrintConfirmBtn">Print Labels</button>
            </div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modalEl);

    modalEl.querySelectorAll("[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activePreset = btn.dataset.preset || "a4";
        renderPrintPreview();
      });
    });

    const baseInput = modalEl.querySelector("#labelBaseUrlInput");
    baseInput.addEventListener("input", () => {
      const val = baseInput.value.trim();
      safeStorageSet(BASE_URL_STORAGE_KEY, val);
      renderPrintPreview();
    });

    const resetBtn = modalEl.querySelector("#labelBaseUrlReset");
    resetBtn.addEventListener("click", () => {
      baseInput.value = "";
      safeStorageSet(BASE_URL_STORAGE_KEY, "");
      renderPrintPreview();
    });

    const printBtn = modalEl.querySelector("#labelPrintConfirmBtn");
    printBtn.addEventListener("click", () => {
      const baseOverride = baseInput.value.trim();
      executeLabelPrint(activeUnits, activePreset, baseOverride);
    });

    return modalEl;
  }

  function renderPrintPreview() {
    const modalEl = document.getElementById("labelPrintModal");
    if (!modalEl) {
      return;
    }

    const baseInput = modalEl.querySelector("#labelBaseUrlInput");
    const baseOverride = baseInput ? baseInput.value.trim() : "";

    modalEl.querySelectorAll("[data-preset]").forEach((btn) => {
      const isSelected = btn.dataset.preset === activePreset;
      btn.classList.toggle("btn-primary", isSelected);
      btn.classList.toggle("btn-outline-secondary", !isSelected);
      btn.setAttribute("aria-pressed", isSelected ? "true" : "false");
    });

    const urlInfo = modalEl.querySelector("#labelResolvedPreviewUrl");
    if (urlInfo && activeUnits.length > 0) {
      const sampleUrl = buildPermanentUnitUrl(activeUnits[0].id, baseOverride);
      urlInfo.innerHTML = `QR link preview: <code>${esc(sampleUrl)}</code>`;
    }

    const countEl = modalEl.querySelector("#labelPrintCount");
    if (countEl) {
      const n = activeUnits.length;
      countEl.textContent = `${n} label${n === 1 ? "" : "s"} ready`;
    }

    const stage = modalEl.querySelector("#labelPreviewStage");
    if (stage) {
      stage.dataset.preset = activePreset;
      stage.innerHTML = activeUnits
        .map((u) => buildStickerCardHtml(u, activePreset, baseOverride))
        .join("");
    }
  }

  function executeLabelPrint(units, presetKey, baseOverride) {
    if (!units || !units.length || typeof document === "undefined") {
      return;
    }

    let iframe = document.getElementById("futechLabelPrintFrame");
    if (!iframe) {
      iframe = document.createElement("iframe");
      iframe.id = "futechLabelPrintFrame";
      iframe.setAttribute("aria-hidden", "true");
      iframe.style.position = "fixed";
      iframe.style.right = "0";
      iframe.style.bottom = "0";
      iframe.style.width = "0";
      iframe.style.height = "0";
      iframe.style.border = "0";
      iframe.style.visibility = "hidden";
      document.body.appendChild(iframe);
    }

    const html = buildPrintDocumentHtml(units, presetKey, baseOverride);
    const frameDoc = iframe.contentDocument || iframe.contentWindow.document;
    frameDoc.open();
    frameDoc.write(html);
    frameDoc.close();

    window.setTimeout(() => {
      try {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
      } catch (_) {
        // Fallback if iframe focus is restricted
        iframe.contentWindow.print();
      }
    }, 150);
  }

  function openPrintDialog(units, labels) {
    const list = Array.isArray(units) ? units.filter((u) => u && u.id) : units && units.id ? [units] : [];
    if (!list.length) {
      return;
    }

    activeUnits = list;
    activeLabels = labels || {};

    const modalEl = ensurePrintModal();
    const baseInput = modalEl.querySelector("#labelBaseUrlInput");
    if (baseInput) {
      baseInput.value = safeStorageGet(BASE_URL_STORAGE_KEY);
    }

    renderPrintPreview();

    if (typeof window !== "undefined" && window.bootstrap && window.bootstrap.Modal) {
      if (!modalInstance) {
        modalInstance = new window.bootstrap.Modal(modalEl);
      }
      modalInstance.show();
    }
  }

  const UnitCodes = {
    getBaseUrl,
    buildPermanentUnitUrl,
    renderQrSvg,
    renderBarcodeSvg,
    parseScannedCode,
    renderOverviewCard,
    openPrintDialog,
    // Exposed for automated unit verification
    _encodeCode128Values: encodeCode128Values,
    _CODE128_PATTERNS: CODE128_PATTERNS,
    _buildPrintDocumentHtml: buildPrintDocumentHtml,
  };

  if (typeof root !== "undefined") {
    root.UnitCodes = UnitCodes;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = UnitCodes;
  }
})(typeof window !== "undefined" ? window : globalThis);
