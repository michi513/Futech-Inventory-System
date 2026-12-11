"use strict";

let currentUser = null;
let allModels = [];
let allModelsCatalog = [];
let filteredModels = [];
let osList = [];
let categoryList = [];
let modelModalInstance = null;
const sortState = { key: "model_name", dir: "asc" };

const notify = (msg, danger = false) => {
  if (window.Futech?.notify) window.Futech.notify(msg, danger);
};

document.addEventListener("DOMContentLoaded", async () => {
  modelModalInstance = new bootstrap.Modal(document.getElementById("modelModal"));
  await checkAuth();

  document.getElementById("logoutBtn").addEventListener("click", logout);

  const qs = new URLSearchParams(location.search);
  const lowBox = document.getElementById("lowStockOnly");
  if (lowBox && qs.get("low_stock") === "1") {
    lowBox.checked = true;
  }

  document.getElementById("addModelBtn").addEventListener("click", () => {
    resetModelForm();
    document.getElementById("modelModalTitle").textContent = "Add Screen Type";
    checkModelDuplicate();
    modelModalInstance.show();
  });

  [
    "modelName",
    "screenSize",
    "categorySelect",
    "osSelect",
    "screenDisplays",
    "touchCapability",
    "orientation",
    "indoorOutdoor",
  ].forEach((fieldId) => {
    const el = document.getElementById(fieldId);
    if (!el) return;
    el.addEventListener(el.tagName === "SELECT" ? "change" : "input", checkModelDuplicate);
  });

  document.getElementById("modelForm").addEventListener("submit", handleSaveModel);
  document.getElementById("searchInput").addEventListener("input", debounce(loadModels, 280));
  if (lowBox) {
    lowBox.addEventListener("change", loadModels);
  }
  document.getElementById("exportModelsCsvBtn").addEventListener("click", () => {
    window.TableTools.exportCsv(
      `screen-types-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        { label: "Screen Type", key: "model_name" },
        { label: "Prefix", value: (m) => m.resolved_prefix || m.serial_prefix || "" },
        { label: "Screen Size", key: "screen_size" },
        { label: "Category", key: "category_name" },
        { label: "OS", key: "os_name" },
        { label: "Displays", key: "screen_displays" },
        { label: "Touch", key: "touch_capability" },
        { label: "Orientation", key: "orientation" },
        { label: "Environment", key: "indoor_outdoor" },
        { label: "Default CPU", key: "default_processor" },
        { label: "Default RAM", key: "default_ram" },
        { label: "Default Storage", key: "default_storage_capacity" },
        { label: "Default OS Ver", key: "default_os_version" },
        { label: "Default Arch", key: "default_architecture" },
        { label: "Total Units", key: "total_units" },
        { label: "In Stock", key: "in_stock_count" },
        { label: "On Demo", key: "on_demo_count" },
        { label: "On Rental", key: "on_rental_count" },
        { label: "Deployed", key: "deployed_count" },
        { label: "Under Repair", key: "repair_count" },
        { label: "Sold", key: "sold_count" },
        { label: "Reorder Level", key: "reorder_level" },
        { label: "Low Stock", value: (m) => (m.is_low_stock ? "Yes" : "No") },
      ],
      filteredModels,
    );
  });

  document.getElementById("modelsTableBody").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-model-act]");
    if (!btn) return;
    const id = Number(btn.dataset.id);
    if (btn.dataset.modelAct === "edit") editModel(id);
    else if (btn.dataset.modelAct === "delete") deleteModel(id);
  });

  await Promise.all([loadLookups(), loadModels()]);
});

async function checkAuth() {
  try {
    const res = await fetch("../api/auth.php?action=me");
    if (!res.ok) {
      window.location.href = "login.html";
      return;
    }
    const data = await res.json();
    if (!data.success) {
      window.location.href = "login.html";
      return;
    }
    currentUser = data.user;
    if (typeof mountShell === "function") mountShell("screen_types", currentUser);

    if (!["admin", "staff"].includes(currentUser.role)) {
      document.getElementById("addModelBtn").style.display = "none";
    }
  } catch (_) {
    window.location.href = "login.html";
  }
}

async function logout() {
  await fetch("../api/auth.php?action=logout", { method: "POST" }).catch(() => {});
  window.location.href = "login.html";
}

async function loadLookups() {
  try {
    const [osRes, catRes] = await Promise.all([
      fetch("../api/lookups.php?type=operating_systems").then((r) => r.json()),
      fetch("../api/lookups.php?type=categories").then((r) => r.json()),
    ]);

    if (osRes.success) {
      osList = osRes.items || [];
      document.getElementById("osSelect").innerHTML = osList
        .map((i) => `<option value="${i.id}">${escapeHtml(i.name)}</option>`)
        .join("");
    }
    if (catRes.success) {
      categoryList = catRes.items || [];
      document.getElementById("categorySelect").innerHTML = categoryList
        .map((i) => `<option value="${i.id}">${escapeHtml(i.name)}</option>`)
        .join("");
    }
  } catch (err) {
    notify(err.message || "Failed to load categories and OS options.", true);
  }
}

async function loadModels() {
  const search = document.getElementById("searchInput").value.trim();
  const lowOnly = document.getElementById("lowStockOnly")?.checked;
  const q = new URLSearchParams();
  if (search) q.set("search", search);
  if (lowOnly) q.set("low_stock", "1");

  const res = await fetch(`../api/models.php?${q.toString()}`);
  const data = await res.json();
  if (!data.success) {
    notify(data.error || "Unable to load screen types.", true);
    return;
  }
  allModels = data.models || [];
  if (!search && !lowOnly) {
    allModelsCatalog = allModels;
  } else {
    loadModelsCatalog();
  }
  renderModels();
}

async function loadModelsCatalog() {
  try {
    const res = await fetch("../api/models.php");
    const data = await res.json();
    if (data.success && Array.isArray(data.models)) {
      allModelsCatalog = data.models;
    }
  } catch (_) {}
}

function normOrient(val) {
  return val === "convertible" ? "both" : String(val || "portrait");
}

function formatOrientShort(val) {
  const o = normOrient(val);
  if (o === "landscape") return "Landscape";
  if (o === "both") return "Convertible (L/P)";
  return "Portrait";
}

function checkModelDuplicate() {
  const notice = document.getElementById("modelDuplicateNotice");
  const saveBtn = document.getElementById("saveModelBtn");
  const id = Number(document.getElementById("modelId")?.value || 0);
  const name = (document.getElementById("modelName")?.value || "").trim().toLowerCase();
  const size = (document.getElementById("screenSize")?.value || "").trim().toLowerCase();
  const catId = String(document.getElementById("categorySelect")?.value || "");
  const osId = String(document.getElementById("osSelect")?.value || "");
  const displays = String(document.getElementById("screenDisplays")?.value || "single");
  const touch = String(document.getElementById("touchCapability")?.value || "non_touch");
  const orient = normOrient(document.getElementById("orientation")?.value);
  const env = String(document.getElementById("indoorOutdoor")?.value || "indoor");

  const catalog = (allModelsCatalog.length ? allModelsCatalog : allModels).filter(
    (m) => Number(m.id) !== id,
  );

  if (!name) {
    if (notice) notice.className = "alert d-none mb-3";
    if (saveBtn) saveBtn.disabled = false;
    return false;
  }

  const exactMatch = catalog.find(
    (m) =>
      String(m.model_name || "").trim().toLowerCase() === name &&
      String(m.screen_size || "").trim().toLowerCase() === size &&
      String(m.category_id || "") === catId &&
      String(m.os_id || "") === osId &&
      String(m.screen_displays || "single") === displays &&
      String(m.touch_capability || "non_touch") === touch &&
      normOrient(m.orientation) === orient &&
      String(m.indoor_outdoor || "indoor") === env,
  );

  if (exactMatch) {
    if (notice) {
      notice.className = "alert alert-danger mb-3";
      notice.textContent = `Duplicate screen type detected: "${exactMatch.model_name}"${exactMatch.screen_size ? ` (${exactMatch.screen_size})` : ""} with these exact specifications already exists.`;
    }
    if (saveBtn) saveBtn.disabled = true;
    return true;
  }

  const sameNameSize = catalog.filter(
    (m) =>
      String(m.model_name || "").trim().toLowerCase() === name &&
      String(m.screen_size || "").trim().toLowerCase() === size,
  );

  if (sameNameSize.length) {
    const variants = sameNameSize
      .slice(0, 3)
      .map(
        (m) =>
          `${m.category_name || "Category"} / ${m.os_name || "OS"} / ${m.screen_displays === "dual" ? "Dual" : "Single"} / ${m.touch_capability === "touch" ? "Touch" : "Non-touch"} / ${formatOrientShort(m.orientation)}`,
      )
      .join("; ");
    const extra = sameNameSize.length > 3 ? ` (+${sameNameSize.length - 3} more)` : "";
    if (notice) {
      notice.className = "alert alert-warning mb-3";
      notice.textContent = `Heads up: ${sameNameSize.length} screen type variant${sameNameSize.length === 1 ? "" : "s"} already use "${sameNameSize[0].model_name}"${size ? ` (${sameNameSize[0].screen_size})` : ""}: ${variants}${extra}. Make sure your specs differ intentionally.`;
    }
    if (saveBtn) saveBtn.disabled = false;
    return false;
  }

  if (notice) notice.className = "alert d-none mb-3";
  if (saveBtn) saveBtn.disabled = false;
  return false;
}

function renderModels() {
  const tbody = document.getElementById("modelsTableBody");
  const canEdit = currentUser && ["admin", "staff"].includes(currentUser.role);
  const canDelete = currentUser && currentUser.role === "admin";

  filteredModels = [...allModels];
  if (sortState.key && window.TableTools?.compareValues) {
    filteredModels.sort((a, b) =>
      window.TableTools.compareValues(a[sortState.key], b[sortState.key], sortState.dir),
    );
  }

  if (filteredModels.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="9" class="text-center py-4 text-muted">No screen types match these filters.</td></tr>';
  } else {
    tbody.innerHTML = filteredModels
      .map((m) => {
        const displayLabel = m.screen_displays === "dual" ? "Dual" : "Single";
        const touchLabel = m.touch_capability === "touch" ? "Touch" : "Non-touch";
        const envLabel =
          m.indoor_outdoor === "outdoor"
            ? "Outdoor"
            : m.indoor_outdoor === "both"
              ? "Indoor/Outdoor"
              : "Indoor";
        const orientLabel = formatOrientShort(m.orientation);
        const prefixBadge = m.resolved_prefix
          ? `<span class="badge bg-light text-secondary border ms-1">${escapeHtml(m.resolved_prefix)}</span>`
          : "";
        const defaultSpecsLine = [m.default_processor, m.default_ram, m.default_storage_capacity]
          .filter(Boolean)
          .join(" · ");
        const activeCounts = `${Number(m.on_demo_count || 0)} Demo · ${Number(m.on_rental_count || 0)} Rental · ${Number(m.deployed_count || 0)} Dep`;

        return `
      <tr>
        <td>
          <strong><a href="units.html?model_id=${m.id}" class="text-decoration-none text-dark">${escapeHtml(m.model_name)}</a></strong>${prefixBadge}
          <div class="small text-muted">${escapeHtml(m.screen_size || "Size not set")}</div>
          ${defaultSpecsLine ? `<div class="cell-secondary">${escapeHtml(defaultSpecsLine)}</div>` : ""}
        </td>
        <td>
          <span class="badge bg-light text-dark border">${escapeHtml(m.category_name || "—")}</span>
          <div class="small text-muted mt-1">${escapeHtml(m.os_name || "—")}</div>
        </td>
        <td class="small">
          <div>${displayLabel} · ${touchLabel}</div>
          <div class="text-muted">${orientLabel} · ${envLabel}</div>
        </td>
        <td><strong>${Number(m.total_units || 0)}</strong></td>
        <td>
          <span class="pill ${m.is_low_stock ? "pill-warn" : Number(m.in_stock_count) > 0 ? "pill-success" : "pill-neutral"}">${Number(m.in_stock_count || 0)}</span>
          ${m.is_low_stock ? `<div class="cell-secondary text-danger fw-semibold">Low (&le; ${m.reorder_level})</div>` : Number(m.reorder_level) > 0 ? `<div class="cell-secondary">Min ${m.reorder_level}</div>` : ""}
        </td>
        <td class="small text-muted">${activeCounts}</td>
        <td>${Number(m.repair_count || 0) > 0 ? `<span class="pill pill-repair">${m.repair_count}</span>` : "0"}</td>
        <td>${Number(m.sold_count || 0)}</td>
        <td class="text-end">
          <div class="d-inline-flex gap-1">
            ${canEdit ? `<button type="button" class="btn btn-sm btn-outline-secondary" data-model-act="edit" data-id="${m.id}">Edit</button>` : ""}
            ${canDelete ? `<button type="button" class="btn btn-sm btn-outline-danger" data-model-act="delete" data-id="${m.id}"${Number(m.total_units) > 0 ? ' disabled title="Has units"' : ""}>Delete</button>` : ""}
          </div>
        </td>
      </tr>`;
      })
      .join("");
  }

  if (window.TableTools?.bindSortHeaders) {
    window.TableTools.bindSortHeaders(
      document.getElementById("modelsTableHost"),
      sortState,
      renderModels,
    );
  }
}

function resetModelForm() {
  document.getElementById("modelForm").reset();
  document.getElementById("modelId").value = "";
  document.getElementById("modelFormError").classList.add("d-none");
  const notice = document.getElementById("modelDuplicateNotice");
  if (notice) notice.className = "alert d-none mb-3";
  const btn = document.getElementById("saveModelBtn");
  if (btn) btn.disabled = false;
}

function editModel(id) {
  const m = allModels.find((x) => Number(x.id) === Number(id));
  if (!m) return;
  resetModelForm();
  document.getElementById("modelId").value = m.id;
  document.getElementById("modelName").value = m.model_name;
  document.getElementById("serialPrefix").value = m.serial_prefix || "";
  document.getElementById("screenSize").value = m.screen_size || "";
  document.getElementById("categorySelect").value = m.category_id;
  document.getElementById("osSelect").value = m.os_id;
  document.getElementById("screenDisplays").value = m.screen_displays;
  document.getElementById("touchCapability").value = m.touch_capability;
  document.getElementById("orientation").value = normOrient(m.orientation);
  document.getElementById("indoorOutdoor").value = m.indoor_outdoor;
  document.getElementById("defaultProcessor").value = m.default_processor || "";
  document.getElementById("defaultRam").value = m.default_ram || "";
  document.getElementById("defaultStorage").value = m.default_storage_capacity || "";
  document.getElementById("defaultOsVersion").value = m.default_os_version || "";
  document.getElementById("defaultArchitecture").value = m.default_architecture || "";
  document.getElementById("reorderLevel").value = m.reorder_level;
  document.getElementById("modelNotes").value = m.notes || "";
  document.getElementById("modelModalTitle").textContent = "Edit Screen Type";
  checkModelDuplicate();
  modelModalInstance.show();
}

async function handleSaveModel(e) {
  e.preventDefault();
  if (checkModelDuplicate()) return;
  const errEl = document.getElementById("modelFormError");
  errEl.classList.add("d-none");

  const id = document.getElementById("modelId").value;
  const payload = {
    model_name: document.getElementById("modelName").value.trim(),
    serial_prefix: document.getElementById("serialPrefix").value.trim().toUpperCase(),
    screen_size: document.getElementById("screenSize").value.trim(),
    category_id: document.getElementById("categorySelect").value,
    os_id: document.getElementById("osSelect").value,
    screen_displays: document.getElementById("screenDisplays").value,
    touch_capability: document.getElementById("touchCapability").value,
    orientation: document.getElementById("orientation").value,
    indoor_outdoor: document.getElementById("indoorOutdoor").value,
    default_processor: document.getElementById("defaultProcessor").value.trim(),
    default_ram: document.getElementById("defaultRam").value.trim(),
    default_storage_capacity: document.getElementById("defaultStorage").value.trim(),
    default_os_version: document.getElementById("defaultOsVersion").value.trim(),
    default_architecture: document.getElementById("defaultArchitecture").value.trim(),
    reorder_level: document.getElementById("reorderLevel").value,
    notes: document.getElementById("modelNotes").value.trim(),
  };
  if (id) payload.id = Number(id);

  try {
    const res = await fetch("../api/models.php", {
      method: id ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.success) {
      errEl.textContent = data.error || "Failed to save screen type.";
      errEl.classList.remove("d-none");
      return;
    }
    modelModalInstance.hide();
    await loadModels();
    window.Futech?.refreshAlerts?.();
    notify(id ? "Screen type updated." : "Screen type added.");
  } catch (err) {
    errEl.textContent = err.message || "Network error occurred.";
    errEl.classList.remove("d-none");
  }
}

async function deleteModel(id) {
  const m = allModels.find((x) => Number(x.id) === Number(id));
  const ok = window.Futech?.confirm
    ? await window.Futech.confirm(
        `Delete screen type "${m?.model_name || id}"?`,
        "Delete Screen Type",
        "Delete",
        true,
      )
    : false;
  if (!ok) return;

  try {
    const res = await fetch(`../api/models.php?id=${id}`, { method: "DELETE" });
    const data = await res.json();
    if (!data.success) {
      notify(data.error || "Cannot delete screen type.", true);
      return;
    }
    await loadModels();
    window.Futech?.refreshAlerts?.();
    notify("Screen type deleted.");
  } catch (err) {
    notify(err.message || "Error deleting screen type.", true);
  }
}

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function debounce(fn, delay) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}
