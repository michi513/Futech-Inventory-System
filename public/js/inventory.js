"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (v) =>
    String(v ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");

  const labels = {
    in_stock: "In Stock",
    on_demo: "On Demo",
    on_rental: "On Rental",
    deployed: "Deployed",
    under_repair: "Under Repair",
    sold: "Sold",
    retired: "Retired",
    waiting_quotation: "Waiting for Quotation Approval",
    waiting_parts: "Waiting for Parts",
    in_progress: "In Progress",
    resolved: "Resolved",
    warehouse: "Warehouse",
    on_site: "On-site",
    new: "New",
    used: "Demo / Used",
    defective: "Defective",
    active: "Active",
    returned: "Returned",
    overdue: "Overdue",
    due_soon: "Due Soon",
    demo_out: "Demo Out",
    rental_out: "Rental Dispatch",
    rental_return: "Rental Return",
    deploy: "Deployed",
    transfer: "Transferred",
    pullout: "Pulled Out",
    return_customer: "Returned from Customer",
  };

  const kinds = {
    in_stock: "success",
    on_demo: "demo",
    on_rental: "rental",
    deployed: "info",
    under_repair: "repair",
    sold: "sold",
    retired: "retired",
    waiting_quotation: "pending",
    waiting_parts: "warn",
    in_progress: "progress",
    resolved: "success",
    active: "rental",
    returned: "success",
    overdue: "repair",
    due_soon: "warn",
  };

  const movementMap = {
    demo_out: { status: "on_demo", types: ["warehouse", "branch", "client_site", "other"] },
    deploy: { status: "deployed", types: ["warehouse", "branch", "client_site", "other"] },
    transfer: { types: ["warehouse", "branch", "client_site", "other"] },
    pullout: { status: "in_stock", types: ["warehouse", "branch"] },
    return_customer: { types: ["warehouse", "branch", "client_site", "other"] },
  };

  const page = document.body.dataset.page;
  let user;
  let canWrite = false;
  let isAdmin = false;
  let models = [];
  let locations = [];
  let featuresList = [];
  let partsCatalog = [];
  let records = [];
  let loadNumber = 0;
  let pageNumber = 1;
  let totalRecords = 0;
  let totalPages = 1;
  let activeUnitId = null;
  let currentSubmitHandler = null;
  let workModal;
  let detailModal;
  const selectedUnitIds = new Set();
  const unitCache = new Map();
  let lastSubmitterId = "saveWorkBtn";

  const sortState = { key: "", dir: "asc" };

  const badge = (v) =>
    `<span class="pill pill-${kinds[v] || "muted"}">${esc(labels[v] || v)}</span>`;

  const day = (v) => (v ? String(v).slice(0, 10) : "—");

  function todayManilaIso() {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  }

  function formatDateInput(v) {
    if (!v) return todayManilaIso();
    const s = String(v).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : todayManilaIso();
  }

  function unitPrimary(u) {
    return u?.asset_tag || u?.serial_number || (u?.id ? `#${u.id}` : "Screen");
  }

  function saleWarranty(u) {
    const end = u?.warranty_end;
    if (!end) return "Not recorded";
    return (String(end).slice(0, 10) >= todayManilaIso() ? "Active until " : "Expired on ") + String(end).slice(0, 10);
  }

  function supplierWarranty(u) {
    const exp = u?.warranty_expiry;
    if (!exp) return "Not recorded";
    return (String(exp).slice(0, 10) >= todayManilaIso() ? "Active until " : "Expired on ") + String(exp).slice(0, 10);
  }

  function notify(msg, danger = false) {
    if (window.Futech?.notify) {
      window.Futech.notify(msg, danger);
    } else {
      const b = $("appFeedback");
      if (!b) return;
      b.className = "alert " + (danger ? "alert-danger" : "alert-success");
      b.textContent = msg;
    }
  }

  function showActionToast(msg, buttonLabel, onClick) {
    notify(msg, false);
    const box = $("appFeedback");
    if (!box || !buttonLabel || typeof onClick !== "function") return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-sm btn-outline-primary ms-3";
    btn.textContent = buttonLabel;
    btn.addEventListener("click", onClick);
    box.appendChild(btn);
  }

  function error(err) {
    notify(err?.message || "Something went wrong.", true);
  }

  async function api(path, opt = {}) {
    const r = await fetch("../api/" + path, {
      ...opt,
      headers: opt.body ? { "Content-Type": "application/json" } : {},
    });
    const d = await r.json();
    if (!r.ok || !d.success) {
      throw new Error(d.error || "Request failed.");
    }
    return d;
  }

  function refreshShellAlerts() {
    if (window.Futech && typeof window.Futech.refreshAlerts === "function") {
      window.Futech.refreshAlerts();
    }
  }

  function options(list, selected, blank = true) {
    return (
      (blank ? '<option value="">— Select —</option>' : "") +
      (list || [])
        .map(
          (i) =>
            `<option value="${i.id}"${String(i.id) === String(selected ?? "") ? " selected" : ""}>${esc(i.name || i.model_name || i.label)}</option>`,
        )
        .join("")
    );
  }

  function modelOptions(list, selected, blank = true) {
    return (
      (blank ? '<option value="">— Select —</option>' : "") +
      (list || [])
        .map((m) => {
          const text = m.screen_size ? `${m.model_name} (${m.screen_size})` : m.model_name;
          return `<option value="${m.id}"${String(m.id) === String(selected ?? "") ? " selected" : ""}>${esc(text)}</option>`;
        })
        .join("")
    );
  }

  function enums(list, selected) {
    return list
      .map(
        (v) =>
          `<option value="${esc(v)}"${v === selected ? " selected" : ""}>${esc(labels[v] || v)}</option>`,
      )
      .join("");
  }

  function val(name) {
    const el = document.querySelector(`[name="${name}"]`);
    return el ? el.value : "";
  }

  function set(name, v) {
    const el = document.querySelector(`[name="${name}"]`);
    if (el) el.value = v || "";
  }

  function section(t) {
    return `<div class="form-section">${esc(t)}</div>`;
  }

  function field(name, label, value, type = "text", o = {}) {
    const wide = o.wide ? " field-wide" : "";
    const req = o.required ? " *" : "";
    const attrs = `${o.required ? " required" : ""}${o.disabled ? " disabled" : ""}${o.max ? ` maxlength="${o.max}"` : ""}${o.min != null ? ` min="${o.min}"` : ""}${o.maxNum != null ? ` max="${o.maxNum}"` : ""}${o.placeholder ? ` placeholder="${esc(o.placeholder)}"` : ""}${o.future ? ' data-future="1"' : ""}`;
    const id = "f_" + name;
    let ctrl = "";
    if (type === "select") {
      ctrl = `<select class="form-select" id="${id}" name="${name}"${attrs}>${value}</select>`;
    } else if (type === "textarea") {
      ctrl = `<textarea class="form-control" id="${id}" name="${name}" rows="${o.rows || 2}"${attrs}>${esc(value)}</textarea>`;
    } else {
      const v = type === "date" ? (value ? String(value).slice(0, 10) : "") : (value ?? "");
      ctrl = `<input class="form-control" id="${id}" name="${name}" type="${type}" value="${esc(v)}"${attrs}>`;
    }
    return `<div class="${wide.trim()}"><label class="form-label" for="${id}">${esc(label)}${req}</label>${ctrl}${o.help ? `<p class="form-text mb-0">${esc(o.help)}</p>` : ""}</div>`;
  }

  function featureCheckboxes(list, selectedIds = []) {
    const selectedSet = new Set((selectedIds || []).map(Number));
    if (!list.length) {
      return '<div class="field-wide"><label class="form-label">Features</label><p class="form-text mb-0">No features configured yet. Admins can add features in Settings.</p></div>';
    }
    return `<div class="field-wide"><span class="form-label d-block">Features</span><div class="feature-check-grid">${list
      .map(
        (f) => `<label class="feature-check-item"><input class="form-check-input" type="checkbox" name="feature_ids" value="${f.id}"${selectedSet.has(Number(f.id)) ? " checked" : ""}><span>${esc(f.name)}</span></label>`,
      )
      .join("")}</div></div>`;
  }

  function primary(text, handler) {
    const b = $("primaryAction");
    if (!b) return;
    if (!canWrite) {
      b.classList.add("d-none");
      return;
    }
    b.textContent = text;
    b.classList.remove("d-none");
    b.onclick = handler;
  }

  function syncSaveAndAddButton(opts = {}) {
    const saveBtn = $("saveWorkBtn");
    const existing = $("saveAndAddBtn");
    if (existing) existing.remove();
    if (!saveBtn) return;
    if (opts.saveAndAdd) {
      const btn = document.createElement("button");
      btn.type = "submit";
      btn.id = "saveAndAddBtn";
      btn.className = "btn btn-outline-primary";
      btn.textContent = opts.saveAndAddLabel || "Save & Add Another";
      saveBtn.parentElement.insertBefore(btn, saveBtn);
    }
  }

  function openForm(title, intro, fieldsHtml, handler, opts = {}) {
    $("workTitle").textContent = title;
    $("workIntro").textContent = intro || "";
    $("workError").classList.add("d-none");
    $("workFields").innerHTML = fieldsHtml;
    $("saveWorkBtn").textContent = opts.saveLabel || "Save";
    syncSaveAndAddButton(opts);
    lastSubmitterId = "saveWorkBtn";
    currentSubmitHandler = handler;
    workModal.show();
  }

  function selectedModelSummaryHtml(model) {
    if (!model) return "";
    const parts = [
      model.category_name || "",
      model.screen_size || "",
      model.screen_displays === "dual" ? "Dual Display" : "Single Display",
      model.touch_capability === "touch" ? "Touch" : model.touch_capability === "non_touch" ? "Non-touch" : "",
      model.orientation === "landscape" ? "Landscape" : model.orientation === "portrait" ? "Portrait" : model.orientation === "convertible" ? "Convertible" : "",
      model.indoor_outdoor === "outdoor" ? "Outdoor" : model.indoor_outdoor === "indoor" ? "Indoor" : "",
      model.os_name || "",
    ].filter(Boolean);
    const defaults = [
      model.default_processor ? `CPU: ${model.default_processor}` : "",
      model.default_ram ? `RAM: ${model.default_ram}` : "",
      model.default_storage_capacity ? `Storage: ${model.default_storage_capacity}` : "",
      model.default_os_version ? `OS Ver: ${model.default_os_version}` : "",
      model.default_architecture ? `Arch: ${model.default_architecture}` : "",
    ].filter(Boolean);
    return `
      <div class="spec-preview-title">Selected Screen Type Specifications</div>
      <div class="spec-preview-line">${esc(parts.join(" · "))}</div>
      ${defaults.length ? `<div class="spec-preview-line text-muted mt-1">Model Defaults: ${esc(defaults.join(" · "))}</div>` : ""}`;
  }

  function applyModelDefaultsPlaceholders(model) {
    const map = [
      ["processor", model?.default_processor, "e.g. RK3588 / Intel i5"],
      ["ram", model?.default_ram, "e.g. 4GB / 8GB"],
      ["storage_capacity", model?.default_storage_capacity, "e.g. 64GB / 256GB SSD"],
      ["os_version", model?.default_os_version, "e.g. Android 13 / Win 11"],
      ["architecture", model?.default_architecture, "e.g. ARM64 / x86_64"],
    ];
    map.forEach(([fieldName, defVal, fallback]) => {
      const input = document.querySelector(`[name="${fieldName}"]`);
      if (input) {
        input.placeholder = defVal ? `Inherited: ${defVal}` : fallback;
      }
    });
  }

  function bindModelSpecPreview() {
    const select = document.querySelector('[name="item_model_id"]');
    const box = $("selectedModelSpecs");
    if (!select || !box) return;
    const syncPreview = () => {
      const m = models.find((item) => String(item.id) === String(select.value));
      applyModelDefaultsPlaceholders(m || null);
      if (!m) {
        box.classList.add("d-none");
        box.innerHTML = "";
        return;
      }
      box.innerHTML = selectedModelSummaryHtml(m);
      box.classList.remove("d-none");
    };
    select.addEventListener("change", syncPreview);
    syncPreview();
  }

  async function loadLists() {
    const [m, l, f, p] = await Promise.all([
      api("models.php"),
      api("locations.php"),
      api("lookups.php?type=features"),
      api("parts.php?per_page=1000"),
    ]);
    models = m.models || [];
    locations = l.items || [];
    featuresList = f.items || [];
    partsCatalog = p.parts || [];
  }

  async function getScreenUnit(id) {
    const uid = Number(id);
    if (unitCache.has(uid)) return unitCache.get(uid);
    const d = await api("units.php?id=" + uid);
    unitCache.set(uid, d.unit);
    return d.unit;
  }

  function renderBatchBar() {
    const bar = $("batchPrintBar");
    if (!bar) return;
    const count = selectedUnitIds.size;
    if (count === 0) {
      bar.classList.add("d-none");
      bar.innerHTML = "";
      return;
    }
    bar.classList.remove("d-none");
    bar.innerHTML = `
      <div class="d-flex align-items-center flex-wrap gap-2">
        <strong>${count} ${count === 1 ? "screen" : "screens"} selected</strong>
        <button type="button" class="btn btn-sm btn-primary" data-batch-act="print">Print Selected Labels</button>
        ${canWrite ? `<button type="button" class="btn btn-sm btn-outline-primary" data-batch-act="move">Move Selected Screens</button>` : ""}
        <button type="button" class="btn btn-sm btn-outline-secondary" data-batch-act="clear">Clear Selection</button>
      </div>`;
  }

  function syncSelectAll(rows) {
    const selectAll = $("selectAllVisible");
    if (!selectAll) return;
    const checkedCount = rows.filter((u) => selectedUnitIds.has(Number(u.id))).length;
    selectAll.checked = rows.length > 0 && checkedCount === rows.length;
    selectAll.indeterminate = checkedCount > 0 && checkedCount < rows.length;
  }

  function actions(u) {
    const locked = ["sold", "retired"].includes(u.status);
    const cannotRent = ["sold", "retired", "on_rental"].includes(u.status) || Number(u.open_repairs) > 0;
    const items = [
      `<li><button class="dropdown-item" data-act="view" data-id="${u.id}">View Details</button></li>`,
      `<li><button class="dropdown-item" data-act="print" data-id="${u.id}">Print QR Label</button></li>`,
    ];
    if (canWrite) {
      if (u.status === "sold") {
        items.push(`<li><button class="dropdown-item" data-act="edit-sale" data-id="${u.id}">Edit Sale</button></li>`);
      } else if (u.status !== "retired") {
        items.push(`<li><button class="dropdown-item" data-act="move" data-id="${u.id}">Move Screen</button></li>`);
        if (!cannotRent) {
          items.push(`<li><button class="dropdown-item" data-act="rent" data-id="${u.id}">Rent Out</button></li>`);
        }
        items.push(`<li><button class="dropdown-item" data-act="sale" data-id="${u.id}">Record Sale</button></li>`);
      }
      if (!locked && page === "units") {
        items.push(`<li><button class="dropdown-item" data-act="edit" data-id="${u.id}">Edit Screen</button></li>`);
      }
      if (u.status !== "retired") {
        items.push(`<li><button class="dropdown-item" data-act="repair" data-id="${u.id}">Log Repair</button></li>`);
      }
      if (isAdmin && !locked) {
        items.push(
          '<li><hr class="dropdown-divider"></li>',
          `<li><button class="dropdown-item text-danger" data-act="retire" data-id="${u.id}">Retire Screen</button></li>`,
        );
      }
    }
    return `<div class="dropdown"><button class="btn btn-sm btn-outline-secondary dropdown-toggle" data-bs-toggle="dropdown">Actions</button><ul class="dropdown-menu dropdown-menu-end">${items.join("")}</ul></div>`;
  }

  function filters() {
    const sold = page === "sales";
    return `<div class="card-flat filter-bar">
      <div><label for="search">${sold ? "Search Sold Screens" : "Search / Scan"}</label><div class="scan-input-group"><input id="search" class="form-control" placeholder="${sold ? "Asset tag, serial, customer or contact" : "Asset tag, serial, CPU, RAM or customer"}" maxlength="150">${sold ? "" : '<button type="button" class="btn btn-outline-secondary" id="scanFocusBtn">Scan QR</button>'}</div></div>
      <div><label for="modelFilter">Screen Type</label><select id="modelFilter" class="form-select"><option value="">All Screen Types</option>${modelOptions(models, "", false)}</select></div>
      <div><label for="statusFilter">${sold ? "Repair Filter" : "Status"}</label><select id="statusFilter" class="form-select">${sold ? '<option value="">All Sold</option><option value="open">With Open Repairs</option>' : `<option value="">All Statuses</option>${enums(["in_stock", "on_demo", "on_rental", "deployed", "under_repair", "sold", "retired"], new URLSearchParams(location.search).get("status") || "")}`}</select></div>
      <div><label for="locationFilter">${sold ? "Current Location" : "Location"}</label><select id="locationFilter" class="form-select"><option value="">All Locations</option>${options(locations, new URLSearchParams(location.search).get("location_id") || "", false)}</select></div>
      <div class="d-flex align-items-end gap-2">
        ${!sold && canWrite ? `<button type="button" class="btn btn-outline-primary btn-sm" id="batchAddUnitsBtn">Batch Add</button>` : ""}
        <button type="button" class="btn btn-outline-secondary btn-sm" id="exportUnitsCsvBtn">Export CSV</button>
      </div>
    </div><div id="batchPrintBar" class="batch-bar d-none"></div><div id="tableHost"></div><div class="record-count" id="recordCount"></div>`;
  }

  async function dashboard() {
    const d = await api("dashboard.php");
    const c = d.counts || {};
    const lowStockCount = Number(c.low_stock_models || 0) + Number(c.low_stock_parts || 0);
    const overdueRentals = Number(c.overdue_rentals || 0);

    const cards = [
      ["Total Screens", c.total, "units.html", ""],
      ["In Stock", c.in_stock, "units.html?status=in_stock", ""],
      ["On Demo", c.on_demo, "units.html?status=on_demo", ""],
      ["On Rental", c.on_rental, "rentals.html?status=active", ""],
      ["Deployed", c.deployed, "units.html?status=deployed", ""],
      ["Open Repairs", c.open_repairs, "repairs.html", Number(c.open_repairs) > 0 ? "summary-warn" : ""],
      ["Overdue Rentals", overdueRentals, "rentals.html?status=overdue", overdueRentals > 0 ? "summary-danger" : ""],
      ["Low Stock Items", lowStockCount, Number(c.low_stock_models) > 0 ? "screen_types.html?low_stock=1" : "parts.html?low_stock=1", lowStockCount > 0 ? "summary-warn" : ""],
      ["Sold", c.sold, "sales.html", ""],
    ];

    $("pageBody").innerHTML = `
      <div class="summary-grid">${cards
        .map(
          ([t, n, h, cls]) =>
            `<a class="summary-card ${cls}" href="${h}"><div class="summary-label">${esc(t)}</div><div class="summary-value">${Number(n || 0)}</div></a>`,
        )
        .join("")}</div>
      <div class="dashboard-panels">
        <div class="card-flat"><div class="panel-header"><h2>Recent Movements &amp; Activity</h2><a href="units.html">All Screens</a></div>${(d.recent_events || []).map((e) => `<div class="feed-row"><div><strong>${esc(e.asset_tag || e.serial_number)}</strong> · ${esc(e.model_name)}<div class="text-muted small">${esc(e.summary)}</div></div><div class="text-end small text-muted">${esc(day(e.occurred_at))}<br>${esc(e.performed_by_name)}</div></div>`).join("") || '<div class="empty-state">No movements yet.</div>'}</div>
        <div class="card-flat"><div class="panel-header"><h2>Open Repairs</h2><a href="repairs.html">All Repairs</a></div>${(d.open_repairs || []).map((r) => `<div class="feed-row"><div><strong><a href="repairs.html?unit_id=${r.item_unit_id}">${esc(r.asset_tag || r.serial_number)}</a></strong> · ${esc(r.customer_name || "Internal")}<div class="text-muted small">${esc(r.issue_description)}</div></div><div class="text-end">${badge(r.repair_status)}<div class="small text-muted mt-1">${esc(day(r.reported_at))}</div></div></div>`).join("") || '<div class="empty-state">No open repairs right now.</div>'}</div>
      </div>`;
  }

  function renderPagination(hostId, total, noun) {
    const pages = Math.max(1, totalPages || Math.ceil(total / 30));
    pageNumber = Math.min(pageNumber, pages);
    const el = $(hostId);
    if (!el) return;
    el.innerHTML =
      `<span>${total} ${noun} · Page ${pageNumber} of ${pages}</span><div><button type="button" class="btn btn-sm btn-outline-secondary" data-act="prev" ${pageNumber <= 1 ? "disabled" : ""}>Previous</button><button type="button" class="btn btn-sm btn-outline-secondary" data-act="next" ${pageNumber >= pages ? "disabled" : ""}>Next</button></div>`;
  }

  function renderScreens() {
    renderPagination("recordCount", totalRecords, page === "sales" ? "sold screens" : "screens");
    const rows = records;
    const sold = page === "sales";
    const heads = sold
      ? [
          { label: "Screen", sort: "asset_tag" },
          { label: "Customer / Contact" },
          { label: "Installation Location" },
          { label: "Current Location" },
          { label: "Customer Warranty" },
          { label: "Current Issue" },
          { label: "Last Repaired" },
          { label: "Actions" },
        ]
      : [
          { label: "Asset Tag / Serial", sort: "asset_tag" },
          { label: "Screen Type / Size" },
          { label: "Status", sort: "status" },
          { label: "Current Location" },
          { label: "Condition", sort: "condition_status" },
          { label: "Repairs" },
          { label: "Actions" },
        ];

    $("tableHost").innerHTML =
      `<div class="table-flat"><div class="table-responsive" tabindex="0" role="region" aria-label="${sold ? "Sold screens" : "Screen units"}"><table class="table align-middle"><thead><tr><th class="col-select"><input type="checkbox" class="form-check-input" id="selectAllVisible" aria-label="Select all visible screens"></th>${heads.map((h) => (h.sort ? `<th data-sort-key="${h.sort}">${h.label}</th>` : `<th>${h.label}</th>`)).join("")}</tr></thead><tbody>${rows.map((u) => `<tr><td class="col-select"><input type="checkbox" class="form-check-input unit-select-cb" data-id="${u.id}" aria-label="Select ${esc(unitPrimary(u))}" ${selectedUnitIds.has(Number(u.id)) ? "checked" : ""}></td>${sold ? `<td><strong>${esc(unitPrimary(u))}</strong><div class="cell-secondary">${u.serial_number ? `S/N: ${esc(u.serial_number)} · ` : ""}${esc(u.model_name)} · ${esc(u.screen_size || "Size not recorded")}</div></td><td><strong>${esc(u.customer_name)}</strong><div class="cell-secondary">${esc(u.contact_person)}<br>${esc(u.contact_number)}</div></td><td>${esc(u.installation_location || "Not recorded")}</td><td>${esc(u.location_name || "Not recorded")}</td><td>${esc(saleWarranty(u))}</td><td class="cell-issue">${u.current_issue ? esc(u.current_issue) : "No open issues"}${u.repair_status ? `<div class="mt-1">${badge(u.repair_status)}</div>` : ""}${Number(u.open_repairs) > 1 ? `<div class="cell-secondary">${u.open_repairs} open repairs</div>` : ""}</td><td>${day(u.last_repaired)}</td>` : `<td><strong>${esc(unitPrimary(u))}</strong><div class="cell-secondary">${u.serial_number ? `S/N: ${esc(u.serial_number)}` : "No serial recorded"}</div></td><td>${esc(u.model_name)}<div class="cell-secondary">${esc(u.screen_size || "Size not recorded")} · ${u.screen_displays === "dual" ? "Dual" : "Single"}</div></td><td>${badge(u.status)}${u.rental_client_name ? `<div class="cell-secondary">${esc(u.rental_client_name)}${u.rental_due_date ? ` · Due ${esc(u.rental_due_date)}` : ""}</div>` : ""}</td><td>${esc(u.location_name || "Not recorded")}</td><td>${esc(labels[u.condition_status] || u.condition_status)}</td><td>${Number(u.open_repairs) > 0 ? `<span class="pill pill-repair">${u.open_repairs} open</span>` : "No open repairs"}</td>`}<td>${actions(u)}</td></tr>`).join("") || `<tr><td colspan="${heads.length + 1}" class="empty-state">No screens match these filters.</td></tr>`}</tbody></table></div></div>`;

    if (window.TableTools?.bindSortHeaders) {
      window.TableTools.bindSortHeaders($("tableHost"), sortState, () => {
        pageNumber = 1;
        loadScreens().catch(error);
      });
    }

    syncSelectAll(rows);
    const selectAll = $("selectAllVisible");
    if (selectAll) {
      selectAll.onchange = () => {
        rows.forEach((u) => {
          const uid = Number(u.id);
          if (selectAll.checked) selectedUnitIds.add(uid);
          else selectedUnitIds.delete(uid);
        });
        document.querySelectorAll("#tableHost .unit-select-cb").forEach((cb) => (cb.checked = selectAll.checked));
        syncSelectAll(rows);
        renderBatchBar();
      };
    }
    document.querySelectorAll("#tableHost .unit-select-cb").forEach((cb) => {
      cb.onchange = () => {
        const uid = Number(cb.dataset.id);
        if (cb.checked) selectedUnitIds.add(uid);
        else selectedUnitIds.delete(uid);
        syncSelectAll(rows);
        renderBatchBar();
      };
    });
    renderBatchBar();

    document.querySelectorAll('#tableHost [data-bs-toggle="dropdown"]').forEach(
      (button) =>
        new bootstrap.Dropdown(button, {
          popperConfig: (config) => ({ ...config, strategy: "fixed" }),
        }),
    );
  }

  function buildUnitsQuery(perPage = 30, pageOverride = null) {
    const q = new URLSearchParams({
      search: $("search") ? $("search").value : "",
      model_id: $("modelFilter") ? $("modelFilter").value : "",
      location_id: $("locationFilter") ? $("locationFilter").value : "",
      page: String(pageOverride || pageNumber),
      per_page: String(perPage),
    });
    if (sortState.key) {
      q.set("sort_key", sortState.key);
      q.set("sort_dir", sortState.dir);
    }
    if (page === "sales") {
      q.set("sold", "1");
      if ($("statusFilter")?.value === "open") q.set("open_repairs", "1");
    } else if ($("statusFilter")?.value) {
      q.set("status", $("statusFilter").value);
    }
    const qs = new URLSearchParams(location.search);
    if (qs.get("open_repairs") === "1") q.set("open_repairs", "1");
    return q;
  }

  async function loadScreens() {
    const n = ++loadNumber;
    const d = await api("units.php?" + buildUnitsQuery(30));
    if (n !== loadNumber) return;
    records = d.units || [];
    totalRecords = Number(d.total ?? records.length);
    totalPages = Number(d.total_pages || Math.max(1, Math.ceil(totalRecords / 30)));
    records.forEach((u) => unitCache.set(Number(u.id), u));
    renderScreens();
  }

  async function exportScreensCsv() {
    const d = await api("units.php?" + buildUnitsQuery(1000, 1));
    const list = d.units || [];
    if (page === "sales") {
      window.TableTools.exportCsv(
        `sold-screens-${todayManilaIso()}.csv`,
        [
          { label: "Asset Tag", key: "asset_tag" },
          { label: "Serial Number", key: "serial_number" },
          { label: "Screen Type", key: "model_name" },
          { label: "Screen Size", key: "screen_size" },
          { label: "Customer", key: "customer_name" },
          { label: "Contact Person", key: "contact_person" },
          { label: "Contact Number", key: "contact_number" },
          { label: "Installation Site", key: "installation_location" },
          { label: "Current Location", key: "location_name" },
          { label: "Sale Date", key: "sale_date" },
          { label: "Warranty End", key: "warranty_end" },
          { label: "Open Repairs", key: "open_repairs" },
        ],
        list,
      );
      return;
    }
    window.TableTools.exportCsv(
      `screens-inventory-${todayManilaIso()}.csv`,
      [
        { label: "Asset Tag", key: "asset_tag" },
        { label: "Serial Number", key: "serial_number" },
        { label: "Screen Type", key: "model_name" },
        { label: "Screen Size", key: "screen_size" },
        { label: "Status", value: (r) => labels[r.status] || r.status },
        { label: "Condition", value: (r) => labels[r.condition_status] || r.condition_status },
        { label: "Current Location", key: "location_name" },
        { label: "Processor", key: "processor" },
        { label: "RAM", key: "ram" },
        { label: "Storage", key: "storage_capacity" },
        { label: "OS Version", key: "os_version" },
        { label: "Purchase Date", key: "purchase_date" },
        { label: "Supplier Warranty", key: "warranty_expiry" },
        { label: "Open Repairs", key: "open_repairs" },
      ],
      list,
    );
  }

  async function screens() {
    primary(
      page === "sales" ? "Record Sale" : "Add Unit",
      page === "sales" ? () => saleForm() : () => unitForm(),
    );
    $("pageBody").innerHTML = filters();

    if ($("batchAddUnitsBtn")) {
      $("batchAddUnitsBtn").addEventListener("click", () => batchUnitForm().catch(error));
    }
    if ($("exportUnitsCsvBtn")) {
      $("exportUnitsCsvBtn").addEventListener("click", () => exportScreensCsv().catch(error));
    }

    let timer;
    $("search").oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        pageNumber = 1;
        loadScreens().catch(error);
      }, 280);
    };

    const handleScannedCode = async (raw) => {
      const parsed = window.UnitCodes
        ? window.UnitCodes.parseScannedCode(raw)
        : String(raw || "").trim()
          ? { type: "code", code: String(raw || "").trim() }
          : null;
      if (!parsed) {
        pageNumber = 1;
        await loadScreens();
        return;
      }
      if (parsed.type === "id") {
        $("search").value = "";
        await view(parsed.id, "overview");
        return;
      }
      if (parsed.type === "code") {
        const d = await api("units.php?search=" + encodeURIComponent(parsed.code));
        const needle = parsed.code.toLowerCase();
        const exact = (d.units || []).find(
          (u) =>
            (u.asset_tag && u.asset_tag.trim().toLowerCase() === needle) ||
            (u.serial_number && u.serial_number.trim().toLowerCase() === needle),
        );
        if (exact) {
          $("search").value = "";
          await view(exact.id, "overview");
          return;
        }
        $("search").value = parsed.code;
      }
      pageNumber = 1;
      await loadScreens();
    };

    if ($("scanFocusBtn")) {
      $("scanFocusBtn").onclick = () => {
        if (window.UnitCodes && typeof window.UnitCodes.openScannerModal === "function") {
          window.UnitCodes.openScannerModal((code) => {
            handleScannedCode(code).catch(error);
          });
          return;
        }
        const input = $("search");
        const hadValue = input.value !== "";
        input.value = "";
        input.focus();
        if (hadValue) {
          pageNumber = 1;
          loadScreens().catch(error);
        }
      };
    }

    $("search").addEventListener("keydown", async (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      clearTimeout(timer);
      try {
        await handleScannedCode($("search").value);
      } catch (err) {
        error(err);
      }
    });

    ["modelFilter", "statusFilter", "locationFilter"].forEach(
      (id) =>
        ($(id).onchange = () => {
          pageNumber = 1;
          loadScreens().catch(error);
        }),
    );

    await loadScreens();
  }

  async function unitForm(id) {
    const u = id ? (await api("units.php?id=" + id)).unit : {};
    const statuses =
      u.status === "sold"
        ? ["sold"]
        : u.status === "on_rental"
          ? ["on_rental"]
          : Number(u.open_repairs) > 0
            ? ["under_repair"]
            : id
              ? ["in_stock", "on_demo", "deployed", "under_repair", "retired"]
              : ["in_stock", "on_demo", "deployed", "retired"];

    const assetTagField = !id
      ? `<div><label class="form-label" for="f_asset_tag">Asset Tag</label><input class="form-control bg-light" id="f_asset_tag" name="asset_tag" type="text" value="" readonly placeholder="Select a Screen Type"><p class="form-text mb-0">Auto-generated from Screen Type (permanent)</p></div>`
      : `<div><label class="form-label" for="f_asset_tag">Asset Tag</label><input class="form-control bg-light" id="f_asset_tag" name="asset_tag" type="text" value="${esc(u.asset_tag || "")}" readonly><p class="form-text mb-0">Permanent automated tag linked to QR label</p></div>`;

    const html =
      section("SCREEN IDENTIFICATION") +
      field("item_model_id", "Screen Type", modelOptions(models, u.item_model_id), "select", { required: true }) +
      assetTagField +
      field("serial_number", "Serial Number", u.serial_number, "text", {
        max: 100,
        placeholder: "Manufacturer serial number (optional)",
      }) +
      field("color", "Color", u.color, "text", { max: 50 }) +
      `<div id="selectedModelSpecs" class="field-wide model-spec-preview d-none" aria-live="polite"></div>` +
      section("CURRENT DETAILS") +
      field("current_location_id", "Current Location", options(locations, u.current_location_id), "select", {
        required: !id,
        disabled: !!id,
        help: id ? "Use Move Screen to change location and keep full history." : "",
      }) +
      field("status", "Screen Status", enums(statuses, u.status || "in_stock"), "select") +
      field("condition_status", "Condition", enums(["new", "used", "defective"], u.condition_status || "new"), "select") +
      field("warranty_expiry", "Supplier Warranty Expiry", u.warranty_expiry, "date", {
        disabled: u.status === "sold",
      }) +
      field("purchase_date", "Purchase Date", u.purchase_date, "date", {
        help: "Leave blank if unknown.",
      }) +
      section("HARDWARE SPEC OVERRIDES (OPTIONAL — INHERITS SCREEN TYPE DEFAULTS)") +
      field("processor", "Processor / CPU", u.unit_processor ?? "", "text", {
        max: 100,
        placeholder: "Leave blank to inherit Screen Type default",
      }) +
      field("ram", "RAM", u.unit_ram ?? "", "text", {
        max: 50,
        placeholder: "Leave blank to inherit Screen Type default",
      }) +
      field("storage_capacity", "Storage Capacity", u.unit_storage_capacity ?? "", "text", {
        max: 50,
        placeholder: "Leave blank to inherit Screen Type default",
      }) +
      field("os_version", "OS Version", u.unit_os_version ?? "", "text", {
        max: 50,
        placeholder: "Leave blank to inherit Screen Type default",
      }) +
      field("architecture", "Architecture", u.unit_architecture ?? "", "text", {
        max: 30,
        placeholder: "Leave blank to inherit Screen Type default",
      }) +
      section("FEATURES & OPTIONS") +
      featureCheckboxes(featuresList, u.feature_ids || []);

    openForm(
      id ? "Edit Screen" : "Add Unit",
      "One physical screen per record. Blank hardware fields automatically inherit Screen Type defaults.",
      html,
      async () => {
        const selectedFeatureIds = Array.from(
          document.querySelectorAll('#workFields input[name="feature_ids"]:checked'),
        )
          .map((cb) => Number(cb.value))
          .filter((n) => n > 0);
        const body = {
          id,
          item_model_id: val("item_model_id"),
          serial_number: val("serial_number").trim(),
          color: val("color"),
          current_location_id: id ? u.current_location_id : val("current_location_id"),
          status: val("status"),
          condition_status: val("condition_status"),
          purchase_date: val("purchase_date"),
          warranty_expiry: id && u.status === "sold" ? u.warranty_expiry : val("warranty_expiry"),
          processor: val("processor"),
          ram: val("ram"),
          storage_capacity: val("storage_capacity"),
          os_version: val("os_version"),
          architecture: val("architecture"),
          feature_ids: selectedFeatureIds,
        };
        const saved = await api("units.php", {
          method: id ? "PUT" : "POST",
          body: JSON.stringify(body),
        });
        unitCache.clear();
        refreshShellAlerts();

        if (!id && lastSubmitterId === "saveAndAddBtn") {
          $("search").value = "";
          await loadScreens();
          set("serial_number", "");
          if (window.UnitCodes) {
            const nextTagRes = await api("units.php?action=next_asset_tag&model_id=" + encodeURIComponent(val("item_model_id"))).catch(() => null);
            const tagInput = document.querySelector('[name="asset_tag"]');
            if (tagInput && nextTagRes?.asset_tag) tagInput.value = nextTagRes.asset_tag;
          }
          notify(`Saved ${saved.asset_tag || "screen"} — ready for next serial number.`);
          return true; // keep modal open
        }

        workModal.hide();
        await loadScreens();
        if (!id && saved.id && window.UnitCodes) {
          const fresh = await getScreenUnit(saved.id).catch(() => null);
          if (fresh) {
            showActionToast(`Added ${fresh.asset_tag}.`, "Print QR Label", () =>
              window.UnitCodes.openPrintDialog([fresh], labels),
            );
            return;
          }
        }
        notify(id ? "Screen updated." : "Screen added.");
      },
      { saveAndAdd: !id },
    );

    bindModelSpecPreview();

    if (!id) {
      const modelSelect = document.querySelector('[name="item_model_id"]');
      const tagInput = document.querySelector('[name="asset_tag"]');
      const fetchNextAssetTag = async () => {
        const modelId = modelSelect ? modelSelect.value : "";
        if (!modelId) {
          if (tagInput) tagInput.value = "";
          return;
        }
        try {
          const res = await api("units.php?action=next_asset_tag&model_id=" + encodeURIComponent(modelId));
          if (tagInput) tagInput.value = res.asset_tag || "";
        } catch (_) {}
      };
      if (modelSelect) {
        modelSelect.addEventListener("change", fetchNextAssetTag);
      }
      fetchNextAssetTag();
    }
  }

  async function batchUnitForm() {
    const html =
      section("BATCH SCREEN INTAKE (1–50 UNITS)") +
      field("item_model_id", "Screen Type", modelOptions(models, ""), "select", { required: true }) +
      field("quantity", "Quantity", 5, "number", {
        required: true,
        min: 1,
        maxNum: 50,
        help: "Asset tags are auto-assigned sequentially.",
      }) +
      `<div id="selectedModelSpecs" class="field-wide model-spec-preview d-none" aria-live="polite"></div>` +
      section("INITIAL LOCATION & DETAILS") +
      field("current_location_id", "Warehouse / Location", options(locations, ""), "select", { required: true }) +
      field("status", "Initial Status", enums(["in_stock", "on_demo", "deployed"], "in_stock"), "select") +
      field("condition_status", "Condition", enums(["new", "used", "defective"], "new"), "select") +
      field("color", "Color", "", "text", { max: 50 }) +
      field("purchase_date", "Purchase Date", "", "date") +
      field("warranty_expiry", "Supplier Warranty Expiry", "", "date") +
      section("SERIAL NUMBERS (OPTIONAL)") +
      field("serial_numbers", "One Serial Number Per Line", "", "textarea", {
        wide: true,
        rows: 4,
        placeholder: "Leave blank to skip serials, or paste exact lines matching Quantity.",
        help: "If provided, the number of non-empty lines must match Quantity.",
      }) +
      section("HARDWARE OVERRIDES (OPTIONAL — INHERITS SCREEN TYPE DEFAULTS)") +
      field("processor", "Processor / CPU", "", "text", { max: 100 }) +
      field("ram", "RAM", "", "text", { max: 50 }) +
      field("storage_capacity", "Storage Capacity", "", "text", { max: 50 }) +
      field("os_version", "OS Version", "", "text", { max: 50 }) +
      field("architecture", "Architecture", "", "text", { max: 30 }) +
      section("FEATURES & OPTIONS") +
      featureCheckboxes(featuresList, []);

    openForm(
      "Batch Add Units",
      "Create up to 50 screens in a single atomic transaction.",
      html,
      async () => {
        const qty = Number(val("quantity") || 0);
        const lines = val("serial_numbers")
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        if (lines.length > 0 && lines.length !== qty) {
          throw new Error(`Enter either 0 serial numbers or exactly ${qty} lines (found ${lines.length}).`);
        }
        const featureIds = Array.from(
          document.querySelectorAll('#workFields input[name="feature_ids"]:checked'),
        )
          .map((cb) => Number(cb.value))
          .filter((n) => n > 0);
        const res = await api("units.php?action=batch", {
          method: "POST",
          body: JSON.stringify({
            quantity: qty,
            serial_numbers: lines,
            item_model_id: val("item_model_id"),
            current_location_id: val("current_location_id"),
            status: val("status"),
            condition_status: val("condition_status"),
            color: val("color"),
            purchase_date: val("purchase_date"),
            warranty_expiry: val("warranty_expiry"),
            processor: val("processor"),
            ram: val("ram"),
            storage_capacity: val("storage_capacity"),
            os_version: val("os_version"),
            architecture: val("architecture"),
            feature_ids: featureIds,
          }),
        });
        workModal.hide();
        unitCache.clear();
        refreshShellAlerts();
        await loadScreens();

        const createdIds = new Set((res.unit_ids || []).map(Number));
        if (createdIds.size && window.UnitCodes) {
          const fetched = await api("units.php?per_page=100").catch(() => null);
          const createdUnits = (fetched?.units || []).filter((u) => createdIds.has(Number(u.id)));
          if (createdUnits.length) {
            showActionToast(
              `Batch created ${res.count} screens (${(res.asset_tags || []).slice(0, 3).join(", ")}${res.count > 3 ? "..." : ""}).`,
              "Print Batch QR Labels",
              () => window.UnitCodes.openPrintDialog(createdUnits, labels),
            );
            return;
          }
        }
        notify(`Batch created ${res.count} screens.`);
      },
      { saveLabel: "Create Batch" },
    );

    bindModelSpecPreview();
  }

  async function moveForm(id) {
    const u = await getScreenUnit(id);
    if (!u) return;
    if (["sold", "retired"].includes(u.status)) {
      return notify("Sold or retired screens cannot be moved here.", true);
    }
    const requestKey = `${u.id}-${Date.now()}`;
    const hasOpenRepairs = Number(u.open_repairs) > 0;
    const baseAllowed = u.status === "on_rental"
      ? ["transfer"]
      : ["demo_out", "deploy", "transfer", "pullout", "return_customer"];

    const html =
      section(`SCREEN · ${unitPrimary(u)}`) +
      field("movement_type", "Movement Type", enums(baseAllowed, "transfer"), "select", { required: true }) +
      field("moved_at", "Movement Date", todayManilaIso(), "date", { required: true }) +
      field("to_location_id", "New Location", options(locations, ""), "select", { required: true }) +
      field("handled_by", "Handled By", user.name, "text", { required: true, max: 100 }) +
      field("condition_status", "Condition Check", enums(["new", "used", "defective"], u.condition_status || "new"), "select") +
      field(
        "status_after",
        "Screen Status After Move",
        enums(hasOpenRepairs ? ["under_repair"] : u.status === "on_rental" ? ["on_rental"] : ["in_stock", "on_demo", "deployed"], u.status),
        "select",
        {
          disabled: hasOpenRepairs || u.status === "on_rental",
          help: hasOpenRepairs
            ? "Remains Under Repair while an open repair exists."
            : u.status === "on_rental"
              ? "Remains On Rental until returned in Rentals."
              : "",
        },
      ) +
      field("notes", "Notes / Remarks", "", "textarea", { wide: true });

    openForm(
      "Move Screen",
      `From ${u.location_name || "No location recorded"}`,
      html,
      async () => {
        const res = await api("movements.php", {
          method: "POST",
          body: JSON.stringify({
            item_unit_id: id,
            movement_type: val("movement_type"),
            moved_at: val("moved_at"),
            to_location_id: val("to_location_id"),
            handled_by: val("handled_by"),
            condition_status: val("condition_status"),
            status_after: val("status_after"),
            notes: val("notes"),
            request_key: requestKey,
          }),
        });
        workModal.hide();
        unitCache.clear();
        refreshShellAlerts();
        await loadScreens();
        if (res.receipt && window.TableTools?.printMovementSlip) {
          showActionToast("Screen movement recorded.", "Print Delivery / Pull-Out Slip", () =>
            window.TableTools.printMovementSlip(res.receipt, labels),
          );
        } else {
          notify("Screen movement recorded.");
        }
      },
    );

    document.querySelector('[name="movement_type"]').onchange = () => {
      const m = movementMap[val("movement_type")] || {};
      const allowedLocs = m.types ? locations.filter((l) => m.types.includes(l.type)) : locations;
      const old = val("to_location_id");
      document.querySelector('[name="to_location_id"]').innerHTML = options(
        allowedLocs,
        allowedLocs.some((l) => String(l.id) === old) ? old : "",
      );
      if (m.status && !hasOpenRepairs && u.status !== "on_rental") {
        set("status_after", m.status);
      }
    };
    document.querySelector('[name="movement_type"]').onchange();
  }

  async function bulkMoveForm() {
    const ids = Array.from(selectedUnitIds);
    if (!ids.length) return;
    const requestKey = `bulk-${Date.now()}`;
    const html =
      section(`BULK MOVE · ${ids.length} SELECTED SCREENS`) +
      field("movement_type", "Movement Type", enums(["demo_out", "deploy", "transfer", "pullout", "return_customer"], "transfer"), "select", { required: true }) +
      field("moved_at", "Movement Date", todayManilaIso(), "date", { required: true }) +
      field("to_location_id", "Destination Location", options(locations, ""), "select", { required: true }) +
      field("handled_by", "Handled By", user.name, "text", { required: true, max: 100 }) +
      field("condition_status", "Condition Check (Optional Override)", `<option value="">Keep Each Unit's Current Condition</option>${enums(["new", "used", "defective"], "")}`, "select") +
      field("status_after", "Screen Status After Move", enums(["in_stock", "on_demo", "deployed"], "deployed"), "select") +
      field("notes", "Notes / Delivery Reference", "", "textarea", { wide: true });

    openForm(
      "Move Selected Screens",
      `Apply one destination movement across ${ids.length} screens (sold/retired/on-rental screens are blocked server-side).`,
      html,
      async () => {
        const res = await api("movements.php?action=bulk", {
          method: "POST",
          body: JSON.stringify({
            unit_ids: ids,
            movement_type: val("movement_type"),
            moved_at: val("moved_at"),
            to_location_id: val("to_location_id"),
            handled_by: val("handled_by"),
            condition_status: val("condition_status") || null,
            status_after: val("status_after"),
            notes: val("notes"),
            request_key: requestKey,
          }),
        });
        workModal.hide();
        selectedUnitIds.clear();
        unitCache.clear();
        refreshShellAlerts();
        await loadScreens();
        if (res.receipt && window.TableTools?.printMovementSlip) {
          showActionToast(
            `Moved ${res.count} screens.`,
            "Print Delivery / Pull-Out Slip",
            () => window.TableTools.printMovementSlip(res.receipt, labels),
          );
        } else {
          notify(`Moved ${res.count} screens.`);
        }
      },
      { saveLabel: `Move ${ids.length} Screens` },
    );
  }

  async function saleForm(unitId) {
    let u = unitId ? await getScreenUnit(unitId) : null;
    const isEdit = Boolean(u && u.status === "sold");
    const candidates = isEdit
      ? [u]
      : ((await api("units.php?per_page=1000&not_retired=1&unsold_only=1")).units || []).filter(
          (item) => item.status !== "on_rental",
        );
    let attWidget = null;

    const html =
      section("SCREEN") +
      `<div class="field-wide"><label class="form-label">Select Screen *</label><div id="saleUnitPicker"></div></div>` +
      section("CUSTOMER DETAILS") +
      field("customer_name", "Customer / Company Name", u?.customer_name, "text", { required: true, max: 150 }) +
      field("contact_person", "Contact Person", u?.contact_person, "text", { max: 100 }) +
      field("contact_number", "Contact Number", u?.contact_number, "text", { max: 40 }) +
      field("installation_location_id", "Installation Location", options(locations.filter((l) => l.type !== "warehouse"), u?.installation_location_id), "select", { required: true }) +
      section("SALE & CUSTOMER WARRANTY") +
      field("sale_date", "Sale Date", formatDateInput(u?.sale_date), "date", { required: true }) +
      field("warranty_start", "Warranty Start", formatDateInput(u?.warranty_start), "date") +
      field("warranty_end", "Warranty End", u?.warranty_end, "date") +
      field("warranty_notes", "Warranty Notes", u?.warranty_notes, "textarea") +
      field("notes", "Sale Notes", u?.sale_notes, "textarea") +
      `<div id="saleAttachmentsHost" class="field-wide"></div>`;

    openForm(
      isEdit ? "Edit Sale Record" : "Record Sale",
      "Screens that remain unsold until delivered should use Move Screen first.",
      html,
      async () => {
        const chosenUnitId = isEdit ? u.id : Number(unitPicker?.getValue() || 0);
        if (!chosenUnitId) throw new Error("Select a screen to record the sale.");
        const res = await api("sales.php", {
          method: isEdit ? "PUT" : "POST",
          body: JSON.stringify({
            item_unit_id: chosenUnitId,
            customer_name: val("customer_name"),
            contact_person: val("contact_person"),
            contact_number: val("contact_number"),
            installation_location_id: val("installation_location_id"),
            sale_date: val("sale_date"),
            warranty_start: val("warranty_start"),
            warranty_end: val("warranty_end"),
            warranty_notes: val("warranty_notes"),
            notes: val("notes"),
          }),
        });
        if (attWidget) {
          await attWidget.flushPending(res.item_unit_id || chosenUnitId);
        }
        workModal.hide();
        unitCache.clear();
        refreshShellAlerts();
        await loadScreens();
        notify(isEdit ? "Sale updated." : "Sale recorded.");
      },
    );

    const unitPicker = window.TableTools.mountScreenPicker($("saleUnitPicker"), {
      name: "item_unit_id",
      units: candidates,
      value: u ? u.id : "",
      disabled: isEdit,
      required: true,
    });
    if (window.Attachments?.renderWidget) {
      attWidget = window.Attachments.renderWidget($("saleAttachmentsHost"), {
        entityType: "sale",
        entityId: u ? u.id : null,
        canEdit: canWrite,
        title: "Signed Delivery Receipts & Handover Photos",
      });
    }
  }

  /* ===================== RENTALS MODULE ===================== */
  let rentalsList = [];
  let rentalStats = { active: 0, overdue: 0, due_soon: 0, returned: 0 };

  function buildRentalsQuery(perPage = 30, pageOverride = null) {
    const q = new URLSearchParams({
      search: $("rentalSearch")?.value || "",
      status: $("rentalStatusFilter")?.value || "",
      location_id: $("rentalLocFilter")?.value || "",
      page: String(pageOverride || pageNumber),
      per_page: String(perPage),
    });
    if (sortState.key) {
      q.set("sort_key", sortState.key);
      q.set("sort_dir", sortState.dir);
    }
    return q;
  }

  function renderRentals() {
    renderPagination("rentalCount", totalRecords, "rentals");
    const statusFilter = $("rentalStatusFilter")?.value || "";
    const statsHost = $("rentalAlertStrip");
    if (statsHost) {
      const cards = [
        ["active", "Active Rentals", rentalStats.active || 0, ""],
        ["overdue", "Overdue Returns", rentalStats.overdue || 0, rentalStats.overdue > 0 ? "alert-card-danger" : ""],
        ["due_soon", "Due Within 3 Days", rentalStats.due_soon || 0, rentalStats.due_soon > 0 ? "alert-card-warn" : ""],
        ["returned", "Returned History", rentalStats.returned || 0, ""],
      ];
      statsHost.innerHTML = cards
        .map(
          ([key, label, count, tone]) =>
            `<button type="button" class="alert-card ${tone}${statusFilter === key ? " active" : ""}" data-rental-quick="${key}"><span class="alert-card-count">${count}</span><span class="alert-card-label">${label}</span></button>`,
        )
        .join("");
    }

    $("rentalTable").innerHTML =
      `<div class="table-flat"><div class="table-responsive" tabindex="0" role="region" aria-label="Screen rentals"><table class="table align-middle"><thead><tr><th data-sort-key="client_name">Client / Contract</th><th>Screen</th><th>Site Location</th><th data-sort-key="start_date">Start Date</th><th data-sort-key="expected_return_date">Expected Return</th><th data-sort-key="rental_status">Status</th><th>Actions</th></tr></thead><tbody>${rentalsList.map((r) => `<tr><td><strong>${esc(r.client_name)}</strong><div class="cell-secondary">${esc(r.contact_person || "—")}${r.contact_number ? ` · ${esc(r.contact_number)}` : ""}${r.contract_ref ? ` · Ref: ${esc(r.contract_ref)}` : ""}</div></td><td><strong>${esc(r.asset_tag || r.serial_number)}</strong><div class="cell-secondary">${esc(r.model_name || "")}${r.screen_size ? ` · ${esc(r.screen_size)}` : ""}</div></td><td>${esc(r.site_location_name || "—")}</td><td>${esc(day(r.start_date))}</td><td>${esc(day(r.expected_return_date))}${r.is_overdue ? ` <span class="pill pill-repair">Overdue</span>` : r.is_due_soon ? ` <span class="pill pill-warn">Due Soon</span>` : ""}</td><td>${badge(r.rental_status)}${r.returned_at ? `<div class="cell-secondary">Returned ${esc(day(r.returned_at))}</div>` : ""}</td><td><div class="d-flex flex-wrap gap-1"><button type="button" class="btn btn-sm btn-outline-secondary" data-rental-act="view" data-id="${r.id}">Details</button>${canWrite && r.rental_status === "active" ? `<button type="button" class="btn btn-sm btn-outline-primary" data-rental-act="extend" data-id="${r.id}">Extend</button><button type="button" class="btn btn-sm btn-primary" data-rental-act="return" data-id="${r.id}">Return</button>` : ""}</div></td></tr>`).join("") || '<tr><td colspan="7" class="empty-state">No rentals match these filters.</td></tr>'}</tbody></table></div></div>`;

    if (window.TableTools?.bindSortHeaders) {
      window.TableTools.bindSortHeaders($("rentalTable"), sortState, () => {
        pageNumber = 1;
        loadRentals().catch(error);
      });
    }
  }

  async function loadRentals() {
    const n = ++loadNumber;
    const d = await api("rentals.php?" + buildRentalsQuery(30));
    if (n !== loadNumber) return;
    rentalsList = d.rentals || [];
    totalRecords = Number(d.total ?? rentalsList.length);
    totalPages = Number(d.total_pages || Math.max(1, Math.ceil(totalRecords / 30)));
    rentalStats = d.stats || { active: 0, overdue: 0, due_soon: 0, returned: 0 };
    renderRentals();
  }

  async function rentals() {
    primary("Start Rental", () => rentalForm());
    const qs = new URLSearchParams(location.search);
    const initialStatus = qs.get("status") || "";
    $("pageBody").innerHTML = `
      <div class="alert-strip mb-3" id="rentalAlertStrip"></div>
      <div class="card-flat filter-bar">
        <div><label for="rentalSearch">Search Rentals</label><input id="rentalSearch" class="form-control" placeholder="Client, contact, contract ref, asset tag" maxlength="150"></div>
        <div><label for="rentalStatusFilter">Status</label><select id="rentalStatusFilter" class="form-select"><option value="">All Rentals</option>${enums(["active", "overdue", "due_soon", "returned"], initialStatus)}</select></div>
        <div><label for="rentalLocFilter">Site Location</label><select id="rentalLocFilter" class="form-select"><option value="">All Locations</option>${options(locations, "", false)}</select></div>
        <div class="d-flex align-items-end"><button type="button" class="btn btn-outline-secondary btn-sm" id="exportRentalsCsvBtn">Export CSV</button></div>
      </div>
      <div id="rentalTable"></div>
      <div class="record-count" id="rentalCount"></div>`;

    if ($("rentalStatusFilter") && initialStatus) {
      $("rentalStatusFilter").value = initialStatus;
    }

    let timer;
    $("rentalSearch").oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        pageNumber = 1;
        loadRentals().catch(error);
      }, 280);
    };
    $("rentalStatusFilter").onchange = () => {
      pageNumber = 1;
      loadRentals().catch(error);
    };
    $("rentalLocFilter").onchange = () => {
      pageNumber = 1;
      loadRentals().catch(error);
    };
    $("exportRentalsCsvBtn").onclick = async () => {
      const d = await api("rentals.php?" + buildRentalsQuery(1000, 1));
      window.TableTools.exportCsv(
        `screen-rentals-${todayManilaIso()}.csv`,
        [
          { label: "Contract Ref", key: "contract_ref" },
          { label: "Client", key: "client_name" },
          { label: "Contact Person", key: "contact_person" },
          { label: "Contact Number", key: "contact_number" },
          { label: "Asset Tag", key: "asset_tag" },
          { label: "Serial Number", key: "serial_number" },
          { label: "Screen Type", key: "model_name" },
          { label: "Site Location", key: "site_location_name" },
          { label: "Start Date", key: "start_date" },
          { label: "Expected Return", key: "expected_return_date" },
          { label: "Rental Status", value: (r) => (r.is_overdue ? "Overdue" : labels[r.rental_status] || r.rental_status) },
          { label: "Returned At", key: "returned_at" },
        ],
        d.rentals || [],
      );
    };

    await loadRentals();
  }

  async function rentalForm(id = null, presetUnitId = null) {
    const existing = id ? (await api("rentals.php?id=" + id)).rental : null;
    const isEdit = Boolean(existing);
    const eligibleUnits = isEdit
      ? [
          {
            id: existing.item_unit_id,
            asset_tag: existing.asset_tag,
            serial_number: existing.serial_number,
            model_name: existing.model_name,
            screen_size: existing.screen_size,
            location_name: existing.site_location_name,
          },
        ]
      : ((await api("units.php?per_page=1000&not_retired=1&unsold_only=1")).units || []).filter(
          (u) => u.status !== "on_rental" && Number(u.open_repairs || 0) === 0,
        );

    let attWidget = null;
    const defaultStart = todayManilaIso();
    const defaultReturn = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(Date.now() + 7 * 86400000));

    const html =
      section("SCREEN TO RENT OUT") +
      `<div class="field-wide"><label class="form-label">Select Screen *</label><div id="rentalUnitPicker"></div></div>` +
      section("CLIENT & SITE") +
      field("client_name", "Client / Company Name", existing?.client_name, "text", { required: true, max: 150 }) +
      field("site_location_id", "Site / Event Location", options(locations.filter((l) => l.type !== "warehouse"), existing?.site_location_id), "select", { required: true }) +
      field("contact_person", "Contact Person", existing?.contact_person, "text", { max: 100 }) +
      field("contact_number", "Contact Number", existing?.contact_number, "text", { max: 40 }) +
      section("RENTAL SCHEDULE") +
      field("start_date", "Start Date", existing?.start_date || defaultStart, "date", { required: true }) +
      field("expected_return_date", "Expected Return Date", existing?.expected_return_date || defaultReturn, "date", { required: true }) +
      field("contract_ref", "Contract / PO / Quotation Ref", existing?.contract_ref, "text", { max: 100 }) +
      (!isEdit ? field("handled_by", "Handled By", user.name, "text", { max: 100 }) : "") +
      field("notes", "Notes / Remarks", existing?.notes, "textarea", { wide: true }) +
      `<div id="rentalAttachmentsHost" class="field-wide"></div>`;

    openForm(
      isEdit ? "Edit Rental" : "Start Screen Rental",
      "Screen status updates to On Rental automatically and creates a dispatch record.",
      html,
      async () => {
        const chosenUnitId = isEdit ? existing.item_unit_id : Number(unitPicker?.getValue() || 0);
        if (!chosenUnitId) throw new Error("Select a screen to rent out.");
        const res = await api("rentals.php", {
          method: isEdit ? "PUT" : "POST",
          body: JSON.stringify({
            id: existing?.id,
            item_unit_id: chosenUnitId,
            client_name: val("client_name"),
            site_location_id: val("site_location_id"),
            contact_person: val("contact_person"),
            contact_number: val("contact_number"),
            start_date: val("start_date"),
            expected_return_date: val("expected_return_date"),
            contract_ref: val("contract_ref"),
            handled_by: !isEdit ? val("handled_by") : undefined,
            notes: val("notes"),
          }),
        });
        if (attWidget) {
          await attWidget.flushPending(res.id || existing?.id);
        }
        workModal.hide();
        unitCache.clear();
        refreshShellAlerts();
        if (page === "rentals") await loadRentals();
        else await loadScreens();

        if (!isEdit && res.receipt && window.TableTools?.printMovementSlip) {
          showActionToast("Rental started.", "Print Rental Dispatch Slip", () =>
            window.TableTools.printMovementSlip(res.receipt, labels),
          );
        } else {
          notify(isEdit ? "Rental updated." : "Rental started.");
        }
      },
    );

    const unitPicker = window.TableTools.mountScreenPicker($("rentalUnitPicker"), {
      name: "item_unit_id",
      units: eligibleUnits,
      value: existing ? existing.item_unit_id : presetUnitId || "",
      disabled: isEdit,
      required: true,
    });
    if (window.Attachments?.renderWidget) {
      attWidget = window.Attachments.renderWidget($("rentalAttachmentsHost"), {
        entityType: "rental",
        entityId: existing ? existing.id : null,
        canEdit: canWrite,
        title: "Rental Contracts & Setup Photos",
      });
    }
  }

  async function extendRentalForm(id) {
    const r = (await api("rentals.php?id=" + id)).rental;
    const html =
      section(`EXTEND RENTAL · ${r.asset_tag || r.client_name}`) +
      field("expected_return_date", "New Expected Return Date", r.expected_return_date, "date", { required: true }) +
      field("notes", "Extension Reason / Notes", "", "textarea", { wide: true });
    openForm("Extend Rental", `Current due date: ${r.expected_return_date}`, html, async () => {
      await api("rentals.php?action=extend", {
        method: "POST",
        body: JSON.stringify({
          id,
          expected_return_date: val("expected_return_date"),
          notes: val("notes"),
        }),
      });
      workModal.hide();
      refreshShellAlerts();
      await loadRentals();
      notify("Rental due date extended.");
    });
  }

  async function returnRentalForm(id) {
    const r = (await api("rentals.php?id=" + id)).rental;
    const warehouses = locations.filter((l) => ["warehouse", "branch"].includes(l.type));
    const html =
      section(`RETURN SCREEN · ${r.asset_tag || "#" + r.item_unit_id}`) +
      field("return_location_id", "Return Warehouse / Branch", options(warehouses.length ? warehouses : locations, ""), "select", { required: true }) +
      field("condition_status", "Returned Condition", enums(["new", "used", "defective"], r.condition_status || "used"), "select", { required: true }) +
      field("handled_by", "Handled By", user.name, "text", { required: true, max: 100 }) +
      field("notes", "Return Inspection Notes", "", "textarea", { wide: true });

    openForm(
      "Return Rented Screen",
      `Client: ${r.client_name} · Screen returns to warehouse as In Stock (or Under Repair if repairs are open).`,
      html,
      async () => {
        const res = await api("rentals.php?action=return", {
          method: "POST",
          body: JSON.stringify({
            id,
            return_location_id: val("return_location_id"),
            condition_status: val("condition_status"),
            handled_by: val("handled_by"),
            notes: val("notes"),
          }),
        });
        workModal.hide();
        unitCache.clear();
        refreshShellAlerts();
        await loadRentals();
        if (res.receipt && window.TableTools?.printMovementSlip) {
          showActionToast("Screen returned from rental.", "Print Return Receipt", () =>
            window.TableTools.printMovementSlip(res.receipt, labels),
          );
        } else {
          notify("Screen returned from rental.");
        }
      },
      { saveLabel: "Confirm Return" },
    );
  }

  async function viewRental(id) {
    const r = (await api("rentals.php?id=" + id)).rental;
    $("detailTitle").textContent = `${r.client_name} · ${r.asset_tag || "Rental"}`;
    const grid = (pairs) =>
      `<div class="detail-grid">${pairs
        .map(
          ([k, v]) =>
            `<div class="detail-item"><div class="detail-label">${esc(k)}</div><div class="detail-value">${esc(v || "Not recorded")}</div></div>`,
        )
        .join("")}</div>`;

    $("detailBody").innerHTML = `
      <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>${badge(r.rental_status)} ${r.is_overdue ? `<span class="pill pill-repair ms-1">Overdue</span>` : r.is_due_soon ? `<span class="pill pill-warn ms-1">Due Soon</span>` : ""}</div>
        <div class="d-flex gap-2">
          ${canWrite && r.rental_status === "active" ? `<button type="button" class="btn btn-sm btn-outline-primary" id="modalEditRentalBtn">Edit</button><button type="button" class="btn btn-sm btn-outline-primary" id="modalExtendRentalBtn">Extend</button><button type="button" class="btn btn-sm btn-primary" id="modalReturnRentalBtn">Return</button>` : ""}
          <button type="button" class="btn btn-sm btn-outline-secondary" id="modalPrintRentalSlipBtn">Print Slip</button>
          <button type="button" class="btn btn-sm btn-outline-secondary" id="modalOpenRentalUnitBtn">Open Screen</button>
        </div>
      </div>
      ${grid([
        ["Screen Asset Tag", r.asset_tag],
        ["Serial Number", r.serial_number],
        ["Screen Type", [r.model_name, r.screen_size].filter(Boolean).join(" · ")],
        ["Client / Company", r.client_name],
        ["Site Location", r.site_location_name],
        ["Contact Person", r.contact_person],
        ["Contact Number", r.contact_number],
        ["Contract Ref", r.contract_ref],
        ["Start Date", r.start_date],
        ["Expected Return Date", r.expected_return_date],
        ["Returned At", r.returned_at || "Still active"],
        ["Recorded By", r.created_by_name],
        ["Notes", r.notes],
      ])}
      <div class="mt-3" id="rentalDetailAttHost"></div>`;

    if (window.Attachments?.renderWidget) {
      window.Attachments.renderWidget($("rentalDetailAttHost"), {
        entityType: "rental",
        entityId: r.id,
        canEdit: canWrite,
        title: "Rental Contracts & Photos",
      });
    }
    if ($("modalEditRentalBtn")) {
      $("modalEditRentalBtn").onclick = () => {
        detailModal.hide();
        rentalForm(r.id);
      };
    }
    if ($("modalExtendRentalBtn")) {
      $("modalExtendRentalBtn").onclick = () => {
        detailModal.hide();
        extendRentalForm(r.id);
      };
    }
    if ($("modalReturnRentalBtn")) {
      $("modalReturnRentalBtn").onclick = () => {
        detailModal.hide();
        returnRentalForm(r.id);
      };
    }
    if ($("modalPrintRentalSlipBtn")) {
      $("modalPrintRentalSlipBtn").onclick = () => {
        window.TableTools.printMovementSlip(
          {
            movement_id: r.id,
            movement_type: r.rental_status === "returned" ? "rental_return" : "rental_out",
            moved_at: r.start_date,
            from_location_name: "Warehouse",
            to_location_name: r.site_location_name,
            handled_by: r.contact_person || r.client_name,
            recorded_by: r.created_by_name,
            notes: [r.contract_ref ? `Contract: ${r.contract_ref}` : "", r.notes].filter(Boolean).join(" · "),
            units: [
              {
                id: r.item_unit_id,
                asset_tag: r.asset_tag,
                serial_number: r.serial_number,
                model_name: [r.model_name, r.screen_size].filter(Boolean).join(" "),
                condition_status: r.condition_status,
                status: r.screen_status,
              },
            ],
          },
          labels,
        );
      };
    }
    if ($("modalOpenRentalUnitBtn")) {
      $("modalOpenRentalUnitBtn").onclick = () => {
        detailModal.hide();
        view(r.item_unit_id, "overview");
      };
    }
    detailModal.show();
  }

  /* ===================== REPAIRS MODULE ===================== */
  function buildRepairPartRowHtml(partId = "", qty = 1) {
    const partOpts = partsCatalog
      .map(
        (p) =>
          `<option value="${p.id}"${String(p.id) === String(partId) ? " selected" : ""}>${esc(p.part_name)} (${esc(p.location_name || "No loc")} · ${p.quantity} avail)</option>`,
      )
      .join("");
    return `<div class="repair-part-row">
      <select class="form-select repair-part-select"><option value="">— Select Spare Part —</option>${partOpts}</select>
      <input type="number" class="form-control repair-part-qty" min="1" value="${Number(qty || 1)}" aria-label="Part quantity">
      <button type="button" class="btn btn-sm btn-outline-danger repair-part-remove">Remove</button>
    </div>`;
  }

  async function repairForm(id, unitId) {
    const r = id ? (await api("maintenance.php?id=" + id)).log : {};
    const isEdit = Boolean(r.id);
    const units = isEdit
      ? [
          {
            id: r.item_unit_id,
            asset_tag: r.asset_tag,
            serial_number: r.serial_number,
            model_name: r.model_name,
            screen_size: r.screen_size,
            status: r.screen_status,
            location_name: r.repair_location_name,
            current_location_id: r.unit_location_id,
            customer_name: r.sale_customer,
          },
        ]
      : (await api("units.php?per_page=1000&not_retired=1")).units || [];

    const initialUnit = units.find((u) => Number(u.id) === Number(unitId || r.item_unit_id));
    if (!partsCatalog.length) {
      partsCatalog = (await api("parts.php?per_page=1000")).parts || [];
    }

    const warrantyValue =
      r.warranty_status ||
      (initialUnit && (initialUnit.warranty_end || initialUnit.warranty_expiry)
        ? String(initialUnit.warranty_end || initialUnit.warranty_expiry).slice(0, 10) >= todayManilaIso()
          ? "active"
          : "expired"
        : "unknown");

    let attWidget = null;
    const existingParts = Array.isArray(r.parts_used) ? r.parts_used : [];

    const html =
      section("SCREEN") +
      `<div class="field-wide"><label class="form-label">Select Screen *</label><div id="repairUnitPicker"></div></div>` +
      section("CLIENT & SCREEN SNAPSHOT") +
      field("repair_mode", "Repair Location Type", enums(["warehouse", "on_site"], r.repair_mode || "warehouse"), "select") +
      field("client_name", "Client Name", r.client_name ?? initialUnit?.customer_name, "text", { max: 150 }) +
      field("contact_person", "Contact Person", r.contact_person ?? initialUnit?.contact_person, "text", { max: 100 }) +
      field("contact_number", "Contact Number", r.contact_number ?? initialUnit?.contact_number, "text", { max: 40 }) +
      field("color", "Color", r.color ?? initialUnit?.color, "text", { max: 50 }) +
      field(
        "warranty_status",
        "Warranty Status",
        ["active", "expired", "unknown"].map((w) => `<option value="${w}"${w === warrantyValue ? " selected" : ""}>${w === "active" ? "Under Warranty" : w === "expired" ? "Expired" : "Unknown"}</option>`).join(""),
        "select",
      ) +
      section("ISSUE & DEFECTIVE PART") +
      field("defective_part", "Defective Part / Component", r.defective_part, "text", { max: 100 }) +
      field("reported_by", "Reported By", r.reported_by, "text", { max: 100 }) +
      field("issue_description", "Issue Description", r.issue_description, "textarea", { wide: true, required: true }) +
      section("REPAIR STATUS & LOCATION") +
      field(
        "repair_status",
        "Repair Status",
        enums(["waiting_quotation", "waiting_parts", "in_progress", "resolved"], r.repair_status || "waiting_quotation"),
        "select",
        { required: true },
      ) +
      field("repair_location_id", "Repair Location", options(locations, r.repair_location_id), "select", { required: true }) +
      `<div class="field-wide small text-muted" id="repairLocationNote"></div>` +
      field("technician", "Technician", r.technician, "text", { max: 100 }) +
      `<div id="returnBox">${field("return_status", "Return Status After Resolution", enums(["in_stock", "on_demo", "deployed"], r.return_status || "in_stock"), "select")}</div>` +
      field("resolution_notes", "Resolution Notes", r.resolution_notes, "textarea", { wide: true }) +
      field("remarks", "Remarks", r.remarks, "textarea", { wide: true }) +
      section("SPARE PARTS USED (DEDUCTS FROM PARTS STOCK IMMEDIATELY)") +
      `<div class="field-wide">
        <div class="repair-parts-list" id="repairPartsList">${existingParts.map((p) => buildRepairPartRowHtml(p.part_id, p.quantity)).join("")}</div>
        <button type="button" class="btn btn-sm btn-outline-primary mt-2" id="addRepairPartBtn">+ Add Spare Part</button>
        <p class="form-text mb-0">Attaching parts immediately deducts from Parts Available and logs a stock movement. Updating quantities or removing rows adjusts stock automatically.</p>
      </div>` +
      `<div id="repairAttachmentsHost" class="field-wide"></div>`;

    openForm(
      isEdit ? "Update Repair" : "Log Repair",
      "Tickets start at Waiting for Quotation Approval. Screen movement is required only for In Progress and Resolved.",
      html,
      async () => {
        const chosenUnitId = isEdit ? r.item_unit_id : Number(unitPicker?.getValue() || 0);
        if (!chosenUnitId) throw new Error("Select a screen for this repair.");

        const partMap = new Map();
        document.querySelectorAll("#repairPartsList .repair-part-row").forEach((row) => {
          const pid = Number(row.querySelector(".repair-part-select")?.value || 0);
          const qty = Number(row.querySelector(".repair-part-qty")?.value || 0);
          if (pid > 0 && qty > 0) {
            partMap.set(pid, (partMap.get(pid) || 0) + qty);
          }
        });
        const partsUsed = Array.from(partMap.entries()).map(([part_id, quantity]) => ({ part_id, quantity }));

        const saved = await api("maintenance.php", {
          method: isEdit ? "PUT" : "POST",
          body: JSON.stringify({
            id: r.id,
            item_unit_id: chosenUnitId,
            repair_mode: val("repair_mode"),
            client_name: val("client_name"),
            contact_person: val("contact_person"),
            contact_number: val("contact_number"),
            color: val("color"),
            warranty_status: val("warranty_status"),
            defective_part: val("defective_part"),
            reported_by: val("reported_by"),
            issue_description: val("issue_description"),
            repair_status: val("repair_status"),
            repair_location_id: val("repair_location_id"),
            technician: val("technician"),
            return_status: val("return_status"),
            resolution_notes: val("resolution_notes"),
            remarks: val("remarks"),
            parts_used: partsUsed,
          }),
        });

        if (attWidget) {
          await attWidget.flushPending(saved.id || r.id);
        }
        partsCatalog = (await api("parts.php?per_page=1000")).parts || [];
        workModal.hide();
        unitCache.clear();
        refreshShellAlerts();
        if (page === "repairs") await loadRepairs();
        else await loadScreens();

        const baseMsg = isEdit ? "Repair updated." : "Repair logged.";
        notify(saved.email_notice ? `${baseMsg} ${saved.email_notice}` : baseMsg);
      },
    );

    const unitPicker = window.TableTools.mountScreenPicker($("repairUnitPicker"), {
      name: "item_unit_id",
      units,
      value: r.item_unit_id || unitId || "",
      disabled: isEdit,
      required: true,
      onChange: (chosen) => {
        if (!chosen) return;
        set("client_name", chosen.customer_name);
        set("contact_person", chosen.contact_person);
        set("contact_number", chosen.contact_number);
        set("color", chosen.color);
        const wDate = chosen.warranty_end || chosen.warranty_expiry;
        set(
          "warranty_status",
          wDate ? (String(wDate).slice(0, 10) >= todayManilaIso() ? "active" : "expired") : "unknown",
        );
        syncLocations();
        syncReturn();
      },
    });

    if (window.Attachments?.renderWidget) {
      attWidget = window.Attachments.renderWidget($("repairAttachmentsHost"), {
        entityType: "repair",
        entityId: r.id || null,
        canEdit: canWrite,
        title: "Quotation PDFs & Defect Photos",
      });
    }

    const partsHost = $("repairPartsList");
    $("addRepairPartBtn").addEventListener("click", () => {
      partsHost.insertAdjacentHTML("beforeend", buildRepairPartRowHtml());
    });
    partsHost.addEventListener("click", (e) => {
      const rem = e.target.closest(".repair-part-remove");
      if (rem) rem.closest(".repair-part-row").remove();
    });

    const selectedUnitObj = () => {
      const uid = Number(unitPicker?.getValue() || r.item_unit_id || 0);
      return units.find((u) => Number(u.id) === uid) || initialUnit || null;
    };

    const syncReturn = () => {
      const u = selectedUnitObj();
      const showReturn =
        val("repair_status") === "resolved" &&
        u &&
        !["sold", "on_rental"].includes(u.status);
      $("returnBox").classList.toggle("d-none", !showReturn);
    };

    const syncLocations = () => {
      const u = selectedUnitObj();
      const allowed =
        val("repair_mode") === "warehouse"
          ? locations.filter((l) => ["warehouse", "branch"].includes(l.type))
          : locations.filter((l) => l.type !== "warehouse");
      const old = val("repair_location_id");
      document.querySelector('[name="repair_location_id"]').innerHTML = options(
        allowed,
        allowed.some((l) => String(l.id) === old) ? old : u?.current_location_id,
      );
      $("repairLocationNote").textContent =
        `Current screen location: ${u?.location_name || "Not recorded"}. Waiting for Quotation Approval and Waiting for Parts can be logged right away; move the screen to the repair location before moving to In Progress or Resolved.${u?.status === "sold" ? " This screen remains Sold throughout repair." : ""}`;
    };

    document.querySelector('[name="repair_mode"]').onchange = syncLocations;
    document.querySelector('[name="repair_status"]').onchange = syncReturn;
    syncLocations();
    syncReturn();
  }

  function buildRepairsQuery(perPage = 30, pageOverride = null) {
    const q = new URLSearchParams({
      search: $("repairSearch")?.value || "",
      status: $("repairFilter")?.value || "",
      alert: $("repairAlertFilter")?.value || "",
      page: String(pageOverride || pageNumber),
      per_page: String(perPage),
    });
    const uid = new URLSearchParams(location.search).get("unit_id");
    if (uid) q.set("unit_id", uid);
    if (sortState.key) {
      q.set("sort_key", sortState.key);
      q.set("sort_dir", sortState.dir);
    }
    return q;
  }

  async function renderRepairAlertStrip() {
    const host = $("repairAlertStrip");
    if (!host) return;
    try {
      const d = await api("alerts.php");
      const r = d.alerts?.repairs || {};
      const curStatus = $("repairFilter")?.value || "";
      const curAlert = $("repairAlertFilter")?.value || "";
      const cards = [
        ["status:waiting_quotation", "Waiting Quotation", r.waiting_quotation || 0, ""],
        ["status:waiting_parts", "Waiting Parts", r.waiting_parts || 0, "alert-card-warn"],
        ["status:in_progress", "In Progress", r.in_progress || 0, ""],
        ["alert:aging", "Aging > 7 Days", r.aging_open || 0, (r.aging_open || 0) > 0 ? "alert-card-danger" : ""],
        ["alert:needs_move", "Needs Move", r.needs_move || 0, (r.needs_move || 0) > 0 ? "alert-card-warn" : ""],
        ["alert:unassigned", "Unassigned Tech", r.unassigned || 0, ""],
      ];
      host.innerHTML = cards
        .map(([key, label, cnt, tone]) => {
          const [kind, valKey] = key.split(":");
          const isActive =
            (kind === "status" && curStatus === valKey && !curAlert) ||
            (kind === "alert" && curAlert === valKey);
          return `<button type="button" class="alert-card ${tone}${isActive ? " active" : ""}" data-repair-quick="${key}"><span class="alert-card-count">${cnt}</span><span class="alert-card-label">${label}</span></button>`;
        })
        .join("");
    } catch (_) {}
  }

  async function repairs() {
    primary("Log Repair", () => repairForm());
    const q = new URLSearchParams(location.search);
    const initialStatus = q.get("status") || "";
    const initialAlert = q.get("alert") || "";

    $("pageBody").innerHTML = `
      <div class="alert-strip mb-3" id="repairAlertStrip"></div>
      <div class="card-flat filter-bar">
        <div><label for="repairSearch">Search Repairs</label><input id="repairSearch" class="form-control" placeholder="Asset tag, serial, customer, tech or issue" maxlength="150"></div>
        <div><label for="repairFilter">Repair Status</label><select id="repairFilter" class="form-select"><option value="">All Statuses</option>${enums(["waiting_quotation", "waiting_parts", "in_progress", "resolved"], initialStatus)}</select></div>
        <div><label for="repairAlertFilter">Alert Filter</label><select id="repairAlertFilter" class="form-select"><option value="">All Tickets</option><option value="aging"${initialAlert === "aging" ? " selected" : ""}>Aging (&gt; 7 days)</option><option value="needs_move"${initialAlert === "needs_move" ? " selected" : ""}>Needs Physical Move</option><option value="unassigned"${initialAlert === "unassigned" ? " selected" : ""}>Unassigned Technician</option></select></div>
        <div><label>Screen Filter</label><p class="mb-0 small text-muted">${q.get("unit_id") ? 'One screen · <a href="repairs.html">Clear filter</a>' : "All screens, including sold"}</p></div>
        <div class="d-flex align-items-end"><button type="button" class="btn btn-outline-secondary btn-sm" id="exportRepairsCsvBtn">Export CSV</button></div>
      </div>
      <div id="repairTable"></div>
      <div class="record-count" id="repairCount"></div>`;

    if ($("repairFilter") && initialStatus) $("repairFilter").value = initialStatus;

    let timer;
    $("repairSearch").oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        pageNumber = 1;
        loadRepairs().catch(error);
      }, 280);
    };
    $("repairFilter").onchange = () => {
      pageNumber = 1;
      loadRepairs().catch(error);
    };
    $("repairAlertFilter").onchange = () => {
      pageNumber = 1;
      loadRepairs().catch(error);
    };
    $("exportRepairsCsvBtn").onclick = async () => {
      const d = await api("maintenance.php?" + buildRepairsQuery(1000, 1));
      window.TableTools.exportCsv(
        `screen-repairs-${todayManilaIso()}.csv`,
        [
          { label: "Ticket #", key: "id" },
          { label: "Asset Tag", key: "asset_tag" },
          { label: "Serial Number", key: "serial_number" },
          { label: "Client", value: (r) => r.sale_customer || r.client_name },
          { label: "Issue", key: "issue_description" },
          { label: "Repair Status", value: (r) => labels[r.repair_status] || r.repair_status },
          { label: "Technician", key: "technician" },
          { label: "Repair Location", key: "repair_location_name" },
          { label: "Parts Used", value: (r) => (r.parts_used || []).map((p) => `${p.part_name} x${p.quantity}`).join("; ") },
          { label: "Reported At", key: "reported_at" },
          { label: "Resolved At", key: "resolved_at" },
        ],
        d.logs || [],
      );
    };

    await loadRepairs();
  }

  async function loadRepairs() {
    const n = ++loadNumber;
    const [d] = await Promise.all([
      api("maintenance.php?" + buildRepairsQuery(30)),
      renderRepairAlertStrip(),
    ]);
    if (n !== loadNumber) return;
    records = d.logs || [];
    totalRecords = Number(d.total ?? records.length);
    totalPages = Number(d.total_pages || Math.max(1, Math.ceil(totalRecords / 30)));
    renderPagination("repairCount", totalRecords, "repairs");

    $("repairTable").innerHTML =
      `<div class="table-flat"><div class="table-responsive" tabindex="0" role="region" aria-label="Repairs list"><table class="table align-middle"><thead><tr><th>Screen</th><th data-sort-key="client_name">Client / Contact</th><th>Issue &amp; Parts</th><th data-sort-key="repair_status">Repair Status</th><th>Repair Location</th><th data-sort-key="technician">Technician</th><th data-sort-key="reported_at">Reported</th><th>Actions</th></tr></thead><tbody>${records.map((r) => `<tr><td><strong>${esc(r.asset_tag || r.serial_number)}</strong><div class="cell-secondary">${r.serial_number ? `S/N: ${esc(r.serial_number)} · ` : ""}${esc(r.model_name || "")} · ${badge(r.screen_status)}</div></td><td><strong>${esc(r.sale_customer || r.client_name || "Internal")}</strong><div class="cell-secondary">${esc(r.contact_person)}${r.contact_number ? ` · ${esc(r.contact_number)}` : ""}</div></td><td class="cell-issue">${esc(r.issue_description)}${r.defective_part ? `<div class="cell-secondary">Part: ${esc(r.defective_part)}</div>` : ""}${(r.parts_used || []).length ? `<div class="cell-secondary text-primary">Stock Used: ${r.parts_used.map((p) => `${esc(p.part_name)} ×${p.quantity}`).join(", ")}</div>` : ""}</td><td>${badge(r.repair_status)}${r.is_aging ? `<div class="mt-1"><span class="pill pill-repair">Aging &gt;7d</span></div>` : ""}${r.needs_move ? `<div class="mt-1"><span class="pill pill-warn">Needs Move</span></div>` : ""}</td><td>${esc(r.repair_location_name || "—")}<div class="cell-secondary">${esc(labels[r.repair_mode] || r.repair_mode)}</div></td><td>${esc(r.technician || "Unassigned")}</td><td>${day(r.reported_at)}</td><td><button type="button" class="btn btn-sm btn-outline-secondary" data-repair="${r.id}">${canWrite ? "Update" : "View"}</button></td></tr>`).join("") || '<tr><td colspan="8" class="empty-state">No repairs match these filters.</td></tr>'}</tbody></table></div></div>`;

    if (window.TableTools?.bindSortHeaders) {
      window.TableTools.bindSortHeaders($("repairTable"), sortState, () => {
        pageNumber = 1;
        loadRepairs().catch(error);
      });
    }
  }

  /* ===================== LOCATIONS MODULE ===================== */
  let filteredLocations = [];

  function locationForm(id) {
    const l = locations.find((x) => String(x.id) === String(id)) || {};
    const html =
      field("name", "Location Name", l.name, "text", { required: true, max: 150 }) +
      field(
        "type",
        "Type",
        [
          ["warehouse", "Warehouse"],
          ["branch", "Branch"],
          ["client_site", "Client Site"],
          ["other", "Other"],
        ]
          .map(([v, label]) => `<option value="${v}"${v === (l.type || "warehouse") ? " selected" : ""}>${label}</option>`)
          .join(""),
        "select",
      ) +
      field("address", "Address", l.address, "textarea", { wide: true, max: 255 });

    openForm(id ? "Edit Location" : "Add Location", "", html, async () => {
      await api("locations.php", {
        method: id ? "PUT" : "POST",
        body: JSON.stringify({
          id,
          name: val("name"),
          type: val("type"),
          address: val("address"),
        }),
      });
      workModal.hide();
      locations = (await api("locations.php")).items || [];
      renderLocationsTable();
      notify(id ? "Location updated." : "Location added.");
    });
  }

  function renderLocationsTable() {
    const term = ($("locSearch")?.value || "").trim().toLowerCase();
    filteredLocations = term
      ? locations.filter((l) =>
          [l.name, l.type, l.address].some((v) => String(v || "").toLowerCase().includes(term)),
        )
      : [...locations];

    if (sortState.key && window.TableTools?.compareValues) {
      filteredLocations.sort((a, b) => window.TableTools.compareValues(a[sortState.key], b[sortState.key], sortState.dir));
    }

    const typeLabels = {
      warehouse: "Warehouse",
      branch: "Branch",
      client_site: "Client Site",
      other: "Other",
    };

    $("locTableHost").innerHTML = `<div class="table-flat"><div class="table-responsive" tabindex="0" role="region" aria-label="Locations"><table class="table align-middle"><thead><tr><th data-sort-key="name">Name</th><th data-sort-key="type">Type</th><th>Address</th><th data-sort-key="unit_count">Assigned Screens</th>${isAdmin ? "<th>Actions</th>" : ""}</tr></thead><tbody>${filteredLocations.map((l) => `<tr><td><strong>${esc(l.name)}</strong></td><td>${esc(typeLabels[l.type] || l.type)}</td><td>${esc(l.address || "—")}</td><td><a href="units.html?location_id=${l.id}" class="pill pill-info text-decoration-none">${Number(l.unit_count || 0)} screens</a></td>${isAdmin ? `<td><div class="d-flex gap-1"><button type="button" class="btn btn-sm btn-outline-secondary" data-loc="${l.id}">Edit</button><button type="button" class="btn btn-sm btn-outline-danger" data-loc-del="${l.id}"${Number(l.unit_count || 0) > 0 ? ' disabled title="Move all screens out before deleting"' : ""}>Delete</button></div></td>` : ""}</tr>`).join("") || `<tr><td colspan="${isAdmin ? 5 : 4}" class="empty-state">No locations match this search.</td></tr>`}</tbody></table></div></div>`;

    if (window.TableTools?.bindSortHeaders) {
      window.TableTools.bindSortHeaders($("locTableHost"), sortState, renderLocationsTable);
    }
  }

  async function renderLocations() {
    if (isAdmin) primary("Add Location", () => locationForm());
    else $("primaryAction").classList.add("d-none");

    $("pageBody").innerHTML = `
      <div class="card-flat filter-bar">
        <div><label for="locSearch">Search Locations</label><input id="locSearch" class="form-control" placeholder="Search by name, type or address" maxlength="150"></div>
        <div class="d-flex align-items-end"><button type="button" class="btn btn-outline-secondary btn-sm" id="exportLocCsvBtn">Export CSV</button></div>
      </div>
      <div id="locTableHost"></div>`;

    $("locSearch").oninput = renderLocationsTable;
    $("exportLocCsvBtn").onclick = () => {
      window.TableTools.exportCsv(
        `locations-${todayManilaIso()}.csv`,
        [
          { label: "Location Name", key: "name" },
          { label: "Type", key: "type" },
          { label: "Address", key: "address" },
          { label: "Assigned Screens", key: "unit_count" },
        ],
        filteredLocations,
      );
    };
    renderLocationsTable();
  }

  /* ===================== SCREEN DETAILS MODAL ===================== */
  async function view(id, tab = "overview") {
    activeUnitId = Number(id);
    const [d, h] = await Promise.all([
      api("units.php?id=" + id),
      api("units.php?history_for=" + id),
    ]);
    const u = d.unit;
    unitCache.set(Number(u.id), u);
    const tabs = [
      ["overview", "Overview"],
      ["specs", "Specs"],
      ["history", "Movement History"],
      ["repairs", "Repairs"],
      ["attachments", "Files"],
    ];
    $("detailTitle").textContent = unitPrimary(u) + " · " + (u.model_name || "");

    const kv = (pairs) =>
      pairs
        .map(
          ([k, v]) =>
            `<div class="detail-item"><div class="detail-label">${esc(k)}</div><div class="detail-value">${esc(v || "Not recorded")}</div></div>`,
        )
        .join("");

    let body = "";
    if (tab === "overview") {
      const actionBar =
        window.UnitCodes && typeof window.UnitCodes.renderOverviewCard === "function"
          ? window.UnitCodes.renderOverviewCard(u, labels)
          : "";
      body = `${actionBar}<div class="detail-grid">${kv([
        ["Screen Type", u.model_name],
        ["Status", labels[u.status] || u.status],
        ["Condition", labels[u.condition_status] || u.condition_status],
        ["Current Location", u.location_name],
        ["Color", u.color],
        ["Active Rental", u.rental_client_name ? `${u.rental_client_name} (Due ${u.rental_due_date || "—"})` : "None"],
        ["Customer", u.customer_name],
        ["Contact Person", u.contact_person],
        ["Contact Number", u.contact_number],
        ["Installation Location", u.installation_location],
        ["Customer Warranty", saleWarranty(u)],
        ["Supplier Warranty", supplierWarranty(u)],
      ])}</div>`;
    } else if (tab === "specs") {
      body = `<div class="detail-grid">${kv([
        ["Asset Tag", u.asset_tag],
        ["Serial Number", u.serial_number],
        ["Category", u.category_name],
        ["Screen Size", u.screen_size],
        ["Display Setup", u.screen_displays === "dual" ? "Dual" : "Single"],
        ["Touch Capability", u.touch_capability === "touch" ? "Touch" : "Non-touch"],
        ["Orientation", u.orientation],
        ["Environment", u.indoor_outdoor],
        ["Operating System", u.os_name],
        ["OS Version", u.os_version],
        ["Processor / CPU", u.processor],
        ["Architecture", u.architecture],
        ["RAM", u.ram],
        ["Storage Capacity", u.storage_capacity],
        ["Features", (u.features || []).map((f) => f.name).join(", ") || "None"],
      ])}</div>`;
    } else if (tab === "history") {
      body = (h.events || []).length
        ? h.events
            .map(
              (e) =>
                `<div class="history-item"><div><strong>${esc(labels[e.event_type] || e.event_type)}</strong> · ${esc(e.summary)}</div><div class="small text-muted">${esc(day(e.occurred_at))} · ${esc(e.performed_by_name)}</div></div>`,
            )
            .join("")
        : '<div class="empty-state">No movement or status history recorded yet.</div>';
    } else if (tab === "repairs") {
      const m = await api("maintenance.php?history_for_unit=" + id);
      body = (m.logs || []).length
        ? m.logs
            .map(
              (r) =>
                `<div class="history-item"><div><strong>${esc(r.issue_description)}</strong> ${badge(r.repair_status)}${r.defective_part ? ` <span class="text-muted">· ${esc(r.defective_part)}</span>` : ""}</div><div class="small text-muted">${esc(day(r.reported_at))} · ${esc(r.repair_location_name)} · ${esc(r.technician || "Unassigned")}${(r.parts_used || []).length ? ` · Parts: ${r.parts_used.map((p) => `${esc(p.part_name)} ×${p.quantity}`).join(", ")}` : ""}</div></div>`,
            )
            .join("")
        : '<div class="empty-state">No repair records for this screen yet.</div>';
    } else if (tab === "attachments") {
      body = `<div id="unitAttHost"></div>`;
    }

    $("detailBody").innerHTML = `<div class="tab-bar">${tabs
      .map(
        ([k, t]) =>
          `<button type="button" class="tab-btn${tab === k ? " active" : ""}" data-tab="${k}">${t}</button>`,
      )
      .join("")}</div>${body}`;

    if (tab === "attachments" && window.Attachments?.renderWidget) {
      window.Attachments.renderWidget($("unitAttHost"), {
        entityType: "unit",
        entityId: u.id,
        canEdit: canWrite,
        title: "Unit Photos, Spec Sheets & Documents",
      });
    }
    detailModal.show();
  }

  /* ===================== GLOBAL EVENT DELEGATION ===================== */
  document.addEventListener("click", async (e) => {
    const batchAct = e.target.closest("[data-batch-act]");
    if (batchAct) {
      const kind = batchAct.dataset.batchAct;
      if (kind === "clear") {
        selectedUnitIds.clear();
        document.querySelectorAll("#tableHost .unit-select-cb").forEach((cb) => (cb.checked = false));
        syncSelectAll(records);
        renderBatchBar();
        return;
      }
      if (kind === "move") {
        bulkMoveForm().catch(error);
        return;
      }
      if (kind === "print") {
        if (!window.UnitCodes) return;
        const selectedUnits = [];
        for (const uid of selectedUnitIds) {
          const item = unitCache.get(uid) || (await getScreenUnit(uid).catch(() => null));
          if (item) selectedUnits.push(item);
        }
        if (selectedUnits.length) {
          window.UnitCodes.openPrintDialog(selectedUnits, labels);
        }
        return;
      }
    }

    const rentalQuick = e.target.closest("[data-rental-quick]");
    if (rentalQuick && $("rentalStatusFilter")) {
      const valKey = rentalQuick.dataset.rentalQuick;
      $("rentalStatusFilter").value = $("rentalStatusFilter").value === valKey ? "" : valKey;
      pageNumber = 1;
      loadRentals().catch(error);
      return;
    }

    const rentalAct = e.target.closest("[data-rental-act]");
    if (rentalAct) {
      const rid = Number(rentalAct.dataset.id);
      const act = rentalAct.dataset.rentalAct;
      if (act === "view") return viewRental(rid).catch(error);
      if (act === "extend") return extendRentalForm(rid).catch(error);
      if (act === "return") return returnRentalForm(rid).catch(error);
    }

    const repairQuick = e.target.closest("[data-repair-quick]");
    if (repairQuick && $("repairFilter") && $("repairAlertFilter")) {
      const [kind, valKey] = repairQuick.dataset.repairQuick.split(":");
      if (kind === "status") {
        $("repairAlertFilter").value = "";
        $("repairFilter").value = $("repairFilter").value === valKey ? "" : valKey;
      } else {
        $("repairFilter").value = "";
        $("repairAlertFilter").value = $("repairAlertFilter").value === valKey ? "" : valKey;
      }
      pageNumber = 1;
      loadRepairs().catch(error);
      return;
    }

    const actBtn = e.target.closest("[data-act]");
    if (actBtn) {
      const a = actBtn.dataset.act;
      const id = Number(actBtn.dataset.id);
      if (a === "prev" && pageNumber > 1) {
        pageNumber--;
        return (page === "rentals" ? loadRentals() : page === "repairs" ? loadRepairs() : loadScreens()).catch(error);
      }
      if (a === "next" && pageNumber < totalPages) {
        pageNumber++;
        return (page === "rentals" ? loadRentals() : page === "repairs" ? loadRepairs() : loadScreens()).catch(error);
      }
      if (a === "view") return view(id, "overview").catch(error);
      if (a === "print") {
        if (!window.UnitCodes) return;
        const unitObj = unitCache.get(id) || (await getScreenUnit(id).catch(() => null));
        if (unitObj) window.UnitCodes.openPrintDialog([unitObj], labels);
        return;
      }
      if (a === "edit") return unitForm(id).catch(error);
      if (a === "move") return moveForm(id).catch(error);
      if (a === "rent") return rentalForm(null, id).catch(error);
      if (a === "sale" || a === "edit-sale") return saleForm(id).catch(error);
      if (a === "repair") return repairForm(0, id).catch(error);
      if (a === "retire") {
        const ok = await window.Futech.confirm(
          "Retire this screen? This stops active inventory counts while keeping history intact.",
          "Retire Screen",
          "Retire",
          true,
        );
        if (!ok) return;
        return api("units.php?id=" + id, { method: "DELETE" })
          .then(() => {
            unitCache.clear();
            refreshShellAlerts();
            return loadScreens();
          })
          .then(() => notify("Screen retired."))
          .catch(error);
      }
    }

    const tabBtn = e.target.closest("[data-tab]");
    if (tabBtn && activeUnitId) {
      view(activeUnitId, tabBtn.dataset.tab).catch(error);
      return;
    }

    const repairBtn = e.target.closest("[data-repair]");
    if (repairBtn) {
      repairForm(Number(repairBtn.dataset.repair)).catch(error);
      return;
    }

    const locEditBtn = e.target.closest("[data-loc]");
    if (locEditBtn) {
      locationForm(Number(locEditBtn.dataset.loc));
      return;
    }

    const locDelBtn = e.target.closest("[data-loc-del]");
    if (locDelBtn) {
      const lid = Number(locDelBtn.dataset.locDel);
      const locObj = locations.find((l) => Number(l.id) === lid);
      const ok = await window.Futech.confirm(
        `Delete location "${locObj?.name || lid}"?`,
        "Delete Location",
        "Delete",
        true,
      );
      if (!ok) return;
      api("locations.php?id=" + lid, { method: "DELETE" })
        .then(async () => {
          locations = (await api("locations.php")).items || [];
          renderLocationsTable();
          notify("Location deleted.");
        })
        .catch(error);
    }
  });

  document.addEventListener("DOMContentLoaded", async () => {
    try {
      const me = await api("auth.php?action=me");
      user = me.user;
      canWrite = ["admin", "staff"].includes(user.role);
      isAdmin = user.role === "admin";
      mountShell(page, user);

      $("logoutBtn").onclick = async () => {
        await api("auth.php?action=logout", { method: "POST" }).catch(() => {});
        location.href = "login.html";
      };

      workModal = new bootstrap.Modal($("workModal"));
      detailModal = new bootstrap.Modal($("detailModal"));

      $("workForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        lastSubmitterId = e.submitter ? e.submitter.id : "saveWorkBtn";
        $("workError").classList.add("d-none");
        try {
          await currentSubmitHandler();
        } catch (err) {
          $("workError").textContent = err.message;
          $("workError").classList.remove("d-none");
        }
      });

      await loadLists();
      const qs = new URLSearchParams(location.search);

      if (page === "dashboard") {
        await dashboard();
      } else if (page === "locations") {
        await renderLocations();
      } else if (page === "repairs") {
        await repairs();
      } else if (page === "rentals") {
        await rentals();
      } else {
        await screens();
        if (qs.get("status") && $("statusFilter")) $("statusFilter").value = qs.get("status");
        if (qs.get("location_id") && $("locationFilter")) $("locationFilter").value = qs.get("location_id");
        if (qs.get("status") || qs.get("location_id")) await loadScreens();
        if (qs.get("screen")) {
          const sid = Number(qs.get("screen"));
          if (sid > 0) {
            if (qs.get("edit") === "1" && canWrite) await unitForm(sid);
            else await view(sid, "overview");
          }
        }
      }
    } catch (err) {
      error(err);
    }
  });
})();
