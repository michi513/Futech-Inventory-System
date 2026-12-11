"use strict";

(function () {
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }

  const $ = (id) => document.getElementById(id);
  const esc = (v) =>
    String(v ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");

  const statusLabels = {
    in_stock: "In Stock",
    on_demo: "On Demo",
    on_rental: "On Rental",
    deployed: "Deployed",
    under_repair: "Under Repair",
    sold: "Sold",
    retired: "Retired",
  };
  const statusKinds = {
    in_stock: "success",
    on_demo: "demo",
    on_rental: "rental",
    deployed: "info",
    under_repair: "repair",
    sold: "sold",
    retired: "retired",
  };
  const conditionLabels = {
    new: "New",
    used: "Demo / Used",
    defective: "Defective",
  };
  const touchLabels = {
    touch: "Touch",
    non_touch: "Non-touch",
  };
  const orientationLabels = {
    landscape: "Landscape",
    portrait: "Portrait",
    both: "Convertible (Landscape / Portrait)",
    convertible: "Convertible (Landscape / Portrait)",
  };
  const ioLabels = {
    indoor: "Indoor",
    outdoor: "Outdoor",
    both: "Indoor / Outdoor",
  };

  function statusBadge(status) {
    if (!status) return "";
    return `<span class="pill pill-${statusKinds[status] || "neutral"}">${esc(statusLabels[status] || status)}</span>`;
  }

  function specItem(label, value, wide = false) {
    return `<div class="${wide ? "detail-wide" : ""}"><div class="detail-label">${esc(label)}</div><div class="detail-value">${esc(value || "Not recorded")}</div></div>`;
  }

  function getCacheKey(unitId, tag) {
    const keyPart = String(tag || unitId || "").trim().toUpperCase();
    return keyPart ? `futech_scan_cache_${keyPart}` : "";
  }

  function readCachedUnit(cacheKey) {
    if (!cacheKey) return null;
    try {
      const raw = localStorage.getItem(cacheKey);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function writeCachedUnit(unit) {
    if (!unit || !unit.asset_tag) return;
    const keys = [
      getCacheKey(unit.id, unit.asset_tag),
      getCacheKey(unit.id, ""),
    ].filter(Boolean);
    for (const k of keys) {
      try {
        localStorage.setItem(k, JSON.stringify(unit));
      } catch (_) {
        // Ignore storage quota errors
      }
    }
  }

  function renderUnit(u, sourceMode, authState) {
    const body = $("scanBody");
    const badge = $("scanModeBadge");
    if (!body) return;

    if (badge) {
      if (sourceMode === "live") {
        badge.className = "pill pill-success";
        badge.textContent = "Live Specifications";
      } else {
        badge.className = "pill pill-demo";
        badge.textContent = "Offline Snapshot";
      }
    }

    const alertBox = $("scanAlert");
    if (alertBox) {
      if (sourceMode === "offline") {
        alertBox.textContent =
          "Offline View — Showing saved unit specifications. Connect to the internet to fetch the latest live record or edit.";
        alertBox.classList.remove("d-none");
      } else {
        alertBox.classList.add("d-none");
      }
    }

    const featuresText = Array.isArray(u.features)
      ? u.features
          .map((f) => (typeof f === "string" ? f : f?.name))
          .filter(Boolean)
          .join(", ")
      : "";

    const unitId = Number(u.id) || Number(new URLSearchParams(location.search).get("id")) || null;
    const editTarget = unitId ? `units.html?screen=${unitId}&edit=1` : "units.html";
    const viewTarget = unitId ? `units.html?screen=${unitId}` : "units.html";
    const loginEditUrl = `login.html?next=${encodeURIComponent(editTarget)}`;
    const loginViewUrl = `login.html?next=${encodeURIComponent(viewTarget)}`;

    const isSignedIn = Boolean(authState && authState.user);
    const canEdit = isSignedIn && ["admin", "staff"].includes(authState.user.role);

    let editButtonHtml = "";
    let helperNote = "";
    if (!isSignedIn) {
      editButtonHtml = `<a class="btn btn-primary" href="${esc(loginEditUrl)}">Log In to Edit Unit</a>`;
      helperNote = "Viewing read-only specifications. Sign in to edit or record movements.";
    } else if (canEdit) {
      editButtonHtml = `<a class="btn btn-primary" href="${esc(editTarget)}">Edit Unit</a>`;
      helperNote = `Signed in as ${esc(authState.user.name)}.`;
    } else {
      helperNote = `Signed in as ${esc(authState.user.name)} (read-only viewer role).`;
    }

    const workspaceHref = isSignedIn ? viewTarget : loginViewUrl;

    body.innerHTML =
      `<section class="scan-card">` +
      `<div class="scan-hero">` +
      `<div>` +
      `<div class="eyebrow mb-1">ASSET TAG</div>` +
      `<div class="scan-asset-tag">${esc(u.asset_tag || "Screen Specifications")}</div>` +
      `<div class="text-muted mt-1">${esc(u.model_name || "Digital Display")}${u.screen_size ? ` · ${esc(u.screen_size)}` : ""}</div>` +
      `</div>` +
      `<div class="d-flex flex-column align-items-end gap-1">` +
      statusBadge(u.status) +
      (u.location_name
        ? `<div class="small text-muted">${esc(u.location_name)}</div>`
        : "") +
      `</div>` +
      `</div>` +
      `<div class="scan-section-title">Identification &amp; Current Status</div>` +
      `<div class="detail-grid">` +
      specItem("Asset Tag", u.asset_tag) +
      specItem("Serial Number", u.serial_number) +
      specItem("Screen Status", statusLabels[u.status] || u.status) +
      specItem("Condition", conditionLabels[u.condition_status] || u.condition_status) +
      specItem("Current Location", u.location_name) +
      specItem("Color", u.color) +
      `</div>` +
      `<div class="scan-section-title">Display Specifications</div>` +
      `<div class="detail-grid">` +
      specItem("Screen Type", u.model_name) +
      specItem("Category", u.category_name) +
      specItem("Screen Size", u.screen_size) +
      specItem("Displays", u.screen_displays === "dual" ? "Dual" : u.screen_displays === "single" ? "Single" : u.screen_displays) +
      specItem("Touch Capability", touchLabels[u.touch_capability] || u.touch_capability) +
      specItem("Orientation", orientationLabels[u.orientation] || u.orientation) +
      specItem("Environment", ioLabels[u.indoor_outdoor] || u.indoor_outdoor) +
      specItem("Features", featuresText, true) +
      `</div>` +
      `<div class="scan-section-title">Hardware Specifications</div>` +
      `<div class="detail-grid">` +
      specItem("Operating System", u.os_name) +
      specItem("OS Version", u.os_version) +
      specItem("Processor / CPU", u.processor) +
      specItem("Architecture", u.architecture) +
      specItem("RAM", u.ram) +
      specItem("Storage Capacity", u.storage_capacity) +
      `</div>` +
      `</section>` +
      `<section class="scan-card">` +
      `<div class="scan-action-bar">` +
      `<div class="small text-muted">${helperNote}</div>` +
      `<div class="d-flex flex-wrap gap-2">` +
      `<a class="btn btn-outline-secondary" href="${esc(workspaceHref)}">Open Inventory Workspace</a>` +
      editButtonHtml +
      `</div>` +
      `</div>` +
      `</section>`;
  }

  function renderUnavailable(message) {
    const badge = $("scanModeBadge");
    if (badge) {
      badge.className = "pill pill-repair";
      badge.textContent = "Unavailable";
    }
    const body = $("scanBody");
    if (body) {
      body.innerHTML =
        `<section class="scan-card text-center py-4">` +
        `<h2 class="h5 mb-2">Unable to load screen specifications</h2>` +
        `<p class="text-muted mb-3">${esc(message || "Scan a valid FuTECH unit QR code or connect to the internet.")}</p>` +
        `<a class="btn btn-primary" href="login.html">Go to Login</a>` +
        `</section>`;
    }
  }

  async function checkSessionSilently() {
    try {
      const res = await fetch("../api/auth.php?action=me");
      if (!res.ok) return { user: null };
      const data = await res.json();
      if (data && data.success && data.user) {
        return { user: data.user };
      }
    } catch (_) {
      // Offline or unauthenticated
    }
    return { user: null };
  }

  async function init() {
    const qs = new URLSearchParams(location.search);
    const unitId = (qs.get("id") || "").trim();
    const tag = (qs.get("tag") || "").trim();
    const hashSnapshot =
      window.UnitCodes && typeof window.UnitCodes.decodeUnitSnapshot === "function"
        ? window.UnitCodes.decodeUnitSnapshot(location.hash)
        : null;
    if (hashSnapshot && unitId && !hashSnapshot.id) {
      hashSnapshot.id = Number(unitId);
    }

    const cacheKey = getCacheKey(unitId, tag || hashSnapshot?.asset_tag || "");
    const cached = readCachedUnit(cacheKey);
    const fallbackUnit = cached || hashSnapshot;

    const authPromise = checkSessionSilently();

    if (fallbackUnit) {
      renderUnit(fallbackUnit, "offline", { user: null });
    }

    const effectiveTag = tag || fallbackUnit?.asset_tag || "";
    let liveUnit = null;
    let fetchError = "";

    if (effectiveTag) {
      try {
        const q = new URLSearchParams({ tag: effectiveTag });
        if (unitId) q.set("id", unitId);
        const res = await fetch(`../api/public_unit.php?${q.toString()}`);
        const data = await res.json();
        if (res.ok && data && data.success && data.unit) {
          liveUnit = data.unit;
          writeCachedUnit(liveUnit);
        } else {
          fetchError = (data && data.error) || "Screen not found.";
        }
      } catch (_) {
        fetchError = "Offline — unable to reach server.";
      }
    } else {
      fetchError = "No asset tag was provided in this QR link.";
    }

    const authState = await authPromise;

    if (liveUnit) {
      renderUnit(liveUnit, "live", authState);
    } else if (fallbackUnit) {
      renderUnit(fallbackUnit, "offline", authState);
    } else {
      renderUnavailable(fetchError);
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
