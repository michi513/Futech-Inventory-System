// ============================================================
// DASHBOARD LOGIC (Models table + stats)
// Units and Repairs now live on their own standalone pages.
// ============================================================

let currentUser = null;
let modelModal;

document.addEventListener("DOMContentLoaded", async () => {
  modelModal = new bootstrap.Modal(document.getElementById("modelModal"));

  const loggedIn = await checkAuth();
  if (!loggedIn) {
    const next =
      (window.location.pathname.split("/").pop() || "screen_types.html") +
      window.location.search;
    window.location.href = `login.html?next=${encodeURIComponent(next)}`;
    return;
  }

  mountShell("screen_types", currentUser);

  // Viewers get read-only access — hide the Add button entirely
  if (currentUser.role === "viewer") {
    document.getElementById("addModelBtn").classList.add("d-none");
  }

  await loadLookups();
  await loadModels();

  document.getElementById("logoutBtn").addEventListener("click", logout);
  document
    .getElementById("addModelBtn")
    .addEventListener("click", openAddModal);
  document.getElementById("saveModelBtn").addEventListener("click", saveModel);
  document.getElementById("searchInput").addEventListener(
    "input",
    debounce(() => loadModels(), 350),
  );
});

// ------------------------------------------------------------
// AUTH
// ------------------------------------------------------------
async function checkAuth() {
  try {
    const res = await fetch("../api/auth.php?action=me");
    const data = await res.json();
    if (data.success) {
      currentUser = data.user;
      return true;
    }
    return false;
  } catch (e) {
    return false;
  }
}

async function logout() {
  await fetch("../api/auth.php?action=logout", { method: "POST" });
  window.location.href = "login.html";
}

// ------------------------------------------------------------
// LOAD LOOKUPS (operating systems, categories) into dropdowns
// ------------------------------------------------------------
async function loadLookups() {
  const osSelect = document.getElementById("osId");
  const categorySelect = document.getElementById("categoryId");

  const [osRes, categoriesRes] = await Promise.all([
    fetch("../api/lookups.php?type=operating_systems").then((r) => r.json()),
    fetch("../api/lookups.php?type=categories").then((r) => r.json()),
  ]);

  if (osRes.success) {
    osRes.items.forEach((o) => {
      osSelect.innerHTML += `<option value="${o.id}">${escapeHtml(o.name)}</option>`;
    });
  }
  if (categoriesRes.success) {
    categoriesRes.items.forEach((c) => {
      categorySelect.innerHTML += `<option value="${c.id}">${escapeHtml(c.name)}</option>`;
    });
  }
}

// ------------------------------------------------------------
// LOAD MODELS + STATS
// ------------------------------------------------------------
async function loadModels() {
  const search = document.getElementById("searchInput").value.trim();
  const url =
    "../api/models.php" +
    (search ? `?search=${encodeURIComponent(search)}` : "");

  const res = await fetch(url);
  const data = await res.json();

  if (!data.success) {
    alert("Failed to load inventory: " + data.error);
    return;
  }

  renderStats(data.stats);
  renderModelsTable(data.models);
}

function renderStats(stats) {}

function renderModelsTable(models) {
  const tbody = document.getElementById("modelsTableBody");

  if (models.length === 0) {
    tbody.innerHTML = `<tr><td colspan="13" class="text-center text-muted py-4">No screen types yet. Click "Add Screen Type" to create your first one.</td></tr>`;
    return;
  }

  const touchLabels = { touch: "Touch", non_touch: "Non-touch" };
  const orientationLabels = {
    landscape: "Landscape",
    portrait: "Portrait",
    both: "Both",
  };
  const ioLabels = { indoor: "Indoor", outdoor: "Outdoor", both: "Both" };

  const canEdit = currentUser.role === "admin" || currentUser.role === "staff";
  const canDelete = currentUser.role === "admin";

  tbody.innerHTML = models
    .map(
      (m) => `
        <tr>
            <td>${escapeHtml(m.model_name)}</td>
            <td><span class="pill pill-neutral">${escapeHtml(m.resolved_prefix || "—")}</span></td>
            <td>${escapeHtml(m.os_name || "—")}</td>
            <td>${escapeHtml(m.category_name || "—")}</td>
            <td>${escapeHtml(m.screen_size || "—")}</td>
            <td>${m.screen_displays === "dual" ? "Dual" : "Single"}</td>
            <td>${touchLabels[m.touch_capability] || "—"}</td>
            <td>${orientationLabels[m.orientation] || "—"}</td>
            <td>${ioLabels[m.indoor_outdoor] || "—"}</td>
            <td>${m.total_units}</td>
            <td><span class="pill pill-success">${m.in_stock_count}</span></td>
            <td>${m.deployed_count}</td>
            <td class="text-end">
                <a href="units.html?model_id=${m.id}" class="btn btn-sm btn-outline-primary">Units</a>
                ${canEdit ? `<button class="btn btn-sm btn-outline-secondary" onclick="openEditModal(${m.id})">Edit</button>` : ""}
                ${canDelete ? `<button class="btn btn-sm btn-outline-danger" onclick="deleteModel(${m.id})">Delete</button>` : ""}
            </td>
        </tr>
    `,
    )
    .join("");
}

// ------------------------------------------------------------
// ADD / EDIT MODAL
// ------------------------------------------------------------
function openAddModal() {
  document.getElementById("modelModalTitle").textContent = "Add Screen Type";
  document.getElementById("modelForm").reset();
  document.getElementById("modelId").value = "";
  document.getElementById("modalError").classList.add("d-none");
  modelModal.show();
}

async function openEditModal(id) {
  const res = await fetch(`../api/models.php?id=${id}`);
  const data = await res.json();

  if (!data.success) {
    alert("Failed to load screen type details.");
    return;
  }

  const m = data.model;
  document.getElementById("modelModalTitle").textContent = "Edit Screen Type";
  document.getElementById("modalError").classList.add("d-none");
  document.getElementById("modelId").value = m.id;
  document.getElementById("modelName").value = m.model_name;
  document.getElementById("serialPrefix").value = m.serial_prefix || "";
  document.getElementById("osId").value = m.os_id || "";
  document.getElementById("categoryId").value = m.category_id || "";
  document.getElementById("screenSize").value = m.screen_size || "";
  document.getElementById("screenDisplays").value =
    m.screen_displays || "single";
  document.getElementById("touchCapability").value =
    m.touch_capability || "non_touch";
  document.getElementById("orientation").value = m.orientation || "landscape";
  document.getElementById("indoorOutdoor").value = m.indoor_outdoor || "indoor";
  document.getElementById("reorderLevel").value = m.reorder_level || 0;
  document.getElementById("notes").value = m.notes || "";

  modelModal.show();
}

async function saveModel() {
  const id = document.getElementById("modelId").value;
  const errorBox = document.getElementById("modalError");
  errorBox.classList.add("d-none");
  if (!document.getElementById("modelForm").reportValidity()) return;

  const payload = {
    model_name: document.getElementById("modelName").value.trim(),
    serial_prefix:
      document.getElementById("serialPrefix").value.trim().toUpperCase() ||
      null,
    os_id: document.getElementById("osId").value || null,
    category_id: document.getElementById("categoryId").value || null,
    screen_size: document.getElementById("screenSize").value.trim(),
    screen_displays: document.getElementById("screenDisplays").value,
    touch_capability: document.getElementById("touchCapability").value,
    orientation: document.getElementById("orientation").value,
    indoor_outdoor: document.getElementById("indoorOutdoor").value,
    reorder_level: parseInt(document.getElementById("reorderLevel").value) || 0,
    notes: document.getElementById("notes").value.trim(),
  };

  if (!payload.model_name) {
    errorBox.textContent = "Screen Type is required.";
    errorBox.classList.remove("d-none");
    return;
  }

  const isEdit = !!id;
  if (isEdit) payload.id = id;

  const res = await fetch("../api/models.php", {
    method: isEdit ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();

  if (data.success) {
    modelModal.hide();
    await loadModels();
  } else {
    errorBox.textContent = data.error || "Something went wrong.";
    errorBox.classList.remove("d-none");
  }
}

async function deleteModel(id) {
  if (!confirm("Are you sure you want to delete this screen type?")) return;

  const res = await fetch(`../api/models.php?id=${id}`, { method: "DELETE" });
  const data = await res.json();

  if (data.success) {
    await loadModels();
  } else {
    alert(data.error || "Failed to delete.");
  }
}

// ------------------------------------------------------------
// UTILITIES
// ------------------------------------------------------------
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
