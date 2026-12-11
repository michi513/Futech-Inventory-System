"use strict";

let currentPartsUser = null;
let partsById = new Map();
let allPartsCatalog = [];
let partsModal = null;
let stockModal = null;
let historyModal = null;
let currentPartsPage = 1;
let historyPage = 1;
let historyPartId = null;
let partsRequestSequence = 0;
let historyRequestSequence = 0;
let savingPart = false;
let savingStock = false;
let stockAction = null;
const partsSortState = { key: "part_name", dir: "asc" };

const partsElement = (id) => document.getElementById(id);
const partsCanEdit = () =>
  Boolean(currentPartsUser && ["admin", "staff"].includes(currentPartsUser.role));

const partsHtml = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

function partsFailure(error) {
  return error?.message || "Something went wrong. Please try again.";
}

function partsMessage(text, isError = false) {
  if (window.Futech?.notify) {
    window.Futech.notify(text, isError);
  }
}

function partsError(id, text) {
  const box = partsElement(id);
  if (!box) return;
  box.textContent = text;
  box.classList.toggle("d-none", !text);
}

function partsWriteOptions(method, payload) {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  };
}

function newStockRequestKey() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function partsApi(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok || !data.success) {
    const err = new Error(data.error || "Request failed.");
    err.status = response.status;
    throw err;
  }
  return data;
}

document.addEventListener("DOMContentLoaded", async () => {
  try {
    const me = await partsApi("../api/auth.php?action=me");
    currentPartsUser = me.user;
    if (typeof mountShell === "function") {
      mountShell("parts", currentPartsUser);
    }

    partsModal = new bootstrap.Modal(partsElement("partModal"));
    stockModal = new bootstrap.Modal(partsElement("stockModal"));
    historyModal = new bootstrap.Modal(partsElement("historyModal"));

    partsElement("partModal").addEventListener("hide.bs.modal", (event) => {
      if (savingPart) event.preventDefault();
    });
    partsElement("stockModal").addEventListener("hide.bs.modal", (event) => {
      if (savingStock) event.preventDefault();
    });

    partsElement("logoutBtn").addEventListener("click", async () => {
      await partsApi("../api/auth.php?action=logout", { method: "POST" }).catch(() => {});
      window.location.href = "login.html";
    });

    const qs = new URLSearchParams(location.search);
    if (qs.get("low_stock") === "1") {
      partsElement("filterStock").value = "low_stock";
    }

    partsElement("addPartBtn").classList.toggle("d-none", !partsCanEdit());
    partsElement("addPartBtn").addEventListener("click", openAddPart);
    partsElement("partForm").addEventListener("submit", savePart);
    partsElement("partName").addEventListener("input", checkPartDuplicate);
    partsElement("partLocation").addEventListener("change", checkPartDuplicate);
    partsElement("stockForm").addEventListener("submit", saveStockMovement);
    partsElement("exportPartsCsvBtn").addEventListener("click", () => {
      exportPartsCsv().catch((err) => partsMessage(partsFailure(err), true));
    });

    partsElement("partsTableBody").addEventListener("click", async (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button) return;
      const id = Number(button.dataset.id);
      button.disabled = true;
      try {
        if (button.dataset.action === "history") await openPartHistory(id);
        else if (partsCanEdit() && button.dataset.action === "edit") await openEditPart(id);
        else if (partsCanEdit()) await openStockAction(id, button.dataset.action);
      } catch (err) {
        partsMessage(partsFailure(err), true);
      } finally {
        button.disabled = false;
      }
    });

    let searchTimer;
    partsElement("searchInput").addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        currentPartsPage = 1;
        loadParts();
      }, 300);
    });
    ["filterLocation", "filterStock"].forEach((id) =>
      partsElement(id).addEventListener("change", () => {
        currentPartsPage = 1;
        loadParts();
      }),
    );

    partsElement("previousPageBtn").addEventListener("click", () => {
      currentPartsPage = Math.max(1, currentPartsPage - 1);
      loadParts();
    });
    partsElement("nextPageBtn").addEventListener("click", () => {
      currentPartsPage += 1;
      loadParts();
    });
    partsElement("historyPreviousBtn").addEventListener("click", () => {
      historyPage = Math.max(1, historyPage - 1);
      loadPartHistory();
    });
    partsElement("historyNextBtn").addEventListener("click", () => {
      historyPage += 1;
      loadPartHistory();
    });

    const metadata = await partsApi("../api/parts.php?action=meta");
    for (const location of metadata.locations || []) {
      for (const id of ["filterLocation", "partLocation"]) {
        const option = document.createElement("option");
        option.value = location.id;
        option.textContent = location.name;
        partsElement(id).appendChild(option);
      }
    }
    await loadParts();
  } catch (err) {
    partsMessage(partsFailure(err), true);
    partsElement("partsTableBody").innerHTML =
      '<tr><td colspan="6" class="text-center text-muted py-4">Parts could not be loaded.</td></tr>';
  }
});

function buildPartsQuery(perPage = 25, pageOverride = null) {
  const query = new URLSearchParams({
    search: partsElement("searchInput").value.trim(),
    location_id: partsElement("filterLocation").value,
    status: partsElement("filterStock").value,
    page: String(pageOverride || currentPartsPage),
    per_page: String(perPage),
  });
  if (partsSortState.key) {
    query.set("sort_key", partsSortState.key);
    query.set("sort_dir", partsSortState.dir);
  }
  return query;
}

async function exportPartsCsv() {
  const data = await partsApi(`../api/parts.php?${buildPartsQuery(1000, 1)}`);
  window.TableTools.exportCsv(
    `parts-available-${new Date().toISOString().slice(0, 10)}.csv`,
    [
      { label: "Part Name", key: "part_name" },
      { label: "Quantity Available", key: "quantity" },
      { label: "Reorder Level", key: "reorder_level" },
      { label: "Low Stock", value: (p) => (p.is_low_stock ? "Yes" : "No") },
      { label: "Location", value: (p) => p.location_name || "Unassigned" },
      { label: "Notes", key: "notes" },
      { label: "Updated At", key: "updated_at" },
    ],
    data.parts || [],
  );
}

async function loadParts() {
  const sequence = ++partsRequestSequence;
  const tbody = partsElement("partsTableBody");
  tbody.innerHTML =
    '<tr><td colspan="6" class="text-center text-muted py-4">Loading parts...</td></tr>';
  partsElement("previousPageBtn").disabled = true;
  partsElement("nextPageBtn").disabled = true;

  try {
    const data = await partsApi(`../api/parts.php?${buildPartsQuery(25)}`);
    if (sequence !== partsRequestSequence) return;
    currentPartsPage = data.page;
    partsById = new Map((data.parts || []).map((part) => [Number(part.id), part]));
    partsElement("statParts").textContent = Number(data.stats?.entries || 0).toLocaleString();
    partsElement("statAvailable").textContent = Number(data.stats?.available || 0).toLocaleString();
    partsElement("statLowStock").textContent = Number(data.stats?.low_stock || 0).toLocaleString();
    partsElement("statEmpty").textContent = Number(data.stats?.empty || 0).toLocaleString();
    partsElement("pageInfo").textContent =
      `${data.total} part entries · Page ${data.page} of ${data.total_pages}`;
    partsElement("previousPageBtn").disabled = data.page <= 1;
    partsElement("nextPageBtn").disabled = data.page >= data.total_pages;

    if (!data.parts.length) {
      tbody.innerHTML =
        '<tr><td colspan="6" class="text-center text-muted py-4">No parts match these filters.</td></tr>';
    } else {
      const button = (action, id, label, className = "btn-outline-secondary", disabled = false) =>
        `<button type="button" class="btn btn-sm ${className}" data-action="${action}" data-id="${Number(id)}"${disabled ? " disabled" : ""}>${label}</button>`;
      tbody.innerHTML = data.parts
        .map(
          (part) => `<tr>
            <td data-label="Part Name"><strong>${partsHtml(part.part_name)}</strong>${part.is_low_stock ? ` <span class="pill pill-warn ms-1">Low Stock</span>` : ""}</td>
            <td data-label="Available"><span class="pill ${Number(part.quantity) > 0 ? (part.is_low_stock ? "pill-warn" : "pill-success") : "pill-neutral"}">${Number(part.quantity).toLocaleString()} pcs</span></td>
            <td data-label="Reorder Level">${Number(part.reorder_level || 0) > 0 ? Number(part.reorder_level).toLocaleString() : "—"}</td>
            <td data-label="Location">${partsHtml(part.location_name || "Unassigned")}</td>
            <td data-label="Notes" class="parts-notes">${partsHtml(part.notes || "—")}</td>
            <td data-label="Actions"><div class="parts-actions">
              ${partsCanEdit() ? button("in", part.id, "Stock In", "btn-outline-success") + button("out", part.id, "Stock Out", "btn-outline-warning", Number(part.quantity) === 0) + button("edit", part.id, "Edit") : ""}
              ${button("history", part.id, "History")}
            </div></td>
          </tr>`,
        )
        .join("");
    }

    if (window.TableTools?.bindSortHeaders) {
      window.TableTools.bindSortHeaders(
        partsElement("partsTableHost"),
        partsSortState,
        () => {
          currentPartsPage = 1;
          loadParts();
        },
      );
    }
    return true;
  } catch (err) {
    if (sequence !== partsRequestSequence) return;
    partsMessage(partsFailure(err), true);
    partsElement("pageInfo").textContent = "";
    tbody.innerHTML =
      '<tr><td colspan="6" class="text-center text-danger py-4">Unable to load parts.</td></tr>';
    return false;
  } finally {
    refreshPartsCatalog();
  }
}

async function refreshPartsCatalog() {
  try {
    const data = await partsApi("../api/parts.php?per_page=1000");
    if (Array.isArray(data?.parts)) {
      allPartsCatalog = data.parts;
    }
  } catch (_) {}
}

function checkPartDuplicate() {
  const id = Number(partsElement("partId")?.value || 0);
  const name = (partsElement("partName")?.value || "").trim().toLowerCase();
  const locId = String(partsElement("partLocation")?.value || "");
  const btn = partsElement("savePartBtn");
  const source = allPartsCatalog.length ? allPartsCatalog : Array.from(partsById.values());
  const match =
    name &&
    source.find(
      (p) =>
        Number(p.id) !== id &&
        String(p.part_name || "").trim().toLowerCase() === name &&
        String(p.location_id || "") === locId,
    );
  if (match) {
    const locLabel = match.location_name || "Unassigned";
    partsError(
      "partFormError",
      `Duplicate detected: "${match.part_name}" already exists at ${locLabel}. Edit the existing part instead or select a different location.`,
    );
    if (btn) btn.disabled = true;
    return true;
  }
  const errEl = partsElement("partFormError");
  if (errEl && errEl.textContent.startsWith("Duplicate detected:")) {
    partsError("partFormError", "");
  }
  if (btn && !savingPart) btn.disabled = false;
  return false;
}

function openAddPart() {
  if (!partsCanEdit() || savingPart) return;
  partsElement("partForm").reset();
  partsElement("partId").value = "";
  partsElement("partReorderLevel").value = "0";
  partsElement("openingQuantity").value = "0";
  partsElement("openingQuantity").disabled = false;
  partsElement("openingQuantityGroup").classList.remove("d-none");
  partsElement("partLocation").disabled = false;
  partsElement("partLocationHint").textContent = "Choose where this stock is kept.";
  partsElement("partModalTitle").textContent = "Add Part";
  partsError("partFormError", "");
  partsElement("savePartBtn").disabled = false;
  partsModal.show();
}

async function openEditPart(id) {
  if (savingPart) return;
  const data = await partsApi(`../api/parts.php?id=${id}`);
  const part = data.part;
  partsElement("partId").value = part.id;
  partsElement("partName").value = part.part_name;
  partsElement("partLocation").value = part.location_id || "";
  partsElement("partReorderLevel").value = Number(part.reorder_level || 0);
  partsElement("partNotes").value = part.notes || "";
  partsElement("openingQuantity").disabled = true;
  partsElement("openingQuantityGroup").classList.add("d-none");
  partsElement("partLocation").disabled = Number(part.quantity) > 0;
  partsElement("partLocationHint").textContent =
    Number(part.quantity) > 0
      ? "Location can be changed once this stock balance is zero."
      : "Choose where this stock is kept.";
  partsElement("partModalTitle").textContent = "Edit Part";
  partsError("partFormError", "");
  checkPartDuplicate();
  partsModal.show();
}

async function savePart(event) {
  event.preventDefault();
  if (savingPart || !partsCanEdit()) return;
  if (checkPartDuplicate()) return;
  const form = partsElement("partForm");
  if (!form.reportValidity()) return;
  const id = partsElement("partId").value;
  const payload = {
    part_name: partsElement("partName").value.trim(),
    location_id: partsElement("partLocation").value || null,
    reorder_level: Number(partsElement("partReorderLevel").value || 0),
    notes: partsElement("partNotes").value.trim(),
  };
  if (id) payload.id = Number(id);
  else payload.initial_quantity = Number(partsElement("openingQuantity").value);
  if (!payload.part_name) {
    partsError("partFormError", "Part name is required.");
    return;
  }
  savingPart = true;
  partsElement("savePartBtn").disabled = true;
  partsError("partFormError", "");
  try {
    await partsApi("../api/parts.php", partsWriteOptions(id ? "PUT" : "POST", payload));
    savingPart = false;
    partsModal.hide();
    partsMessage(id ? "Part details updated." : "Part added.");
    window.Futech?.refreshAlerts?.();
    await loadParts();
  } catch (err) {
    partsError("partFormError", partsFailure(err));
  } finally {
    savingPart = false;
    checkPartDuplicate();
  }
}

async function openStockAction(id, type) {
  if (savingStock || !["in", "out"].includes(type)) return;
  const data = await partsApi(`../api/parts.php?id=${id}`);
  const part = data.part;
  if (type === "out" && Number(part.quantity) === 0) {
    throw new Error("This part is out of stock.");
  }
  stockAction = {
    id: Number(id),
    type,
    available: Number(part.quantity),
    requestKey: newStockRequestKey(),
  };
  partsElement("stockForm").reset();
  partsElement("stockPartName").textContent =
    `${part.part_name} · ${part.location_name || "Unassigned"}`;
  partsElement("stockAvailable").textContent =
    `Available now: ${Number(part.quantity).toLocaleString()} pcs`;
  partsElement("stockModalTitle").textContent = type === "in" ? "Stock In" : "Stock Out";
  partsElement("saveStockBtn").textContent = type === "in" ? "Record Stock In" : "Record Stock Out";
  partsElement("stockQuantity").max = type === "out" ? String(part.quantity) : "2147483647";
  partsError("stockFormError", "");
  stockModal.show();
}

async function saveStockMovement(event) {
  event.preventDefault();
  if (savingStock || !partsCanEdit() || !stockAction || !partsElement("stockForm").reportValidity()) {
    return;
  }
  const quantity = Number(partsElement("stockQuantity").value);
  const reason = partsElement("stockReason").value.trim();
  if (!Number.isInteger(quantity) || quantity < 1 || !reason) {
    partsError("stockFormError", "Enter a whole quantity and a reason.");
    return;
  }
  const action = { ...stockAction };
  const payload = {
    part_id: action.id,
    movement_type: action.type,
    quantity,
    reason,
    request_key: action.requestKey,
  };
  savingStock = true;
  partsElement("saveStockBtn").disabled = true;
  partsError("stockFormError", "");
  partsElement("stockQuantity").disabled = true;
  partsElement("stockReason").disabled = true;
  try {
    await partsApi("../api/parts.php?action=movement", partsWriteOptions("POST", payload));
    savingStock = false;
    stockModal.hide();
    stockAction = null;
    partsMessage(action.type === "in" ? "Stock received and recorded." : "Stock issued and recorded.");
    window.Futech?.refreshAlerts?.();
    await loadParts();
  } catch (err) {
    partsError(
      "stockFormError",
      partsFailure(err) + (err.status ? "" : " Retry the same entry to avoid recording it twice."),
    );
  } finally {
    savingStock = false;
    partsElement("saveStockBtn").disabled = false;
    partsElement("stockQuantity").disabled = false;
    partsElement("stockReason").disabled = false;
  }
}

async function openPartHistory(id) {
  historyPartId = Number(id);
  historyPage = 1;
  partsElement("historyPartName").textContent =
    (partsById.get(Number(id)) || {}).part_name || "Part history";
  partsError("historyError", "");
  historyModal.show();
  await loadPartHistory();
}

async function loadPartHistory() {
  const sequence = ++historyRequestSequence;
  partsElement("historyTableBody").innerHTML =
    '<tr><td colspan="6" class="text-center text-muted py-4">Loading history...</td></tr>';
  partsElement("historyPreviousBtn").disabled = true;
  partsElement("historyNextBtn").disabled = true;
  try {
    const data = await partsApi(
      `../api/parts.php?action=history&part_id=${historyPartId}&page=${historyPage}`,
    );
    if (sequence !== historyRequestSequence) return;
    historyPage = data.page;
    partsError("historyError", "");
    partsElement("historyPageInfo").textContent = `Page ${data.page} of ${data.total_pages}`;
    partsElement("historyPreviousBtn").disabled = data.page <= 1;
    partsElement("historyNextBtn").disabled = data.page >= data.total_pages;
    const moveLabels = { opening: "Opening", in: "Stock In", out: "Stock Out" };
    partsElement("historyTableBody").innerHTML = data.movements.length
      ? data.movements
          .map(
            (movement) => `<tr>
            <td>${partsHtml(movement.created_at)}</td>
            <td>${moveLabels[movement.movement_type] || "—"}</td>
            <td>${movement.movement_type === "out" ? "−" : "+"}${Number(movement.quantity).toLocaleString()}</td>
            <td>${Number(movement.balance_before).toLocaleString()} → ${Number(movement.balance_after).toLocaleString()}</td>
            <td class="parts-notes">${partsHtml(movement.reason)}${movement.repair_id ? ` <a href="repairs.html" class="small">(Repair #${movement.repair_id})</a>` : ""}</td>
            <td>${partsHtml(movement.performed_by_name)}</td>
          </tr>`,
          )
          .join("")
      : '<tr><td colspan="6" class="text-center text-muted py-4">No stock movements recorded yet.</td></tr>';
  } catch (err) {
    if (sequence !== historyRequestSequence) return;
    partsError("historyError", partsFailure(err));
    partsElement("historyPageInfo").textContent = "";
    partsElement("historyTableBody").innerHTML = "";
  }
}
