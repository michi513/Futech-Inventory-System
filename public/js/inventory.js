"use strict";
const I = (() => {
  const $ = (id) => document.getElementById(id),
    esc = (v) =>
      String(v ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
  const labels = {
    in_stock: "In Stock",
    on_demo: "On Demo",
    deployed: "Deployed",
    under_repair: "Under Repair",
    sold: "Sold",
    retired: "Retired",
    pending: "Pending",
    in_progress: "In Progress",
    resolved: "Resolved",
    warehouse: "Warehouse",
    on_site: "On-site",
    new: "New",
    used: "Working / Used",
    defective: "Defective",
  };
  const kinds = {
    in_stock: "success",
    on_demo: "demo",
    deployed: "info",
    under_repair: "repair",
    sold: "sold",
    retired: "retired",
    pending: "pending",
    in_progress: "progress",
    resolved: "success",
  };
  const badge = (v) =>
    `<span class="pill pill-${kinds[v] || "neutral"}">${esc(labels[v] || v || "Not recorded")}</span>`;
  const day = (v) => (v ? esc(String(v).slice(0, 10)) : "—");
  const today = () => {
    let d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const now = () =>
    `${today()}T${String(new Date().getHours()).padStart(2, "0")}:${String(new Date().getMinutes()).padStart(2, "0")}`;
  let user,
    page,
    work,
    detail,
    models = [],
    locations = [],
    features = [],
    records = [],
    pageNumber = 1,
    loadNumber = 0,
    currentDetail = null,
    historyPage = 1,
    historyFilter = "all",
    selectedUnitIds = new Set(),
    unitCache = new Map();
  const canEdit = () => user && ["admin", "staff"].includes(user.role);
  async function api(path, method = "GET", body) {
    const r = await fetch("../api/" + path, {
      method,
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const d = await r.json();
    if (!d.success)
      throw new Error(d.error || "Unable to complete this request.");
    return d;
  }
  function error(e) {
    Futech.notify(e.message || String(e), true);
  }
  function val(name) {
    return document.querySelector(`#workFields [name="${name}"]`)?.value ?? "";
  }
  function set(name, value) {
    const n = document.querySelector(`#workFields [name="${name}"]`);
    if (n) n.value = value ?? "";
  }
  function options(items, value, name = "name", blank = "— Select —") {
    return (
      `<option value="">${blank}</option>` +
      items
        .map(
          (v) =>
            `<option value="${Number(v.id)}" ${String(value) === String(v.id) ? "selected" : ""}>${esc(v[name])}</option>`,
        )
        .join("")
    );
  }
  const specLabels = {
    touch: "Touch",
    non_touch: "Non-touch",
    indoor: "Indoor",
    outdoor: "Outdoor",
    both: "Indoor/Outdoor",
    landscape: "Landscape",
    portrait: "Portrait",
    both_orientation: "Landscape/Portrait",
  };
  function orientationLabel(val) {
    if (!val) return "";
    if (val === "both") return "Landscape/Portrait";
    return specLabels[val] || val;
  }
  function modelLabel(m) {
    if (!m) return "";
    const specs = [];
    if (m.screen_size) specs.push(String(m.screen_size).trim());
    if (m.category_name) specs.push(String(m.category_name).trim());
    specs.push(m.screen_displays === "dual" ? "Dual" : "Single");
    if (m.os_name) specs.push(String(m.os_name).trim());
    if (m.touch_capability && specLabels[m.touch_capability]) {
      specs.push(specLabels[m.touch_capability]);
    }
    if (m.orientation) {
      specs.push(orientationLabel(m.orientation));
    }
    if (m.indoor_outdoor && specLabels[m.indoor_outdoor]) {
      specs.push(specLabels[m.indoor_outdoor]);
    }
    return specs.length
      ? `${m.model_name} — ${specs.join(" · ")}`
      : m.model_name;
  }
  function modelOptions(items, value, blank = "— Select —") {
    return (
      `<option value="">${blank}</option>` +
      items
        .map(
          (m) =>
            `<option value="${Number(m.id)}" ${String(value) === String(m.id) ? "selected" : ""}>${esc(modelLabel(m))}</option>`,
        )
        .join("")
    );
  }
  function unitPrimary(u) {
    return (u && (u.asset_tag || u.serial_number)) || (u && u.id ? `#${u.id}` : "");
  }
  function unitOptionLabel(u) {
    if (!u) return "";
    const parts = [unitPrimary(u)];
    if (u.asset_tag && u.serial_number) parts.push(`S/N: ${u.serial_number}`);
    const modelPart = [u.model_name, u.screen_size].filter(Boolean).join(" ");
    if (modelPart) parts.push(modelPart);
    return parts.join(" · ");
  }
  function unitOptions(items, value, blank = "— Select —") {
    return (
      `<option value="">${blank}</option>` +
      items
        .map(
          (u) =>
            `<option value="${Number(u.id)}" ${String(value) === String(u.id) ? "selected" : ""}>${esc(unitOptionLabel(u))}</option>`,
        )
        .join("")
    );
  }
  function enums(values, value, blank = false) {
    return (
      (blank ? '<option value="">— Select —</option>' : "") +
      values
        .map(
          (v) =>
            `<option value="${esc(v)}" ${v === value ? "selected" : ""}>${esc(labels[v] || v)}</option>`,
        )
        .join("")
    );
  }
  function field(name, label, value = "", type = "text", settings = {}) {
    const attrs = `id="f_${name}" name="${name}" ${settings.required ? "required" : ""} ${settings.disabled ? "disabled" : ""} ${settings.max ? `maxlength="${settings.max}"` : ""} ${settings.list ? `list="${esc(settings.list)}"` : ""} ${settings.placeholder ? `placeholder="${esc(settings.placeholder)}"` : ""}`;
    let input =
      type === "select"
        ? `<select class="form-select" ${attrs}>${value}</select>`
        : type === "textarea"
          ? `<textarea class="form-control" ${attrs} rows="3">${esc(value)}</textarea>`
          : `<input class="form-control" ${attrs} type="${type}" value="${esc(value)}" ${type === "date" ? `max="${settings.future ? "9999-12-31" : today()}"` : ""}>`;
    return `<div class="${settings.wide ? "field-wide" : ""}"><label class="form-label" for="f_${name}">${label}${settings.required ? " *" : ""}</label>${input}${settings.help ? `<p class="form-text mb-0">${settings.help}</p>` : ""}</div>`;
  }
  const section = (t) => `<div class="form-section">${t}</div>`;
  function form(title, intro, fields, saveText, onSave) {
    detail.hide();
    $("workTitle").textContent = title;
    $("workIntro").textContent = intro;
    $("workFields").innerHTML = fields;
    $("workError").classList.add("d-none");
    $("saveWorkBtn").textContent = saveText;
    $("saveWorkBtn").disabled = false;
    $("workForm").onsubmit = async (e) => {
      e.preventDefault();
      if (!$("workForm").reportValidity()) return;
      try {
        await onSave();
        work.hide();
        await lookups();
        await refresh();
        Futech.notify("Saved successfully.");
      } catch (err) {
        $("workError").textContent = err.message;
        $("workError").classList.remove("d-none");
        $("workError").scrollIntoView({ block: "nearest" });
      }
    };
    work.show();
  }
  async function lookups() {
    const r = await Promise.all([
      api("models.php"),
      api("locations.php"),
      api("lookups.php?type=features"),
    ]);
    models = r[0].models;
    locations = r[1].items;
    features = r[2].items;
  }
  function primary(label, fn, allowed = canEdit()) {
    $("primaryAction").textContent = label;
    $("primaryAction").classList.toggle("d-none", !allowed);
    $("primaryAction").onclick = () => fn().catch(error);
  }
  function actions(u) {
    return `<div class="table-actions"><button class="btn btn-sm btn-outline-secondary" data-act="view" data-id="${u.id}">View</button><button class="btn btn-sm btn-outline-primary" data-act="history" data-id="${u.id}">History</button>${canEdit() ? `<div class="dropdown"><button class="btn btn-sm btn-outline-secondary dropdown-toggle" type="button" data-bs-toggle="dropdown" data-bs-boundary="viewport" aria-label="More actions for ${esc(unitPrimary(u))}">•••</button><ul class="dropdown-menu dropdown-menu-end"><li><button class="dropdown-item" data-act="print-label" data-id="${u.id}">Print QR Label</button></li><li><button class="dropdown-item" data-act="edit" data-id="${u.id}">Edit Screen Details</button></li><li><button class="dropdown-item" data-act="move" data-id="${u.id}">Move Screen</button></li><li><button class="dropdown-item" data-act="repair" data-id="${u.id}">Log Repair</button></li><li><button class="dropdown-item" data-act="sale" data-id="${u.id}">${u.sale_id ? "Edit Sale Details" : "Record Sale"}</button></li></ul></div>` : `<button class="btn btn-sm btn-outline-secondary" data-act="print-label" data-id="${u.id}">Print</button>`}</div>`;
  }
  function warranty(u) {
    let end = u.warranty_end || u.warranty_expiry,
      start = u.warranty_start;
    if (!end) return "Not recorded";
    return (
      (start && start > today()
        ? "Not started"
        : end < today()
          ? "Expired"
          : "Active") +
      " · " +
      end
    );
  }
  function filters() {
    const qs = new URLSearchParams(location.search);
    return `<div class="card-flat filter-bar"><div><label for="search">Search / Scan</label><div class="scan-input-group"><input id="search" class="form-control" placeholder="${page === "sales" ? "Scan QR, asset tag, serial, customer or contact" : "Scan QR, asset tag, serial, model or specs"}" maxlength="250" autocomplete="off"><button type="button" class="btn btn-outline-secondary" id="scanFocusBtn" title="Clear and focus for QR scanner">Scan</button></div></div><div><label for="modelFilter">Screen Type</label><select id="modelFilter" class="form-select">${modelOptions(models, qs.get("model_id"), "All Screen Types")}</select></div><div><label for="statusFilter">${page === "sales" ? "Repairs" : "Status"}</label><select id="statusFilter" class="form-select">${page === "sales" ? '<option value="">All Sold Screens</option><option value="open">With Open Repairs</option>' : '<option value="">All Statuses</option>' + enums(["in_stock", "on_demo", "deployed", "under_repair", "sold", "retired"], qs.get("status"))}</select></div><div><label for="locationFilter">Current Location</label><select id="locationFilter" class="form-select">${options(locations, qs.get("location_id"), "name", "All Locations")}</select></div></div><div id="batchBar" class="batch-bar d-none"></div><div id="tableHost"></div><div class="record-count" id="recordCount"></div>`;
  }
  function renderBatchBar() {
    const bar = $("batchBar");
    if (!bar) return;
    const count = selectedUnitIds.size;
    bar.classList.toggle("d-none", count === 0);
    if (count === 0) {
      bar.innerHTML = "";
      return;
    }
    bar.innerHTML = `<span class="batch-bar-count"><strong>${count}</strong> ${count === 1 ? "screen" : "screens"} selected</span><div class="batch-bar-actions"><button type="button" class="btn btn-sm btn-primary" data-act="print-batch">Print Selected Labels</button><button type="button" class="btn btn-sm btn-outline-secondary" data-act="clear-selection">Clear</button></div>`;
  }
  function syncSelectAll(rows) {
    const selectAll = $("selectAllVisible");
    if (!selectAll) return;
    const checkedCount = rows.filter((u) =>
      selectedUnitIds.has(Number(u.id)),
    ).length;
    selectAll.checked = rows.length > 0 && checkedCount === rows.length;
    selectAll.indeterminate = checkedCount > 0 && checkedCount < rows.length;
  }
  function pagination(total) {
    const pages = Math.max(1, Math.ceil(total / 30));
    pageNumber = Math.min(pageNumber, pages);
    $("recordCount").innerHTML =
      `<span>${total} ${page === "sales" ? "sold screens" : "screens"} · Page ${pageNumber} of ${pages}</span><div><button class="btn btn-sm btn-outline-secondary" data-act="prev" ${pageNumber === 1 ? "disabled" : ""}>Previous</button><button class="btn btn-sm btn-outline-secondary" data-act="next" ${pageNumber === pages ? "disabled" : ""}>Next</button></div>`;
  }
  function renderScreens() {
    pagination(records.length);
    let rows = records.slice((pageNumber - 1) * 30, pageNumber * 30);
    const sold = page === "sales";
    const heads = sold
      ? [
          "Screen",
          "Customer / Contact",
          "Installation Location",
          "Current Location",
          "Warranty",
          "Current Issue",
          "Last Repaired",
          "Actions",
        ]
      : [
          "Asset Tag / Serial",
          "Screen Type / Size",
          "Status",
          "Current Location",
          "Condition",
          "Repairs",
          "Actions",
        ];
    $("tableHost").innerHTML =
      `<div class="table-flat"><div class="table-responsive" tabindex="0" role="region" aria-label="${sold ? "Sold screens" : "Screen units"}"><table class="table align-middle"><thead><tr><th class="col-select"><input type="checkbox" class="form-check-input" id="selectAllVisible" aria-label="Select all visible screens"></th>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((u) => `<tr><td class="col-select"><input type="checkbox" class="form-check-input unit-select-cb" data-id="${u.id}" aria-label="Select ${esc(unitPrimary(u))}" ${selectedUnitIds.has(Number(u.id)) ? "checked" : ""}></td>${sold ? `<td><strong>${esc(unitPrimary(u))}</strong><div class="cell-secondary">${u.serial_number ? `S/N: ${esc(u.serial_number)} · ` : ""}${esc(u.model_name)} · ${esc(u.screen_size || "Size not recorded")}</div></td><td><strong>${esc(u.customer_name)}</strong><div class="cell-secondary">${esc(u.contact_person)}<br>${esc(u.contact_number)}</div></td><td>${esc(u.installation_location || "Not recorded")}</td><td>${esc(u.location_name || "Not recorded")}</td><td>${esc(warranty(u))}</td><td class="cell-issue">${u.current_issue ? esc(u.current_issue) : "No open issues"}${u.repair_status ? `<div class="mt-1">${badge(u.repair_status)}</div>` : ""}${Number(u.open_repairs) > 1 ? `<div class="cell-secondary">${u.open_repairs} open repairs</div>` : ""}</td><td>${day(u.last_repaired)}</td>` : `<td><strong>${esc(unitPrimary(u))}</strong><div class="cell-secondary">${u.serial_number ? `S/N: ${esc(u.serial_number)}` : "No serial recorded"}</div></td><td>${esc(u.model_name)}<div class="cell-secondary">${esc(u.screen_size || "Size not recorded")} · ${u.screen_displays === "dual" ? "Dual" : "Single"}</div></td><td>${badge(u.status)}</td><td>${esc(u.location_name || "Not recorded")}</td><td>${esc(labels[u.condition_status] || u.condition_status)}</td><td>${Number(u.open_repairs) > 0 ? `<span class="pill pill-repair">${u.open_repairs} open</span>` : "No open repairs"}</td>`}<td>${actions(u)}</td></tr>`).join("") || `<tr><td colspan="${heads.length + 1}" class="empty-state">No screens match these filters.</td></tr>`}</tbody></table></div></div>`;
    syncSelectAll(rows);
    const selectAll = $("selectAllVisible");
    if (selectAll) {
      selectAll.onchange = () => {
        rows.forEach((u) => {
          const uid = Number(u.id);
          if (selectAll.checked) selectedUnitIds.add(uid);
          else selectedUnitIds.delete(uid);
        });
        document
          .querySelectorAll("#tableHost .unit-select-cb")
          .forEach((cb) => (cb.checked = selectAll.checked));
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
    document
      .querySelectorAll('#tableHost [data-bs-toggle="dropdown"]')
      .forEach(
        (button) =>
          new bootstrap.Dropdown(button, {
            popperConfig: (config) => ({ ...config, strategy: "fixed" }),
          }),
      );
  }
  async function loadScreens() {
    let n = ++loadNumber;
    const q = new URLSearchParams({
      search: $("search").value,
      model_id: $("modelFilter").value,
      location_id: $("locationFilter").value,
    });
    if (page === "sales") {
      q.set("sold", "1");
      if ($("statusFilter").value === "open") q.set("open_repairs", "1");
    } else if ($("statusFilter").value)
      q.set("status", $("statusFilter").value);
    const qs = new URLSearchParams(location.search);
    if (qs.get("open_repairs") === "1") q.set("open_repairs", "1");
    const d = await api("units.php?" + q);
    if (n !== loadNumber) return;
    records = d.units;
    records.forEach((u) => unitCache.set(Number(u.id), u));
    renderScreens();
  }
  async function screens() {
    primary(
      page === "sales" ? "Record Sale" : "Add Unit",
      page === "sales" ? () => saleForm() : () => unitForm(),
    );
    $("pageBody").innerHTML = filters();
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
        const d = await api(
          "units.php?search=" + encodeURIComponent(parsed.code),
        );
        const needle = parsed.code.toLowerCase();
        const exact = (d.units || []).find(
          (u) =>
            (u.asset_tag && u.asset_tag.trim().toLowerCase() === needle) ||
            (u.serial_number &&
              u.serial_number.trim().toLowerCase() === needle),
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
    $("scanFocusBtn").onclick = () => {
      if (
        window.UnitCodes &&
        typeof window.UnitCodes.openScannerModal === "function"
      ) {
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
    let u = id ? (await api("units.php?id=" + id)).unit : {};
    let statuses =
      u.status === "sold"
        ? ["sold"]
        : Number(u.open_repairs) > 0
          ? ["under_repair"]
          : id
            ? ["in_stock", "on_demo", "deployed", "under_repair", "retired"]
            : ["in_stock", "on_demo", "deployed", "retired"];
    const assetTagField = !id
      ? `<div><label class="form-label" for="f_asset_tag">Asset Tag</label><input class="form-control bg-light" id="f_asset_tag" name="asset_tag" type="text" value="" readonly placeholder="Select a Screen Type"><p class="form-text mb-0">Auto-generated from Screen Type (permanent)</p></div>`
      : `<div><label class="form-label" for="f_asset_tag">Asset Tag</label><input class="form-control bg-light" id="f_asset_tag" name="asset_tag" type="text" value="${esc(u.asset_tag || "")}" readonly><p class="form-text mb-0">Permanent automated tag linked to QR label</p></div>`;
    let html =
      section("SCREEN IDENTIFICATION") +
      field(
        "item_model_id",
        "Screen Type",
        modelOptions(models, u.item_model_id),
        "select",
        { required: true },
      ) +
      assetTagField +
      field("serial_number", "Serial Number", u.serial_number, "text", {
        max: 100,
        placeholder: "Manufacturer serial number (optional)",
      }) +
      field("color", "Color", u.color, "text", { max: 50 }) +
      `<div id="selectedModelSpecs" class="field-wide model-spec-preview d-none" aria-live="polite"></div>` +
      section("CURRENT DETAILS") +
      field(
        "current_location_id",
        "Current Location",
        options(locations, u.current_location_id),
        "select",
        {
          required: !id,
          disabled: !!id,
          help: id
            ? "Use Move Screen to change its location and keep its history."
            : "",
        },
      ) +
      field(
        "status",
        "Screen Status",
        enums(statuses, u.status || "in_stock"),
        "select",
      ) +
      field(
        "condition_status",
        "Condition",
        enums(["new", "used", "defective"], u.condition_status || "new"),
        "select",
      ) +
      field("warranty_expiry", "Warranty Expiry", u.warranty_expiry, "date", {
        future: true,
        disabled: u.status === "sold",
        help: u.status === "sold" ? "Managed under Sale Details." : "",
      }) +
      section("FEATURES") +
      `<div class="field-wide feature-grid">${features.map((f) => `<label><input type="checkbox" name="feature_ids" value="${f.id}" ${(u.feature_ids || []).includes(Number(f.id)) ? "checked" : ""}>${esc(f.name)}</label>`).join("") || '<span class="text-muted">Add feature options in Settings.</span>'}</div>` +
      field(
        "purchase_date",
        "Received / Purchase Date",
        u.purchase_date,
        "date",
      ) +
      section("HARDWARE SPECIFICATIONS (OPTIONAL)") +
      field("processor", "Processor / CPU", u.processor, "text", {
        max: 150,
        list: "dl_processor",
        placeholder: "e.g., Intel Core i5 or Rockchip RK3588",
      }) +
      field("ram", "RAM", u.ram, "text", {
        max: 50,
        list: "dl_ram",
        placeholder: "e.g., 8GB",
      }) +
      field("storage_capacity", "Storage Capacity", u.storage_capacity, "text", {
        max: 50,
        list: "dl_storage",
        placeholder: "e.g., 128GB",
      }) +
      field("os_version", "OS Version", u.os_version, "text", {
        max: 100,
        list: "dl_os_version",
        placeholder: "e.g., Windows 11 Pro or Android 13",
      }) +
      field("architecture", "Architecture", u.architecture, "text", {
        max: 50,
        list: "dl_architecture",
        placeholder: "e.g., x64 (64-bit) or ARM64 (64-bit)",
      }) +
      `<datalist id="dl_processor">${["Intel Core i3", "Intel Core i5", "Intel Core i7", "Intel Celeron", "Intel N100", "Rockchip RK3568", "Rockchip RK3588", "Amlogic A311D", "ARM Cortex-A55"].map((v) => `<option value="${esc(v)}"></option>`).join("")}</datalist>` +
      `<datalist id="dl_ram">${["2GB", "4GB", "6GB", "8GB", "16GB", "32GB"].map((v) => `<option value="${esc(v)}"></option>`).join("")}</datalist>` +
      `<datalist id="dl_storage">${["16GB", "32GB", "64GB", "128GB", "256GB", "512GB", "1TB"].map((v) => `<option value="${esc(v)}"></option>`).join("")}</datalist>` +
      `<datalist id="dl_architecture">${["x64 (64-bit)", "x86 (32-bit)", "ARM64 (64-bit)", "ARM32 (32-bit)"].map((v) => `<option value="${esc(v)}"></option>`).join("")}</datalist>` +
      `<datalist id="dl_os_version"></datalist>`;
    form(
      id ? "Edit Screen Details" : "Add Unit",
      "One physical screen, one automated asset tag. Fields marked * are required.",
      html,
      "Save Unit",
      async () => {
        let body = {
          item_model_id: val("item_model_id"),
          serial_number: val("serial_number").trim() || null,
          color: val("color").trim(),
          status: val("status"),
          current_location_id: val("current_location_id") || null,
          condition_status: val("condition_status"),
          warranty_expiry: val("warranty_expiry") || null,
          purchase_date: val("purchase_date") || null,
          processor: val("processor").trim() || null,
          ram: val("ram").trim() || null,
          storage_capacity: val("storage_capacity").trim() || null,
          os_version: val("os_version").trim() || null,
          architecture: val("architecture").trim() || null,
          feature_ids: Array.from(
            document.querySelectorAll(
              '#workFields input[name="feature_ids"]:checked',
            ),
            (n) => Number(n.value),
          ),
        };
        if (id) body.id = id;
        await api("units.php", id ? "PUT" : "POST", body);
      },
    );
    const modelSel = document.querySelector('#workFields [name="item_model_id"]');
    const osVersionInput = document.querySelector(
      '#workFields [name="os_version"]',
    );
    const osVersionList = $("dl_os_version");
    const syncOsVersionHints = () => {
      if (!osVersionList || !osVersionInput) return;
      const selectedModel = models.find(
        (m) => String(m.id) === String(modelSel?.value || ""),
      );
      const osName = String(selectedModel?.os_name || "");
      const windowsOpts = [
        "Windows 10 Home",
        "Windows 10 Pro",
        "Windows 10 IoT Enterprise",
        "Windows 11 Home",
        "Windows 11 Pro",
        "Windows 11 IoT Enterprise",
      ];
      const androidOpts = [
        "Android 9",
        "Android 10",
        "Android 11",
        "Android 12",
        "Android 13",
        "Android 14",
      ];
      let opts = [...windowsOpts, ...androidOpts];
      let hint = "e.g., Windows 11 Pro or Android 13";
      if (/windows/i.test(osName)) {
        opts = windowsOpts;
        hint = "e.g., Windows 11 Pro";
      } else if (/android/i.test(osName)) {
        opts = androidOpts;
        hint = "e.g., Android 13";
      }
      osVersionList.innerHTML = opts
        .map((v) => `<option value="${esc(v)}"></option>`)
        .join("");
      osVersionInput.placeholder = hint;
    };
    const modelSpecBox = $("selectedModelSpecs");
    const syncModelSpecs = () => {
      if (!modelSpecBox) return;
      const m = models.find(
        (item) => String(item.id) === String(modelSel?.value || ""),
      );
      if (!m) {
        modelSpecBox.classList.add("d-none");
        modelSpecBox.innerHTML = "";
        return;
      }
      const items = [
        ["Size", m.screen_size || "Not set"],
        ["Category", m.category_name || "Not set"],
        ["Displays", m.screen_displays === "dual" ? "Dual" : "Single"],
        ["OS", m.os_name || "Not set"],
        ["Touch", specLabels[m.touch_capability] || m.touch_capability || "Not set"],
        ["Orientation", orientationLabel(m.orientation) || "Not set"],
        ["Environment", specLabels[m.indoor_outdoor] || m.indoor_outdoor || "Not set"],
        ["Tag Prefix", m.resolved_prefix || "Auto"],
      ];
      modelSpecBox.innerHTML =
        `<div class="model-spec-header"><strong>${esc(m.model_name)} Specifications</strong><span class="pill pill-neutral">${esc(m.screen_size || "Size not set")}</span></div>` +
        `<div class="model-spec-chips">${items.map(([k, v]) => `<span class="model-spec-chip">${esc(k)}: <strong>${esc(v)}</strong></span>`).join("")}</div>` +
        (m.notes ? `<div class="model-spec-notes">Notes: ${esc(m.notes)}</div>` : "");
      modelSpecBox.classList.remove("d-none");
    };
    syncOsVersionHints();
    syncModelSpecs();
    if (!id) {
      let tagReq = 0;
      const assetTagInput = document.querySelector(
        '#workFields [name="asset_tag"]',
      );
      const fetchNextAssetTag = async () => {
        const modelId = modelSel?.value;
        if (!modelId) {
          ++tagReq;
          if (assetTagInput) assetTagInput.value = "";
          return;
        }
        const reqId = ++tagReq;
        if (assetTagInput) assetTagInput.placeholder = "Generating…";
        try {
          const d = await api(
            "units.php?action=next_asset_tag&model_id=" +
              encodeURIComponent(modelId),
          );
          if (reqId !== tagReq) return;
          if (assetTagInput && d.asset_tag) {
            assetTagInput.value = d.asset_tag;
          }
        } catch (err) {
          if (reqId === tagReq) error(err);
        } finally {
          if (assetTagInput && reqId === tagReq) {
            assetTagInput.placeholder = "Select a Screen Type";
          }
        }
      };
      if (modelSel) {
        modelSel.onchange = () => {
          syncOsVersionHints();
          syncModelSpecs();
          fetchNextAssetTag();
        };
      }
    } else if (modelSel) {
      modelSel.onchange = () => {
        syncOsVersionHints();
        syncModelSpecs();
      };
    }
  }
  async function saleForm(id) {
    let units = (await api("units.php")).units,
      u = id ? units.find((u) => Number(u.id) === Number(id)) : null;
    if (u?.status === "retired")
      throw new Error("Review this retired screen before selling it.");
    let editing = !!u?.sale_id;
    let candidates = editing
      ? [u]
      : units.filter(
          (u) =>
            !u.sale_id &&
            u.status !== "retired" &&
            Number(u.open_repairs) === 0,
        );
    let html =
      section("SCREEN & CUSTOMER") +
      field(
        "item_unit_id",
        "Screen (Asset Tag)",
        unitOptions(candidates, id),
        "select",
        { required: true, disabled: editing },
      ) +
      field("sale_date", "Sale Date", u?.sale_date || today(), "date", {
        required: true,
      }) +
      field("customer_name", "Customer / Company", u?.customer_name, "text", {
        required: true,
        max: 150,
      }) +
      field(
        "installation_location_id",
        "Customer Installation Location",
        options(
          locations,
          u?.installation_location_id ||
            (u?.status !== "in_stock" ? u?.current_location_id : null),
        ),
        "select",
        { required: true },
      ) +
      field("contact_person", "Contact Person", u?.contact_person, "text", {
        required: true,
        max: 150,
      }) +
      field("contact_number", "Contact Number", u?.contact_number, "tel", {
        required: true,
        max: 50,
      }) +
      section("WARRANTY") +
      field("warranty_start", "Warranty Start", u?.warranty_start, "date", {
        future: true,
      }) +
      field("warranty_end", "Warranty Expiry", u?.warranty_end, "date", {
        future: true,
      }) +
      field(
        "warranty_notes",
        "Warranty Coverage / Terms",
        u?.warranty_notes,
        "textarea",
        { wide: true, max: 5000 },
      ) +
      field("notes", "Sale Notes", u?.sale_notes, "textarea", {
        wide: true,
        max: 5000,
      }) +
      '<div class="field-wide form-note">The screen remains at its recorded physical location. Use Move Screen when delivering it or bringing it in for repair. A sold screen is never available stock.</div>';
    form(
      editing ? "Edit Sale Details" : "Record Sale",
      "Keep the customer, contacts and warranty attached to the original screen.",
      html,
      "Save Sale",
      async () => {
        let body = {};
        [
          "item_unit_id",
          "sale_date",
          "customer_name",
          "installation_location_id",
          "contact_person",
          "contact_number",
          "warranty_start",
          "warranty_end",
          "warranty_notes",
          "notes",
        ].forEach((k) => (body[k] = val(k) || null));
        await api("sales.php", editing ? "PUT" : "POST", body);
      },
    );
  }
  async function moveForm(id) {
    const u = (await api("units.php?id=" + id)).unit;
    if (u.status === "retired")
      throw new Error("Change the screen from Retired before moving it.");
    const sold = u.status === "sold";
    const opts = sold
      ? [
          ["pullout", "Pull Out"],
          ["transfer", "Transfer"],
          ["return_customer", "Return to Customer"],
        ]
      : [
          ["demo_out", "Send for Demo"],
          ["deploy", "Deploy"],
          ["transfer", "Transfer"],
          ["pullout", "Pull Out"],
        ];
    const key =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID().replaceAll("-", "")
        : (
            Date.now().toString(16) +
            Math.random().toString(16).slice(2) +
            Math.random().toString(16).slice(2)
          ).slice(0, 32);
    let html =
      `<div class="field-wide form-note"><strong>${esc(unitPrimary(u))}</strong>${u.serial_number && u.asset_tag ? ` · S/N: ${esc(u.serial_number)}` : ""} · Current location: ${esc(u.location_name || "Not recorded")}<br>${sold ? "Customer-owned screen. Its status will remain Sold." : "The destination and movement will be saved together."}</div>` +
      field(
        "movement_type",
        "Activity",
        opts.map(([v, l]) => `<option value="${v}">${l}</option>`).join(""),
        "select",
        { required: true },
      ) +
      field("moved_at", "Movement Date & Time", now(), "datetime-local", {
        required: true,
      }) +
      field(
        "to_location_id",
        "Destination",
        options(
          locations.filter(
            (l) => Number(l.id) !== Number(u.current_location_id),
          ),
          null,
        ),
        "select",
        { required: true },
      ) +
      field("handled_by", "Handled By", user.name, "text", {
        required: true,
        max: 150,
      }) +
      field(
        "condition_status",
        "Condition at Movement",
        enums(["new", "used", "defective"], u.condition_status),
        "select",
      ) +
      (!sold
        ? field(
            "status_after",
            "Status After Movement",
            enums(
              ["in_stock", "on_demo", "deployed", "under_repair"],
              u.status === "under_repair" ? "under_repair" : "in_stock",
            ),
            "select",
            {
              help:
                Number(u.open_repairs) > 0
                  ? "The screen stays Under Repair while repairs remain open."
                  : "",
            },
          )
        : "") +
      field("notes", "Reason / Notes", "", "textarea", {
        wide: true,
        max: 5000,
        help: "Include the demo, pullout or repair details.",
      });
    form(
      "Move Screen",
      "Record the actual movement. Existing history stays unchanged.",
      html,
      "Save Movement",
      async () => {
        let body = {
          item_unit_id: id,
          expected_location_id: u.current_location_id,
          request_key: key,
        };
        [
          "movement_type",
          "moved_at",
          "to_location_id",
          "handled_by",
          "condition_status",
          "status_after",
          "notes",
        ].forEach((k) => (body[k] = val(k)));
        await api("movements.php", "POST", body);
      },
    );
    const sync = () => {
      if (!sold) {
        const type = val("movement_type");
        let sel = document.querySelector('[name="status_after"]');
        sel.disabled =
          ["demo_out", "deploy"].includes(type) || Number(u.open_repairs) > 0;
        if (Number(u.open_repairs) > 0) sel.value = "under_repair";
        else if (type === "demo_out") sel.value = "on_demo";
        else if (type === "deploy") sel.value = "deployed";
      }
      if (val("movement_type") === "return_customer")
        set("to_location_id", u.installation_location_id);
    };
    document.querySelector('[name="movement_type"]').onchange = sync;
    sync();
  }
  async function repairForm(unitId, repairId) {
    let r = repairId ? (await api("maintenance.php?id=" + repairId)).log : {};
    let units = (await api("units.php")).units.filter(
      (u) => u.status !== "retired" || Number(u.id) === Number(r.item_unit_id),
    );
    let selected = units.find(
      (u) => Number(u.id) === Number(r.item_unit_id || unitId),
    );
    let html =
      section("SCREEN & REPAIR LOCATION") +
      field(
        "item_unit_id",
        "Screen (Asset Tag)",
        unitOptions(units, r.item_unit_id || unitId),
        "select",
        { required: true, disabled: !!repairId },
      ) +
      field(
        "date_reported",
        "Reported Date",
        r.reported_at?.slice(0, 10) || today(),
        "date",
        { required: true },
      ) +
      field(
        "repair_mode",
        "Repair Location Type",
        enums(["warehouse", "on_site"], r.repair_mode || "warehouse"),
        "select",
        { required: true },
      ) +
      field(
        "repair_location_id",
        "Repair Location",
        options(locations, r.repair_location_id),
        "select",
        { required: true },
      ) +
      '<div class="field-wide form-note" id="repairLocationNote"></div>' +
      section("CONTACT & ISSUE") +
      field(
        "client_name",
        "Customer / Company",
        r.client_name || selected?.customer_name,
        "text",
        { max: 150 },
      ) +
      field(
        "contact_person",
        "Contact Person",
        r.contact_person || selected?.contact_person,
        "text",
        { max: 150 },
      ) +
      field(
        "contact_number",
        "Contact Number",
        r.contact_number || selected?.contact_number,
        "tel",
        { max: 50 },
      ) +
      field(
        "warranty_status",
        "Warranty at Report",
        enums(["active", "expired", "unknown"], r.warranty_status || "unknown"),
        "select",
      ) +
      field(
        "defective_part",
        "Defective Part / Component",
        r.defective_part,
        "text",
        { max: 150, wide: true },
      ) +
      field("issue_description", "Issue", r.issue_description, "textarea", {
        required: true,
        wide: true,
        max: 5000,
      }) +
      section("WORK & COMPLETION") +
      field(
        "repair_status",
        "Repair Status",
        enums(
          ["pending", "in_progress", "resolved"],
          r.repair_status || "pending",
        ),
        "select",
      ) +
      field("technician", "Technician", r.technician, "text", { max: 150 }) +
      `<div id="returnField" class="field-wide">${field("return_status", "Screen Status After Repair", enums(["in_stock", "on_demo", "deployed"], r.return_status, true), "select")}</div>` +
      field(
        "resolution_notes",
        "Work Done / Resolution",
        r.resolution_notes,
        "textarea",
        { wide: true, max: 5000 },
      ) +
      field("remarks", "Additional Notes", r.remarks, "textarea", {
        wide: true,
        max: 5000,
      });
    form(
      repairId ? "Edit Repair" : "Log Repair",
      "Repair status is separate from customer ownership and physical location.",
      html,
      "Save Repair",
      async () => {
        let body = {};
        [
          "item_unit_id",
          "date_reported",
          "repair_mode",
          "repair_location_id",
          "client_name",
          "contact_person",
          "contact_number",
          "warranty_status",
          "defective_part",
          "issue_description",
          "repair_status",
          "technician",
          "return_status",
          "resolution_notes",
          "remarks",
        ].forEach((k) => (body[k] = val(k) || null));
        let u = units.find((u) => Number(u.id) === Number(body.item_unit_id));
        body.color = u?.color || null;
        if (repairId) body.id = repairId;
        await api("maintenance.php", repairId ? "PUT" : "POST", body);
      },
    );
    const syncReturn = () => {
      let u = units.find((u) => Number(u.id) === Number(val("item_unit_id"))),
        choose =
          val("repair_status") === "resolved" &&
          r.repair_status !== "resolved" &&
          u?.status !== "sold";
      $("returnField").classList.toggle("d-none", !choose);
      document.querySelector('[name="return_status"]').required = choose;
      document.querySelector('[name="resolution_notes"]').required =
        val("repair_status") === "resolved";
    };
    const syncLocations = () => {
      let mode = val("repair_mode"),
        u = units.find((u) => Number(u.id) === Number(val("item_unit_id"))),
        old = val("repair_location_id"),
        allowed = locations.filter((l) =>
          mode === "warehouse"
            ? l.type === "warehouse"
            : l.type !== "warehouse",
        );
      document.querySelector('[name="repair_location_id"]').innerHTML = options(
        allowed,
        allowed.some((l) => String(l.id) === old)
          ? old
          : u?.current_location_id,
      );
      $("repairLocationNote").textContent =
        `Current location: ${u?.location_name || "Not recorded"}. Before starting or resolving the repair, record any movement to the repair location. ${u?.status === "sold" ? "This screen remains Sold throughout the repair." : ""}`;
    };
    document.querySelector('[name="repair_mode"]').onchange = syncLocations;
    document.querySelector('[name="repair_status"]').onchange = syncReturn;
    document.querySelector('[name="item_unit_id"]').onchange = () => {
      let u = units.find((u) => Number(u.id) === Number(val("item_unit_id")));
      set("client_name", u?.customer_name);
      set("contact_person", u?.contact_person);
      set("contact_number", u?.contact_number);
      set(
        "warranty_status",
        u && (u.warranty_end || u.warranty_expiry)
          ? warranty(u).startsWith("Active")
            ? "active"
            : warranty(u).startsWith("Expired")
              ? "expired"
              : "unknown"
          : "unknown",
      );
      syncLocations();
      syncReturn();
    };
    syncLocations();
    syncReturn();
  }
  async function repairs() {
    primary("Log Repair", () => repairForm());
    const q = new URLSearchParams(location.search);
    $("pageBody").innerHTML =
      `<div class="card-flat filter-bar" style="grid-template-columns:2fr 1fr 1fr"><div><label for="repairSearch">Search Repairs</label><input id="repairSearch" class="form-control" placeholder="Asset tag, serial number, customer or issue" maxlength="150"></div><div><label for="repairFilter">Repair Status</label><select id="repairFilter" class="form-select"><option value="">All Repairs</option>${enums(["pending", "in_progress", "resolved"], "")}</select></div><div><label>Screen Filter</label><p class="mb-0 small text-muted">${q.get("unit_id") ? 'One screen · <a href="repairs.html">Clear filter</a>' : "All screens, including sold"}</p></div></div><div id="repairTable"></div><div class="record-count" id="repairCount"></div>`;
    let timer;
    $("repairSearch").oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(() => loadRepairs().catch(error), 280);
    };
    $("repairFilter").onchange = () => loadRepairs().catch(error);
    await loadRepairs();
  }
  async function loadRepairs() {
    const n = ++loadNumber,
      q = new URLSearchParams({
        search: $("repairSearch").value,
        status: $("repairFilter").value,
      });
    let uid = new URLSearchParams(location.search).get("unit_id");
    if (uid) q.set("unit_id", uid);
    let d = await api("maintenance.php?" + q);
    if (n !== loadNumber) return;
    records = d.logs;
    $("repairTable").innerHTML =
      `<div class="table-flat"><div class="table-responsive" tabindex="0" role="region" aria-label="Repair records"><table class="table"><thead><tr>${["Screen / Customer", "Issue", "Repair Location", "Reported", "Status", "Technician", "Actions"].map((t) => `<th>${t}</th>`).join("")}</tr></thead><tbody>${records.map((r) => `<tr><td><strong>${esc(r.asset_tag || r.serial_number || "#" + r.item_unit_id)}</strong><div class="cell-secondary">${r.asset_tag && r.serial_number ? `S/N: ${esc(r.serial_number)} · ` : ""}${esc(r.sale_customer || r.client_name || "Company screen")}${r.screen_status === "sold" ? " · Sold" : ""}</div></td><td class="cell-issue">${esc(r.issue_description)}</td><td>${esc(r.repair_mode ? labels[r.repair_mode] : "Not recorded")}<div class="cell-secondary">${esc(r.repair_location_name || "")}</div></td><td>${day(r.reported_at)}</td><td>${badge(r.repair_status)}</td><td>${esc(r.technician || "Unassigned")}</td><td><div class="table-actions"><button class="btn btn-sm btn-outline-secondary" data-act="view-repair" data-id="${r.id}">View</button>${canEdit() ? `<button class="btn btn-sm btn-outline-primary" data-act="edit-repair" data-id="${r.id}">Edit</button>` : ""}<button class="btn btn-sm btn-outline-secondary" data-act="history" data-id="${r.item_unit_id}">History</button></div></td></tr>`).join("") || '<tr><td colspan="7" class="empty-state">No repairs match these filters.</td></tr>'}</tbody></table></div></div>`;
    $("repairCount").textContent = `${records.length} repair records`;
  }
  const detailItem = (label, value, wide = false) =>
    `<div class="${wide ? "detail-wide" : ""}"><div class="detail-label">${label}</div><div class="detail-value">${esc(value || "Not recorded")}</div></div>`;
  function unitContextBanner(u) {
    if (u.status === "sold" || u.sale_id) {
      const openCount = Number(u.open_repairs) || 0;
      return `<div class="unit-context-banner unit-context-sold"><div class="unit-context-main"><div class="unit-context-eyebrow">SOLD SCREEN · AFTER-SALES</div><div class="unit-context-title">${esc(u.customer_name || "Customer not recorded")}</div><div class="unit-context-stats"><span><strong>Installation Location:</strong> ${esc(u.installation_location || "Not recorded")}</span><span><strong>Warranty:</strong> ${esc(warranty(u))}</span><span><strong>Open Repairs:</strong> ${openCount > 0 ? `<span class="pill pill-repair">${openCount} open</span>` : "0 open"}</span></div></div><div class="unit-context-actions"><button type="button" class="btn btn-sm btn-outline-primary" data-tab-jump="sale">Sale Details</button><button type="button" class="btn btn-sm btn-outline-secondary" data-tab-jump="repairs">Repairs</button></div></div>`;
    }
    if (u.status === "deployed") {
      return `<div class="unit-context-banner unit-context-deployed"><div class="unit-context-main"><div class="unit-context-eyebrow">DEPLOYED SCREEN · LIVE LOCATION</div><div class="unit-context-title">${esc(u.location_name || "Not recorded")}</div><div class="unit-context-stats"><span><strong>Building / Current Location:</strong> ${esc(u.location_name || "Not recorded")}</span><span><strong>Condition:</strong> ${esc(labels[u.condition_status] || u.condition_status || "Not recorded")}</span></div></div></div>`;
    }
    if (["in_stock", "on_demo", "under_repair"].includes(u.status)) {
      const availability =
        u.status === "in_stock"
          ? "Available in Stock"
          : u.status === "on_demo"
            ? "On Demo — temporary client use"
            : "Under Repair";
      return `<div class="unit-context-banner unit-context-warehouse"><div class="unit-context-main"><div class="unit-context-eyebrow">SAFEHOUSE / WAREHOUSE</div><div class="unit-context-title">${esc(availability)}</div><div class="unit-context-stats"><span><strong>Condition:</strong> ${esc(labels[u.condition_status] || u.condition_status || "Not recorded")}</span><span><strong>Availability:</strong> ${esc(availability)}</span><span><strong>Location:</strong> ${esc(u.location_name || "Not recorded")}</span></div></div></div>`;
    }
    return `<div class="unit-context-banner unit-context-retired"><div class="unit-context-main"><div class="unit-context-eyebrow">RETIRED SCREEN</div><div class="unit-context-title">${esc(labels[u.status] || u.status || "Retired")}</div><div class="unit-context-stats"><span><strong>Condition:</strong> ${esc(labels[u.condition_status] || u.condition_status || "Not recorded")}</span><span><strong>Last Location:</strong> ${esc(u.location_name || "Not recorded")}</span></div></div></div>`;
  }
  async function view(id, tab = "overview") {
    const u = (await api("units.php?id=" + id)).unit;
    currentDetail = u;
    unitCache.set(Number(u.id), u);
    historyPage = 1;
    historyFilter = "all";
    $("detailTitle").textContent = unitPrimary(u);
    $("detailBody").innerHTML =
      `<div class="detail-summary"><div><strong>${esc(u.model_name)}${u.screen_size ? " · " + esc(u.screen_size) : ""}</strong><div class="cell-secondary">${u.serial_number ? `S/N: ${esc(u.serial_number)} · ` : ""}Current location: ${esc(u.location_name || "Not recorded")}</div></div><div>${badge(u.status)} ${Number(u.open_repairs) > 0 ? `<span class="pill pill-repair">${u.open_repairs} open repairs</span>` : ""}</div></div><nav class="detail-tabs" aria-label="Screen details">${[
        ["overview", "Overview"],
        ["specs", "Hardware Specs"],
        ["history", "History"],
        ["repairs", "Repairs"],
        ["sale", "Sale Details"],
      ]
        .map(([v, l]) => `<button type="button" data-tab="${v}">${l}</button>`)
        .join("")}</nav><div id="detailContent"></div>`;
    $("detailBody")
      .querySelectorAll("[data-tab]")
      .forEach(
        (b) => (b.onclick = () => detailTab(b.dataset.tab).catch(error)),
      );
    await detailTab(tab);
    detail.show();
  }
  async function detailTab(tab, refreshUnit = false) {
    if (!currentDetail) return;
    if (refreshUnit && currentDetail.id) {
      currentDetail = (await api("units.php?id=" + currentDetail.id)).unit;
      unitCache.set(Number(currentDetail.id), currentDetail);
    }
    let u = currentDetail;
    $("detailBody")
      .querySelectorAll("[data-tab]")
      .forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    let host = $("detailContent");
    if (tab === "overview") {
      unitCache.set(Number(u.id), u);
      host.innerHTML =
        unitContextBanner(u) +
        '<div class="detail-grid">' +
        detailItem("Asset Tag", u.asset_tag) +
        detailItem("Serial Number", u.serial_number) +
        detailItem("Screen Type", u.model_name) +
        detailItem(
          "Size / Displays",
          (u.screen_size || "Size not recorded") +
            " · " +
            (u.screen_displays === "dual" ? "Dual" : "Single"),
        ) +
        detailItem("Color", u.color) +
        detailItem("Condition", labels[u.condition_status]) +
        detailItem("Operating System", u.os_name) +
        detailItem("Orientation", u.orientation) +
        detailItem("Last Repaired", u.last_repaired) +
        detailItem(
          "Features",
          (u.features || []).map((f) => f.name).join(", "),
          true,
        ) +
        "</div>" +
        (window.UnitCodes ? window.UnitCodes.renderOverviewCard(u) : "") +
        (canEdit()
          ? `<div class="d-flex flex-wrap gap-2 mt-4"><button class="btn btn-outline-primary" data-act="move" data-id="${u.id}">Move Screen</button><button class="btn btn-outline-primary" data-act="repair" data-id="${u.id}">Log Repair</button><button class="btn btn-outline-secondary" data-act="edit" data-id="${u.id}">Edit Details</button><button class="btn btn-outline-secondary" data-act="sale" data-id="${u.id}">${u.sale_id ? "Edit Sale Details" : "Record Sale"}</button></div>`
          : "");
    } else if (tab === "specs") {
      host.innerHTML =
        '<div class="detail-grid">' +
        detailItem("Operating System", u.os_name) +
        detailItem("OS Version", u.os_version) +
        detailItem("Processor / CPU", u.processor) +
        detailItem("Architecture", u.architecture) +
        detailItem("RAM", u.ram) +
        detailItem("Storage Capacity", u.storage_capacity) +
        "</div>" +
        (canEdit()
          ? `<div class="d-flex flex-wrap gap-2 mt-4"><button class="btn btn-outline-secondary" data-act="edit" data-id="${u.id}">Edit Hardware Specs</button></div>`
          : "");
    } else if (tab === "sale") {
      host.innerHTML = u.sale_id
        ? '<div class="detail-grid">' +
          detailItem("Customer", u.customer_name) +
          detailItem("Contact Person", u.contact_person) +
          detailItem("Contact Number", u.contact_number) +
          detailItem("Sale Date", u.sale_date) +
          detailItem("Installation Location", u.installation_location) +
          detailItem("Warranty Status", warranty(u)) +
          detailItem("Warranty Start", u.warranty_start) +
          detailItem("Warranty Expiry", u.warranty_end) +
          detailItem("Last Repaired", u.last_repaired) +
          detailItem("Warranty Coverage", u.warranty_notes, true) +
          detailItem("Notes", u.sale_notes, true) +
          "</div>" +
          (canEdit()
            ? `<button class="btn btn-outline-primary mt-4" data-act="sale" data-id="${u.id}">Edit Sale Details</button>`
            : "")
        : '<div class="empty-state">This screen has no sale record.</div>' +
          (canEdit()
            ? `<button class="btn btn-primary" data-act="sale" data-id="${u.id}">Record Sale</button>`
            : "");
    } else if (tab === "history") {
      host.innerHTML = `<div class="d-flex justify-content-between gap-3 align-items-center"><p class="small text-muted mb-0">Recorded movements, repairs and sales.</p><select id="historyFilter" class="form-select" style="max-width:170px" aria-label="History type"><option value="all">All History</option><option value="movements">Movements</option><option value="repairs">Repairs</option><option value="sales">Sales</option></select></div><div id="timelineHost"></div>`;
      $("historyFilter").value = historyFilter;
      $("historyFilter").onchange = () => {
        historyFilter = $("historyFilter").value;
        historyPage = 1;
        history().catch(error);
      };
      await history();
    } else if (tab === "repairs") {
      let d = await api("maintenance.php?unit_id=" + u.id);
      host.innerHTML =
        d.logs
          .map(
            (r) =>
              `<div class="panel mb-3"><div class="panel-body"><div class="d-flex justify-content-between gap-2"><strong>${esc(r.issue_description)}</strong>${badge(r.repair_status)}</div><p class="cell-secondary">Reported ${day(r.reported_at)} · ${esc(r.technician || "Technician unassigned")} · ${esc(labels[r.repair_mode] || "Repair location not recorded")}</p><p class="small mb-2">${esc(r.resolution_notes || "No resolution recorded yet.")}</p><button class="btn btn-sm btn-outline-secondary" data-act="view-repair" data-id="${r.id}">View Repair</button></div></div>`,
          )
          .join("") ||
        '<div class="empty-state">No repairs recorded for this screen.</div>';
    }
  }
  async function history() {
    const id = currentDetail.id;
    let d = await api(
      `history.php?unit_id=${id}&type=${historyFilter}&page=${historyPage}`,
    );
    if (currentDetail?.id !== id || !$("timelineHost")) return;
    $("timelineHost").innerHTML = `<div class="timeline">${
      d.events
        .map((e) => {
          let x = e.details,
            lines = [];
          if (x.from || x.to)
            lines.push(
              `${x.from || "Not recorded"} → ${x.to || "Not recorded"}`,
            );
          if (x.issue) lines.push("Issue: " + x.issue);
          if (x.work_done) lines.push("Work done: " + x.work_done);
          if (x.technician) lines.push("Technician: " + x.technician);
          if (x.repair_mode)
            lines.push(
              "Repair: " +
                (labels[x.repair_mode] || x.repair_mode) +
                (x.repair_location ? " · " + x.repair_location : ""),
            );
          if (x.customer_name) lines.push("Customer: " + x.customer_name);
          if (x.contact_person)
            lines.push(
              "Contact: " +
                x.contact_person +
                (x.contact_number ? " · " + x.contact_number : ""),
            );
          if (x.warranty_end) lines.push("Warranty expiry: " + x.warranty_end);
          if (x.handled_by) lines.push("Handled by: " + x.handled_by);
          if (x.condition)
            lines.push("Condition: " + (labels[x.condition] || x.condition));
          if (x.to_status)
            lines.push("Status: " + (labels[x.to_status] || x.to_status));
          if (x.notes) lines.push(x.notes);
          if (x.changes)
            Object.entries(x.changes).forEach(([k, v]) => {
              if (k === "feature_ids") {
                lines.push("Feature selection updated");
                return;
              }
              lines.push(
                k.replaceAll("_", " ") +
                  ": " +
                  (v.from ?? "—") +
                  " → " +
                  (v.to ?? "—"),
              );
            });
          return `<article class="timeline-entry"><div class="timeline-mark"></div><div><div class="timeline-title"><span>${esc(e.summary)}</span><time>${esc(e.event_type === "sold" ? e.occurred_at.slice(0, 10) : e.occurred_at)}</time></div>${lines.length ? `<p class="timeline-details">${esc(lines.join("\n"))}</p>` : ""}<div class="timeline-actor">Recorded by ${esc(e.performed_by_name || "Not recorded")}${e.recorded_at !== e.occurred_at ? " · entered " + esc(e.recorded_at) : ""}</div></div></article>`;
        })
        .join("") ||
      '<div class="empty-state">No entries match this filter. Only recorded history is shown.</div>'
    }</div><div class="record-count"><span>${d.total} entries · Page ${historyPage} of ${Math.max(1, d.total_pages)}</span><div><button class="btn btn-sm btn-outline-secondary" data-act="history-prev" ${historyPage <= 1 ? "disabled" : ""}>Previous</button><button class="btn btn-sm btn-outline-secondary" data-act="history-next" ${historyPage >= d.total_pages ? "disabled" : ""}>Next</button></div></div>`;
  }
  async function viewRepair(id) {
    let r = (await api("maintenance.php?id=" + id)).log;
    currentDetail = null;
    $("detailTitle").textContent = `Repair #${r.id} · ${r.asset_tag || r.serial_number || "#" + r.item_unit_id}`;
    $("detailBody").innerHTML =
      '<div class="detail-grid">' +
      detailItem("Customer", r.sale_customer || r.client_name) +
      detailItem("Contact Person", r.contact_person) +
      detailItem("Contact Number", r.contact_number) +
      detailItem("Status", labels[r.repair_status]) +
      detailItem("Repair Type", labels[r.repair_mode]) +
      detailItem("Repair Location", r.repair_location_name) +
      detailItem("Reported", r.reported_at) +
      detailItem("Completed", r.resolved_at) +
      detailItem("Technician", r.technician) +
      detailItem("Warranty at Report", r.warranty_status) +
      detailItem("Defective Part", r.defective_part) +
      detailItem("Issue", r.issue_description, true) +
      detailItem("Work Done", r.resolution_notes, true) +
      detailItem("Notes", r.remarks, true) +
      "</div>" +
      (canEdit()
        ? `<button class="btn btn-outline-primary mt-4" data-act="edit-repair" data-id="${r.id}">Edit Repair</button>`
        : "");
    detail.show();
  }
  async function dashboard() {
    primary("Add Unit", () => unitForm());
    let d = await api("summary.php"),
      c = d.counts;
    const cards = [
      ["total", "Total Screens", "Every screen registered", "units.html"],
      [
        "in_stock",
        "In Stock",
        "Company screens available",
        "units.html?status=in_stock",
      ],
      [
        "on_demo",
        "On Demo",
        "Temporary client demonstrations",
        "units.html?status=on_demo",
      ],
      [
        "deployed",
        "Deployed",
        "Company screens in regular use",
        "units.html?status=deployed",
      ],
      ["sold", "Sold Screens", "Customer-owned screens", "sales.html"],
      [
        "under_repair",
        "Company Under Repair",
        "Company-owned screens only",
        "units.html?status=under_repair",
      ],
      [
        "open_repairs",
        "Screens with Open Repairs",
        "Includes sold screens",
        "units.html?open_repairs=1",
      ],
      [
        "retired",
        "Retired",
        "Still visible and searchable",
        "units.html?status=retired",
      ],
    ];
    $("pageBody").innerHTML =
      `<div class="stats-grid">${cards.map(([k, t, sub, href]) => `<a class="metric-card ${k === "total" ? "primary" : ""}" href="${href}"><div class="metric-top"><span class="metric-label">${t}</span><span class="metric-dot"></span></div><div class="metric-value">${Number(c[k] || 0).toLocaleString()}</div><div class="metric-sub">${sub}</div></a>`).join("")}</div><div class="dashboard-columns"><section class="panel"><div class="panel-header"><h2>Recent Screen Activity</h2><a href="units.html">View units →</a></div>${d.recent_events.map((e) => `<div class="feed-row"><div class="feed-icon">${navIcon(e.event_type.startsWith("repair") ? "tool" : "screen")}</div><div class="feed-main"><button class="btn p-0 text-start feed-title" data-act="history" data-id="${e.item_unit_id}">${esc(e.asset_tag || e.serial_number || "#" + e.item_unit_id)}</button><div class="feed-meta">${esc(e.summary)}</div></div><time>${day(e.occurred_at)}</time></div>`).join("") || '<div class="empty-state">Your next screen activity will appear here.</div>'}</section><section class="panel"><div class="panel-header"><h2>Open Repairs</h2><a href="repairs.html">View repairs →</a></div>${d.open_repairs.map((r) => `<div class="feed-row"><div class="feed-icon">${navIcon("tool")}</div><div class="feed-main"><button class="btn p-0 text-start feed-title" data-act="view-repair" data-id="${r.id}">${esc(r.asset_tag || r.serial_number || "#" + r.item_unit_id)}</button><div class="feed-meta">${esc(r.issue_description)}</div><div class="feed-meta">${esc(r.customer_name || "Company screen")} · ${esc(r.technician || "Unassigned")}</div></div>${badge(r.repair_status)}</div>`).join("") || '<div class="empty-state">No open repair tickets.</div>'}</section></div>`;
  }
  async function locationForm(id) {
    let l = locations.find((x) => Number(x.id) === id) || {};
    form(
      id ? "Edit Location" : "Add Location",
      "Use clear names so every screen movement is easy to follow.",
      field("name", "Location Name", l.name, "text", {
        required: true,
        max: 150,
        wide: true,
      }) +
        field(
          "type",
          "Location Type",
          enums(
            ["warehouse", "branch", "client_site", "other"],
            l.type || "warehouse",
          ),
          "select",
        ) +
        field("address", "Address / Specific Area", l.address, "textarea", {
          max: 255,
          wide: true,
        }),
      "Save Location",
      async () => {
        await api("locations.php", id ? "PUT" : "POST", {
          ...(id ? { id } : {}),
          name: val("name"),
          type: val("type"),
          address: val("address"),
        });
      },
    );
  }
  async function locationPage() {
    primary("Add Location", () => locationForm(), user.role === "admin");
    $("pageBody").innerHTML =
      `<div class="table-flat"><div class="table-responsive" tabindex="0" role="region" aria-label="Locations"><table class="table"><thead><tr><th>Location</th><th>Type</th><th>Address / Area</th><th>Actions</th></tr></thead><tbody>${locations.map((l) => `<tr><td><strong>${esc(l.name)}</strong></td><td>${esc(labels[l.type] || l.type.replaceAll("_", " "))}</td><td>${esc(l.address || "Not recorded")}</td><td><div class="table-actions"><a class="btn btn-sm btn-outline-secondary" href="units.html?location_id=${l.id}">View Screens</a>${user.role === "admin" ? `<button class="btn btn-sm btn-outline-primary" data-act="edit-location" data-id="${l.id}">Edit</button>` : ""}</div></td></tr>`).join("") || '<tr><td colspan="4" class="empty-state">Add your warehouse and client locations to start tracking movements.</td></tr>'}</tbody></table></div></div>`;
  }
  async function refresh() {
    if (page === "dashboard") await dashboard();
    else if (page === "repairs") {
      $("repairTable") ? await loadRepairs() : await repairs();
    } else if (page === "locations") await locationPage();
    else {
      $("tableHost") ? await loadScreens() : await screens();
    }
    if (currentDetail?.id) {
      if ($("detailModal")?.classList.contains("show")) {
        const activeTab =
          $("detailBody")?.querySelector("[data-tab].active")?.dataset.tab ||
          "overview";
        await view(currentDetail.id, activeTab);
      } else if (unitCache.has(Number(currentDetail.id))) {
        currentDetail = unitCache.get(Number(currentDetail.id));
      }
    }
  }
  async function click(e) {
    let jump = e.target.closest("[data-tab-jump]");
    if (jump && !jump.disabled) {
      try {
        await detailTab(jump.dataset.tabJump);
      } catch (err) {
        error(err);
      }
      return;
    }
    let b = e.target.closest("[data-act]");
    if (!b || b.disabled) return;
    let id = Number(b.dataset.id),
      a = b.dataset.act;
    if (
      ["edit", "move", "repair", "sale", "edit-repair"].includes(a) &&
      !canEdit()
    )
      return;
    try {
      if (a === "view" || a === "history")
        await view(id, a === "history" ? "history" : "overview");
      else if (a === "edit") await unitForm(id);
      else if (a === "move") await moveForm(id);
      else if (a === "repair") await repairForm(id);
      else if (a === "sale") await saleForm(id);
      else if (a === "edit-repair") await repairForm(null, id);
      else if (a === "view-repair") await viewRepair(id);
      else if (a === "print-label") {
        if (!window.UnitCodes)
          throw new Error("Label printing module is not loaded.");
        const u = (await api("units.php?id=" + id)).unit;
        unitCache.set(Number(u.id), u);
        detail.hide();
        window.UnitCodes.openPrintDialog([u], labels);
      } else if (a === "print-batch") {
        if (!window.UnitCodes)
          throw new Error("Label printing module is not loaded.");
        const ids = Array.from(selectedUnitIds);
        if (!ids.length) return;
        const list = [];
        for (const uid of ids) {
          let u = unitCache.get(uid);
          if (!u) {
            u = (await api("units.php?id=" + uid)).unit;
            unitCache.set(Number(u.id), u);
          }
          list.push(u);
        }
        detail.hide();
        window.UnitCodes.openPrintDialog(list, labels);
      } else if (a === "clear-selection") {
        selectedUnitIds.clear();
        renderScreens();
      } else if (a === "prev" || a === "next") {
        pageNumber += a === "next" ? 1 : -1;
        renderScreens();
      } else if (a === "history-prev" || a === "history-next") {
        historyPage += a === "history-next" ? 1 : -1;
        await history();
      } else if (a === "edit-location" && user.role === "admin")
        await locationForm(id);
    } catch (err) {
      error(err);
    }
  }
  async function start() {
    page = document.body.dataset.page;
    work = new bootstrap.Modal($("workModal"));
    detail = new bootstrap.Modal($("detailModal"));
    document.addEventListener("click", click);
    try {
      let d = await api("auth.php?action=me");
      user = d.user;
      mountShell(page, user);
      $("logoutBtn").onclick = async () => {
        try {
          await api("auth.php?action=logout", "POST", {});
          location.href = "login.html";
        } catch (e) {
          error(e);
        }
      };
      await lookups();
      await refresh();
      const q = new URLSearchParams(location.search);
      if (q.get("screen")) {
        const screenId = Number(q.get("screen"));
        if (q.get("edit") === "1" && canEdit()) {
          await unitForm(screenId);
        } else {
          await view(screenId, q.get("tab") || "overview");
        }
      }
    } catch (e) {
      $("pageBody").innerHTML =
        '<div class="empty-state">Unable to load the inventory. Check the message above and refresh after correcting it.</div>';
      error(e);
    }
  }
  return { start };
})();
document.addEventListener("DOMContentLoaded", I.start);
