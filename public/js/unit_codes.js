"use strict";

/**
 * FuTECH Inventory System — Offline Permanent QR Code & Label Printing Engine.
 * Exposes global `window.UnitCodes` (and CommonJS export when tested under Node).
 * Zero external CDN dependencies; requires `window.qrcodegen` (public/vendor/qrcodegen.js).
 */
(function (root) {
  const BASE_URL_STORAGE_KEY = "futech_qr_base_url";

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

  const SNAPSHOT_KEY_MAP = [
    ["a", "asset_tag", 40],
    ["s", "serial_number", 60],
    ["m", "model_name", 60],
    ["cat", "category_name", 40],
    ["z", "screen_size", 24],
    ["d", "screen_displays", 16],
    ["t", "touch_capability", 16],
    ["o", "orientation", 16],
    ["io", "indoor_outdoor", 16],
    ["os", "os_name", 30],
    ["ov", "os_version", 40],
    ["p", "processor", 60],
    ["ar", "architecture", 30],
    ["r", "ram", 24],
    ["st", "storage_capacity", 24],
    ["cl", "color", 30],
    ["cd", "condition_status", 16],
    ["u", "status", 20],
    ["l", "location_name", 50],
  ];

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
    const rawOverride = typeof override === "string" ? override.trim() : "";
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

  function encodeUnitSnapshot(unit) {
    if (!unit || typeof unit !== "object") {
      return "";
    }
    const params = new URLSearchParams();
    for (const [shortKey, fieldName, maxLen] of SNAPSHOT_KEY_MAP) {
      const raw = unit[fieldName];
      if (raw !== null && raw !== undefined) {
        const val = String(raw).trim();
        if (val) {
          params.set(shortKey, val.slice(0, maxLen));
        }
      }
    }
    if (Array.isArray(unit.features) && unit.features.length > 0) {
      const featureText = unit.features
        .map((f) => (typeof f === "string" ? f : f && f.name ? f.name : ""))
        .map((s) => String(s).trim())
        .filter(Boolean)
        .join(", ");
      if (featureText) {
        params.set("f", featureText.slice(0, 80));
      }
    }
    return params.toString();
  }

  function decodeUnitSnapshot(hashString) {
    const raw = String(hashString ?? "").replace(/^#/, "").trim();
    if (!raw) {
      return null;
    }
    try {
      const params = new URLSearchParams(raw);
      const unit = {};
      let hasField = false;
      for (const [shortKey, fieldName] of SNAPSHOT_KEY_MAP) {
        const val = params.get(shortKey);
        if (val !== null && val.trim() !== "") {
          unit[fieldName] = val.trim();
          hasField = true;
        }
      }
      const fStr = params.get("f");
      if (fStr !== null && fStr.trim() !== "") {
        unit.features = fStr
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        hasField = true;
      } else if (hasField) {
        unit.features = [];
      }
      return hasField ? unit : null;
    } catch (_) {
      return null;
    }
  }

  function buildPermanentUnitUrl(unitOrId, baseOriginOverride) {
    const isObj = unitOrId && typeof unitOrId === "object";
    const id = Number(isObj ? unitOrId.id : unitOrId);
    if (!Number.isFinite(id) || id <= 0) {
      throw new RangeError("Invalid unit ID for permanent QR URL");
    }
    const query = new URLSearchParams({ id: String(Math.trunc(id)) });
    if (isObj && unitOrId.asset_tag) {
      query.set("tag", String(unitOrId.asset_tag).trim());
    }
    const hash = isObj ? encodeUnitSnapshot(unitOrId) : "";
    return `${getBaseUrl(baseOriginOverride)}/scan.html?${query.toString()}${hash ? `#${hash}` : ""}`;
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

    const ecc =
      options.ecc ||
      (payload.length > 180 ? qrlib.QrCode.Ecc.LOW : qrlib.QrCode.Ecc.MEDIUM);
    const border = Number.isInteger(options.border) && options.border >= 0 ? options.border : 3;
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

  function parseScannedCode(rawText) {
    const trimmed = String(rawText ?? "").trim();
    if (!trimmed) {
      return null;
    }
    const idMatch = trimmed.match(/[?&](?:screen|id)=(\d+)/i);
    if (idMatch) {
      const id = Number(idMatch[1]);
      if (Number.isFinite(id) && id > 0) {
        return { type: "id", id };
      }
    }
    const tagMatch = trimmed.match(/[?&]tag=([^&#]+)/i);
    if (tagMatch) {
      try {
        const tag = decodeURIComponent(tagMatch[1]).trim();
        if (tag) {
          return { type: "code", code: tag };
        }
      } catch (_) {
        // Fallback to raw trimmed string
      }
    }
    return { type: "code", code: trimmed };
  }

  function formatUnitMeta(unit) {
    const parts = [];
    if (unit.model_name) {
      parts.push(String(unit.model_name).trim());
    }
    if (unit.screen_size) {
      parts.push(String(unit.screen_size).trim());
    }
    if (unit.screen_displays === "dual") {
      parts.push("Dual");
    }
    return parts.join(" · ") || "FuTECH Screen";
  }

  function formatUnitSpecsLine(unit) {
    const parts = [];
    if (unit.os_name) {
      parts.push(String(unit.os_name).trim());
    }
    if (unit.touch_capability === "touch") {
      parts.push("Touch");
    } else if (unit.touch_capability === "non_touch") {
      parts.push("Non-touch");
    }
    if (unit.indoor_outdoor === "indoor") {
      parts.push("Indoor");
    } else if (unit.indoor_outdoor === "outdoor") {
      parts.push("Outdoor");
    } else if (unit.indoor_outdoor === "both") {
      parts.push("Indoor/Outdoor");
    }
    return parts.join(" · ");
  }

  function renderOverviewCard(unit) {
    if (!unit || !unit.id) {
      return "";
    }
    const id = Number(unit.id);
    const assetTag = String(unit.asset_tag || "").trim();
    const serial = String(unit.serial_number || "").trim();
    const permanentUrl = buildPermanentUnitUrl(unit);
    const localScanHref = `scan.html?id=${id}${assetTag ? `&tag=${encodeURIComponent(assetTag)}` : ""}${encodeUnitSnapshot(unit) ? `#${encodeUnitSnapshot(unit)}` : ""}`;
    const qrSvg = renderQrSvg(permanentUrl, {
      ariaLabel: `Permanent QR code for ${assetTag || serial || "screen " + id}`,
    });
    const meta = formatUnitMeta(unit);
    const specsLine = formatUnitSpecsLine(unit);

    return (
      `<div class="unit-codes-card">` +
      `<div class="unit-codes-header">` +
      `<div>` +
      `<div class="eyebrow">PERMANENT ASSET QR CODE</div>` +
      `<div class="cell-secondary">Scan to view specifications offline or sign in to edit</div>` +
      `</div>` +
      `<div class="d-flex flex-wrap gap-2">` +
      `<a class="btn btn-sm btn-outline-secondary" href="${esc(localScanHref)}" target="_blank" rel="noopener">Preview Scan Page</a>` +
      `<button type="button" class="btn btn-sm btn-outline-primary" data-act="print-label" data-id="${id}">Print QR Label</button>` +
      `</div>` +
      `</div>` +
      `<div class="unit-codes-grid unit-codes-qr-only">` +
      `<div class="unit-code-box">` +
      qrSvg +
      `<div class="unit-code-caption">Scan with phone or 2D QR scanner</div>` +
      `</div>` +
      `<div class="unit-code-summary">` +
      `<div class="unit-code-summary-tag">${esc(assetTag || "#" + id)}</div>` +
      `<div class="unit-code-summary-meta">${esc(meta)}</div>` +
      (specsLine ? `<div class="unit-code-summary-specs">${esc(specsLine)}</div>` : "") +
      `<div class="unit-code-summary-serial">S/N: ${esc(serial || "Not recorded")}</div>` +
      `</div>` +
      `</div>` +
      `</div>`
    );
  }

  function buildStickerCardHtml(unit, presetKey, baseOverride) {
    const preset = PRINT_PRESETS[presetKey] || PRINT_PRESETS.a4;
    const id = Number(unit.id);
    const qrUrl = buildPermanentUnitUrl(unit, baseOverride);
    const assetTag = String(unit.asset_tag || "").trim();
    const serial = String(unit.serial_number || "").trim();
    const meta = formatUnitMeta(unit);
    const specsLine = formatUnitSpecsLine(unit);

    const qrSvg = renderQrSvg(qrUrl, {
      border: 3,
      ariaLabel: `QR code for ${assetTag || serial || "screen " + id}`,
    });

    return (
      `<div class="sticker-card ${preset.cardClass}">` +
      `<div class="sticker-qr-col">` +
      `<div class="sticker-qr-wrap">${qrSvg}</div>` +
      `<div class="sticker-qr-note">SCAN FOR SPECS</div>` +
      `</div>` +
      `<div class="sticker-info-col">` +
      `<div class="sticker-brand-row">` +
      `<span class="sticker-brand">FuTECH</span>` +
      `<span class="sticker-unit-id">ASSET TAG</span>` +
      `</div>` +
      `<div class="sticker-asset-main">${esc(assetTag || "#" + id)}</div>` +
      `<div class="sticker-meta">${esc(meta)}</div>` +
      (specsLine ? `<div class="sticker-specs">${esc(specsLine)}</div>` : "") +
      `<div class="sticker-serial-sub">S/N: ${esc(serial || "Not recorded")}</div>` +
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
        .sticker-qr-col { width: 35mm; }
        .sticker-qr-wrap { width: 33mm; height: 33mm; }
        .sticker-brand { font-size: 8.5pt; }
        .sticker-unit-id { font-size: 7pt; }
        .sticker-asset-main { font-size: 12.5pt; }
        .sticker-meta { font-size: 8.2pt; }
        .sticker-specs { font-size: 7.4pt; }
        .sticker-serial-sub { font-size: 7.4pt; }
        .sticker-qr-note { font-size: 5.5pt; }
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
        .sticker-qr-col { width: 37mm; }
        .sticker-qr-wrap { width: 35mm; height: 35mm; }
        .sticker-brand { font-size: 9pt; }
        .sticker-unit-id { font-size: 7.2pt; }
        .sticker-asset-main { font-size: 13pt; }
        .sticker-meta { font-size: 8.5pt; }
        .sticker-specs { font-size: 7.6pt; }
        .sticker-serial-sub { font-size: 7.6pt; }
        .sticker-qr-note { font-size: 5.8pt; }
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
        .sticker-qr-col { width: 27mm; }
        .sticker-qr-wrap { width: 25.5mm; height: 25.5mm; }
        .sticker-brand { font-size: 7.5pt; }
        .sticker-unit-id { font-size: 6pt; }
        .sticker-asset-main { font-size: 10pt; }
        .sticker-meta { font-size: 6.8pt; }
        .sticker-specs { font-size: 6.2pt; }
        .sticker-serial-sub { font-size: 6.2pt; }
        .sticker-qr-note { font-size: 4.8pt; }
      `;
    }

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>FuTECH Screen QR Labels</title>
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
    font-weight: 700;
    color: #475569;
  }
  .sticker-asset-main {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-weight: 800;
    color: #000000;
    line-height: 1.15;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    margin-top: 1.2mm;
  }
  .sticker-meta {
    color: #1f2937;
    font-weight: 600;
    line-height: 1.25;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sticker-specs {
    color: #475569;
    line-height: 1.2;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sticker-serial-sub {
    margin-top: auto;
    padding-top: 1mm;
    border-top: 0.25mm solid #cbd5e1;
    color: #334155;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-weight: 600;
    line-height: 1.2;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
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
        width: 124px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
      }
      .label-preview-stage .sticker-70x40 .sticker-qr-col {
        width: 96px;
      }
      .label-preview-stage .sticker-qr-wrap {
        width: 118px;
        height: 118px;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #ffffff;
      }
      .label-preview-stage .sticker-70x40 .sticker-qr-wrap {
        width: 92px;
        height: 92px;
      }
      .label-preview-stage .sticker-qr-wrap svg {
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
        font-size: 9.5px;
        font-weight: 700;
        color: #64748b;
      }
      .label-preview-stage .sticker-asset-main {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 16px;
        font-weight: 800;
        color: #0f172a;
        line-height: 1.2;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        margin-top: 6px;
      }
      .label-preview-stage .sticker-70x40 .sticker-asset-main {
        font-size: 12.5px;
      }
      .label-preview-stage .sticker-meta {
        font-size: 11px;
        font-weight: 600;
        line-height: 1.3;
        color: #334155;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        margin-top: 3px;
      }
      .label-preview-stage .sticker-70x40 .sticker-meta {
        font-size: 9.5px;
      }
      .label-preview-stage .sticker-specs {
        font-size: 10px;
        line-height: 1.25;
        color: #64748b;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .label-preview-stage .sticker-70x40 .sticker-specs {
        font-size: 8.5px;
      }
      .label-preview-stage .sticker-serial-sub {
        margin-top: auto;
        padding-top: 6px;
        border-top: 1px solid #e2e8f0;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 10px;
        font-weight: 600;
        line-height: 1.25;
        color: #475569;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .label-preview-stage .sticker-70x40 .sticker-serial-sub {
        font-size: 8.5px;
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
              <h5 class="modal-title" id="labelPrintModalTitle">Print Screen QR Labels</h5>
              <div class="small text-muted">Each label includes the permanent QR code and automated Asset Tag.</div>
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
              <button type="button" class="btn btn-primary" id="labelPrintConfirmBtn">Print QR Labels</button>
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
      const sampleUrl = buildPermanentUnitUrl(activeUnits[0], baseOverride);
      const displayUrl = sampleUrl.split("#")[0];
      urlInfo.innerHTML = `QR scan URL: <code>${esc(displayUrl)}</code> <span class="text-muted">(+ embedded offline specs)</span>`;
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
        iframe.contentWindow.print();
      }
    }, 150);
  }

  function openPrintDialog(units, labels) {
    const list = Array.isArray(units)
      ? units.filter((u) => u && u.id)
      : units && units.id
        ? [units]
        : [];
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

  let scannerModalInstance = null;
  let scannerStream = null;
  let scannerTimer = null;
  let scannerOnDetect = null;
  let scannerDetector = null;
  let scannerDetectorChecked = false;

  async function getNativeQrDetector() {
    if (scannerDetectorChecked) {
      return scannerDetector;
    }
    scannerDetectorChecked = true;
    if (typeof window === "undefined" || !("BarcodeDetector" in window)) {
      return null;
    }
    try {
      if (typeof window.BarcodeDetector.getSupportedFormats === "function") {
        const formats = await window.BarcodeDetector.getSupportedFormats();
        if (!Array.isArray(formats) || !formats.includes("qr_code")) {
          return null;
        }
      }
      scannerDetector = new window.BarcodeDetector({ formats: ["qr_code"] });
      return scannerDetector;
    } catch (_) {
      return null;
    }
  }

  async function decodeQrFromSource(source, srcWidth, srcHeight, canvas) {
    if (!source || !srcWidth || !srcHeight) {
      return "";
    }
    const detector = await getNativeQrDetector();
    if (detector) {
      try {
        const hits = await detector.detect(source);
        if (Array.isArray(hits) && hits.length > 0 && hits[0].rawValue) {
          return String(hits[0].rawValue).trim();
        }
      } catch (_) {
        // Fall through to jsQR
      }
    }
    const jsQrFn =
      (typeof window !== "undefined" && window.jsQR) ||
      (root && root.jsQR) ||
      null;
    if (typeof jsQrFn !== "function" || !canvas) {
      return "";
    }
    const maxDim = 720;
    const scale = Math.min(1, maxDim / Math.max(srcWidth, srcHeight));
    const w = Math.max(1, Math.round(srcWidth * scale));
    const h = Math.max(1, Math.round(srcHeight * scale));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return "";
    ctx.drawImage(source, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const decoded = jsQrFn(imgData.data, w, h, {
      inversionAttempts: "attemptBoth",
    });
    return decoded && decoded.data ? String(decoded.data).trim() : "";
  }

  function stopScannerCamera() {
    if (scannerTimer) {
      window.clearTimeout(scannerTimer);
      scannerTimer = null;
    }
    if (scannerStream) {
      try {
        scannerStream.getTracks().forEach((t) => t.stop());
      } catch (_) {
        // Ignore cleanup errors
      }
      scannerStream = null;
    }
    const video = document.getElementById("qrScannerVideo");
    if (video) {
      video.srcObject = null;
    }
  }

  function setScannerStatus(message, tone = "muted") {
    const box = document.getElementById("qrScannerStatus");
    if (!box) return;
    if (!message) {
      box.className = "d-none";
      box.textContent = "";
      return;
    }
    if (tone === "info" || tone === "warning" || tone === "danger") {
      box.className = `alert alert-${tone} py-2 px-3 mt-2 mb-0 small`;
    } else {
      box.className = "small text-muted mt-2";
    }
    box.textContent = message;
  }

  function deliverScannedValue(rawValue) {
    const val = String(rawValue || "").trim();
    if (!val) return;
    const cb = scannerOnDetect;
    stopScannerCamera();
    if (scannerModalInstance) {
      scannerModalInstance.hide();
    }
    if (typeof cb === "function") {
      cb(val);
    }
  }

  async function startScannerCamera(deviceId = "") {
    const modalEl = document.getElementById("qrScannerModal");
    if (!modalEl) return;
    const stage = modalEl.querySelector(".qr-scanner-stage");
    const video = modalEl.querySelector("#qrScannerVideo");
    const canvas = modalEl.querySelector("#qrScannerCanvas");
    const camSel = modalEl.querySelector("#qrCameraSelect");
    const manualInput = modalEl.querySelector("#qrManualInput");

    stopScannerCamera();

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      if (stage) stage.classList.add("d-none");
      setScannerStatus(
        "Camera access requires HTTPS (such as your Netlify URL) or localhost. Upload a QR image or enter an Asset Tag below.",
        "info",
      );
      if (manualInput) manualInput.focus();
      return;
    }

    if (stage) stage.classList.remove("d-none");
    setScannerStatus("Starting camera…");

    const constraints = {
      video: deviceId
        ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
        : { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    };

    try {
      scannerStream = await navigator.mediaDevices.getUserMedia(constraints);
      if (!modalEl.classList.contains("show")) {
        stopScannerCamera();
        return;
      }
      video.srcObject = scannerStream;
      await video.play().catch(() => {});
      setScannerStatus("Point your camera at a FuTECH screen QR label.");

      if (navigator.mediaDevices.enumerateDevices && camSel) {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const videoDevices = devices.filter((d) => d.kind === "videoinput");
          if (videoDevices.length > 1) {
            const activeTrack = scannerStream.getVideoTracks()[0];
            const activeId =
              (activeTrack && activeTrack.getSettings && activeTrack.getSettings().deviceId) ||
              deviceId;
            camSel.innerHTML = videoDevices
              .map(
                (d, idx) =>
                  `<option value="${esc(d.deviceId)}" ${d.deviceId === activeId ? "selected" : ""}>${esc(d.label || `Camera ${idx + 1}`)}</option>`,
              )
              .join("");
            camSel.classList.remove("d-none");
          } else {
            camSel.classList.add("d-none");
          }
        } catch (_) {
          camSel.classList.add("d-none");
        }
      }

      const pollFrame = async () => {
        if (!scannerStream || !modalEl.classList.contains("show")) {
          return;
        }
        if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
          const hit = await decodeQrFromSource(
            video,
            video.videoWidth,
            video.videoHeight,
            canvas,
          );
          if (hit) {
            deliverScannedValue(hit);
            return;
          }
        }
        scannerTimer = window.setTimeout(pollFrame, 180);
      };
      scannerTimer = window.setTimeout(pollFrame, 220);
    } catch (err) {
      if (stage) stage.classList.add("d-none");
      const name = (err && err.name) || "";
      if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        setScannerStatus(
          "No camera was detected on this desktop. You can upload a QR image below, or type / USB-scan an Asset Tag.",
          "info",
        );
      } else if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setScannerStatus(
          "Camera access was blocked by your browser. Allow camera permission in the address bar, or upload a QR image below.",
          "warning",
        );
      } else {
        setScannerStatus(
          "Could not start camera (" + (err?.message || name || "unavailable") + "). Upload a QR image or enter an Asset Tag below.",
          "warning",
        );
      }
      if (manualInput) manualInput.focus();
    }
  }

  function ensureScannerModal() {
    let modalEl = document.getElementById("qrScannerModal");
    if (modalEl) {
      return modalEl;
    }

    modalEl = document.createElement("div");
    modalEl.id = "qrScannerModal";
    modalEl.className = "modal fade";
    modalEl.tabIndex = -1;
    modalEl.setAttribute("aria-labelledby", "qrScannerModalTitle");
    modalEl.setAttribute("aria-hidden", "true");
    modalEl.innerHTML = `
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content">
          <div class="modal-header">
            <div>
              <h5 class="modal-title" id="qrScannerModalTitle">Scan Screen QR Code</h5>
              <div class="small text-muted">Use your camera, upload a QR image, or enter an Asset Tag.</div>
            </div>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
          </div>
          <div class="modal-body">
            <div class="qr-scanner-stage">
              <video id="qrScannerVideo" autoplay playsinline muted></video>
              <div class="qr-scanner-frame" aria-hidden="true"></div>
            </div>
            <canvas id="qrScannerCanvas" class="d-none"></canvas>
            <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-2">
              <select id="qrCameraSelect" class="form-select form-select-sm d-none" style="max-width:220px" aria-label="Select camera"></select>
              <label class="btn btn-sm btn-outline-primary mb-0 ms-auto" for="qrImageFileInput">Upload QR Image</label>
              <input type="file" id="qrImageFileInput" accept="image/*" class="d-none">
            </div>
            <div id="qrScannerStatus" class="small text-muted mt-2"></div>
            <form id="qrManualForm" class="d-flex gap-2 mt-3">
              <input type="text" class="form-control form-control-sm" id="qrManualInput" placeholder="Or scan with USB scanner / enter Asset Tag (e.g. SS-2026-0001)" autocomplete="off">
              <button type="submit" class="btn btn-sm btn-primary">Look Up</button>
            </form>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Close</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modalEl);

    modalEl.addEventListener("shown.bs.modal", () => {
      startScannerCamera();
    });
    modalEl.addEventListener("hidden.bs.modal", () => {
      stopScannerCamera();
    });

    const camSel = modalEl.querySelector("#qrCameraSelect");
    camSel.addEventListener("change", () => {
      startScannerCamera(camSel.value);
    });

    const fileInput = modalEl.querySelector("#qrImageFileInput");
    fileInput.addEventListener("change", () => {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = "";
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = async () => {
          const canvas = modalEl.querySelector("#qrScannerCanvas");
          const decoded = await decodeQrFromSource(img, img.naturalWidth, img.naturalHeight, canvas);
          if (decoded) {
            deliverScannedValue(decoded);
          } else {
            setScannerStatus(
              "No QR code could be read from that image. Try a clearer crop or enter the Asset Tag below.",
              "warning",
            );
          }
        };
        img.onerror = () => {
          setScannerStatus("Unable to read that image file.", "warning");
        };
        img.src = String(reader.result || "");
      };
      reader.readAsDataURL(file);
    });

    const manualForm = modalEl.querySelector("#qrManualForm");
    manualForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = modalEl.querySelector("#qrManualInput");
      const val = input ? input.value.trim() : "";
      if (!val) {
        if (input) input.focus();
        return;
      }
      deliverScannedValue(val);
    });

    return modalEl;
  }

  function openScannerModal(onDetect) {
    scannerOnDetect = typeof onDetect === "function" ? onDetect : null;
    const modalEl = ensureScannerModal();
    const manualInput = modalEl.querySelector("#qrManualInput");
    if (manualInput) manualInput.value = "";
    const camSel = modalEl.querySelector("#qrCameraSelect");
    if (camSel) camSel.classList.add("d-none");
    setScannerStatus("Starting camera…");

    if (typeof window !== "undefined" && window.bootstrap && window.bootstrap.Modal) {
      if (!scannerModalInstance) {
        scannerModalInstance = new window.bootstrap.Modal(modalEl);
      }
      scannerModalInstance.show();
    }
  }

  const UnitCodes = {
    getBaseUrl,
    encodeUnitSnapshot,
    decodeUnitSnapshot,
    buildPermanentUnitUrl,
    renderQrSvg,
    parseScannedCode,
    renderOverviewCard,
    openPrintDialog,
    openScannerModal,
    _buildPrintDocumentHtml: buildPrintDocumentHtml,
  };

  if (typeof root !== "undefined") {
    root.UnitCodes = UnitCodes;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = UnitCodes;
  }
})(typeof window !== "undefined" ? window : globalThis);
