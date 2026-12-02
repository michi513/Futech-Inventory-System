let partsUser = null;
let csrfToken = "";
let partsModal, stockModal, historyModal;
let currentPartsPage = 1;
let partsById = new Map();
let stockAction = null;
let historyPartId = null;
let historyPage = 1;
let partsRequestSequence = 0;
let historyRequestSequence = 0;
let savingPart = false;
let savingStock = false;

const partsElement = (id) => document.getElementById(id);
function partHtml(value) {
  const element = document.createElement("div");
  element.textContent = value == null ? "" : String(value);
  return element.innerHTML;
}
function partsError(id, message) {
  const element = partsElement(id);
  element.textContent = message;
  element.classList.toggle("d-none", !message);
}
function partsMessage(message, danger = false) {
  const element = partsElement("pageMessage");
  element.textContent = message;
  element.className = `alert ${danger ? "alert-danger" : "alert-success"}${message ? "" : " d-none"}`;
}
function partsFailure(error) {
  return error && error.message
    ? error.message
    : "Unable to complete the request. Please try again.";
}
async function partsApi(url, options = {}) {
  let response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    throw new Error(
      error.message ||
        "Connection interrupted. Check your connection and try again.",
    );
  }
  if (response.status === 401) {
    window.location.href = "login.html";
    throw new Error("Your session expired. Please log in again.");
  }
  let data;
  try {
    data = await response.json();
  } catch (_) {
    throw new Error(
      "The server returned an unexpected response. Check the PHP setup and database migration.",
    );
  }
  if (!response.ok || !data.success) {
    const error = new Error(data.error || "Unable to complete the request.");
    error.status = response.status;
    throw error;
  }
  return data;
}
function partsWriteOptions(method, payload) {
  return {
    method,
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(payload),
  };
}
function partsCanEdit() {
  return ["admin", "staff"].includes(partsUser && partsUser.role);
}
function newStockRequestKey() {
  if (window.crypto && typeof window.crypto.randomUUID === "function")
    return window.crypto.randomUUID();
  if (window.crypto && typeof window.crypto.getRandomValues === "function") {
    return Array.from(
      window.crypto.getRandomValues(new Uint8Array(16)),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
}

document.addEventListener("DOMContentLoaded", async () => {
  try {
    const auth = await partsApi("../api/auth.php?action=me");
    partsUser = auth.user;
    mountShell("parts", partsUser);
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
      try {
        await partsApi("../api/auth.php?action=logout", { method: "POST" });
        window.location.href = "login.html";
      } catch (error) {
        partsMessage(partsFailure(error), true);
      }
    });
    partsElement("addPartBtn").classList.toggle("d-none", !partsCanEdit());
    partsElement("addPartBtn").addEventListener("click", openAddPart);
    partsElement("partForm").addEventListener("submit", savePart);
    partsElement("stockForm").addEventListener("submit", saveStockMovement);
    partsElement("partsTableBody").addEventListener("click", async (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button) return;
      const id = Number(button.dataset.id);
      button.disabled = true;
      try {
        if (button.dataset.action === "history") await openPartHistory(id);
        else if (partsCanEdit() && button.dataset.action === "edit")
          await openEditPart(id);
        else if (partsCanEdit())
          await openStockAction(id, button.dataset.action);
      } catch (error) {
        partsMessage(partsFailure(error), true);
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
    csrfToken = metadata.csrf_token;
    for (const location of metadata.locations) {
      for (const id of ["filterLocation", "partLocation"]) {
        const option = document.createElement("option");
        option.value = location.id;
        option.textContent = location.name;
        partsElement(id).appendChild(option);
      }
    }
    await loadParts();
  } catch (error) {
    partsMessage(partsFailure(error), true);
    partsElement("partsTableBody").innerHTML =
      '<tr><td colspan="5" class="text-center text-muted py-4">Parts could not be loaded. Refresh after resolving the error above.</td></tr>';
  }
});

async function loadParts() {
  const sequence = ++partsRequestSequence;
  const tbody = partsElement("partsTableBody");
  tbody.innerHTML =
    '<tr><td colspan="5" class="text-center text-muted py-4">Loading parts...</td></tr>';
  partsElement("previousPageBtn").disabled = true;
  partsElement("nextPageBtn").disabled = true;
  const query = new URLSearchParams({
    search: partsElement("searchInput").value.trim(),
    location_id: partsElement("filterLocation").value,
    status: partsElement("filterStock").value,
    page: String(currentPartsPage),
  });
  try {
    const data = await partsApi(`../api/parts.php?${query}`);
    if (sequence !== partsRequestSequence) return;
    currentPartsPage = data.page;
    partsById = new Map(data.parts.map((part) => [Number(part.id), part]));
    partsElement("statParts").textContent = Number(
      data.stats.entries,
    ).toLocaleString();
    partsElement("statAvailable").textContent = Number(
      data.stats.available,
    ).toLocaleString();
    partsElement("statEmpty").textContent = Number(
      data.stats.empty,
    ).toLocaleString();
    partsElement("pageInfo").textContent =
      `${data.total} part entries · Page ${data.page} of ${data.total_pages}`;
    partsElement("previousPageBtn").disabled = data.page <= 1;
    partsElement("nextPageBtn").disabled = data.page >= data.total_pages;
    if (!data.parts.length) {
      tbody.innerHTML =
        '<tr><td colspan="5" class="text-center text-muted py-4">No parts match these filters.</td></tr>';
      return true;
    }
    const button = (
      action,
      id,
      label,
      className = "btn-outline-secondary",
      disabled = false,
    ) =>
      `<button type="button" class="btn btn-sm ${className}" data-action="${action}" data-id="${Number(id)}"${disabled ? " disabled" : ""}>${label}</button>`;
    tbody.innerHTML = data.parts
      .map(
        (part) => `<tr>
            <td data-label="Part Name"><strong>${partHtml(part.part_name)}</strong></td>
            <td data-label="Available"><span class="pill ${Number(part.quantity) > 0 ? "pill-success" : "pill-neutral"}">${Number(part.quantity).toLocaleString()} pcs</span></td>
            <td data-label="Location">${partHtml(part.location_name || "Unassigned")}</td>
            <td data-label="Notes" class="parts-notes">${partHtml(part.notes || "—")}</td>
            <td data-label="Actions"><div class="parts-actions">
                ${partsCanEdit() ? button("in", part.id, "Stock In", "btn-outline-success") + button("out", part.id, "Stock Out", "btn-outline-warning", Number(part.quantity) === 0) + button("edit", part.id, "Edit") : ""}
                ${button("history", part.id, "History")}
            </div></td>
        </tr>`,
      )
      .join("");
    return true;
  } catch (error) {
    if (sequence !== partsRequestSequence) return;
    partsMessage(partsFailure(error), true);
    partsElement("pageInfo").textContent = "";
    tbody.innerHTML =
      '<tr><td colspan="5" class="text-center text-danger py-4">Unable to load parts.</td></tr>';
    return false;
  }
}
function openAddPart() {
  if (!partsCanEdit() || savingPart) return;
  partsElement("partForm").reset();
  partsElement("partId").value = "";
  partsElement("openingQuantity").value = "0";
  partsElement("openingQuantity").disabled = false;
  partsElement("openingQuantityGroup").classList.remove("d-none");
  partsElement("partLocation").disabled = false;
  partsElement("partLocationHint").textContent =
    "Choose where this stock is kept.";
  partsElement("partModalTitle").textContent = "Add Part";
  partsError("partFormError", "");
  partsModal.show();
}
async function openEditPart(id) {
  if (savingPart) return;
  const data = await partsApi(`../api/parts.php?id=${id}`);
  const part = data.part;
  partsElement("partId").value = part.id;
  partsElement("partName").value = part.part_name;
  partsElement("partLocation").value = part.location_id || "";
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
  partsModal.show();
}
async function savePart(event) {
  event.preventDefault();
  if (savingPart || !partsCanEdit()) return;
  const form = partsElement("partForm");
  if (!form.reportValidity()) return;
  const id = partsElement("partId").value;
  const payload = {
    part_name: partsElement("partName").value.trim(),
    location_id: partsElement("partLocation").value || null,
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
    await partsApi(
      "../api/parts.php",
      partsWriteOptions(id ? "PUT" : "POST", payload),
    );
    savingPart = false;
    partsModal.hide();
    partsMessage(id ? "Part details updated." : "Part added.");
    await loadParts();
  } catch (error) {
    partsError("partFormError", partsFailure(error));
  } finally {
    savingPart = false;
    partsElement("savePartBtn").disabled = false;
  }
}
async function openStockAction(id, type) {
  if (savingStock) return;
  if (!["in", "out"].includes(type)) return;
  const data = await partsApi(`../api/parts.php?id=${id}`);
  const part = data.part;
  if (type === "out" && Number(part.quantity) === 0)
    throw new Error("This part is out of stock.");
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
  partsElement("stockModalTitle").textContent =
    type === "in" ? "Stock In" : "Stock Out";
  partsElement("saveStockBtn").textContent =
    type === "in" ? "Record Stock In" : "Record Stock Out";
  partsElement("stockQuantity").max =
    type === "out" ? String(part.quantity) : "2147483647";
  partsError("stockFormError", "");
  stockModal.show();
}
async function saveStockMovement(event) {
  event.preventDefault();
  if (
    savingStock ||
    !partsCanEdit() ||
    !stockAction ||
    !partsElement("stockForm").reportValidity()
  )
    return;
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
  // Prevent reopening/editing another request while this stock action is pending.
  partsElement("stockQuantity").disabled = true;
  partsElement("stockReason").disabled = true;
  try {
    await partsApi(
      "../api/parts.php?action=movement",
      partsWriteOptions("POST", payload),
    );
    savingStock = false;
    stockModal.hide();
    stockAction = null;
    partsMessage(
      action.type === "in"
        ? "Stock received and recorded."
        : "Stock issued and recorded.",
    );
    await loadParts();
  } catch (error) {
    partsError(
      "stockFormError",
      partsFailure(error) +
        (error.status
          ? ""
          : " Retry the same entry to avoid recording it twice."),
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
    partsElement("historyPageInfo").textContent =
      `Page ${data.page} of ${data.total_pages}`;
    partsElement("historyPreviousBtn").disabled = data.page <= 1;
    partsElement("historyNextBtn").disabled = data.page >= data.total_pages;
    const labels = { opening: "Opening", in: "Stock In", out: "Stock Out" };
    partsElement("historyTableBody").innerHTML = data.movements.length
      ? data.movements
          .map(
            (movement) => `<tr>
            <td>${partHtml(movement.created_at)}</td><td>${labels[movement.movement_type] || "—"}</td>
            <td>${movement.movement_type === "out" ? "−" : "+"}${Number(movement.quantity).toLocaleString()}</td>
            <td>${Number(movement.balance_before).toLocaleString()} → ${Number(movement.balance_after).toLocaleString()}</td>
            <td class="parts-notes">${partHtml(movement.reason)}</td><td>${partHtml(movement.performed_by_name)}</td>
        </tr>`,
          )
          .join("")
      : '<tr><td colspan="6" class="text-center text-muted py-4">No stock movements recorded yet.</td></tr>';
  } catch (error) {
    if (sequence !== historyRequestSequence) return;
    partsError("historyError", partsFailure(error));
    partsElement("historyPageInfo").textContent = "";
    partsElement("historyTableBody").innerHTML = "";
  }
}
