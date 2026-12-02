// ============================================================
// SETTINGS PAGE LOGIC
// Manages: Locations, Operating Systems, Categories, Features
// ============================================================

let currentUser = null;
let itemModal;
let currentTab = "locations";

const TAB_CONFIG = {
  locations: {
    endpoint: "../api/locations.php",
    columns: ["Name", "Type", "Address"],
    fields: (item) => [item.name, formatType(item.type), item.address || "—"],
  },
  operating_systems: {
    endpoint: "../api/lookups.php?type=operating_systems",
    columns: ["Name"],
    fields: (item) => [item.name],
  },
  categories: {
    endpoint: "../api/lookups.php?type=categories",
    columns: ["Name"],
    fields: (item) => [item.name],
  },
  features: {
    endpoint: "../api/lookups.php?type=features",
    columns: ["Name"],
    fields: (item) => [item.name],
  },
};

document.addEventListener("DOMContentLoaded", async () => {
  itemModal = new bootstrap.Modal(document.getElementById("itemModal"));

  const loggedIn = await checkAuth();
  if (!loggedIn) {
    window.location.href = "login.html";
    return;
  }

  // Settings is admin-only — redirect anyone else back to the dashboard
  if (currentUser.role !== "admin") {
    alert("Only admins can access Settings.");
    window.location.href = "index.html";
    return;
  }

  mountShell("settings", currentUser);

  document.getElementById("logoutBtn").addEventListener("click", logout);
  document.getElementById("addItemBtn").addEventListener("click", openAddModal);
  document.getElementById("saveItemBtn").addEventListener("click", saveItem);

  document.querySelectorAll("#settingsTabs .nav-link").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.getElementById("addItemBtn").textContent = "Add Location";
  await loadTab();
});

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
function switchTab(tab) {
  currentTab = tab;
  document.getElementById("addItemBtn").textContent =
    "Add " +
    {
      locations: "Location",
      operating_systems: "Operating System",
      categories: "Category",
      features: "Feature",
    }[tab];
  document.querySelectorAll("#settingsTabs .nav-link").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  });
  loadTab();
}

async function loadTab() {
  const config = TAB_CONFIG[currentTab];
  const thead = document.getElementById("settingsTableHead");
  const tbody = document.getElementById("settingsTableBody");

  thead.innerHTML =
    config.columns.map((c) => `<th>${c}</th>`).join("") + "<th></th>";
  tbody.innerHTML = `<tr><td colspan="${config.columns.length + 1}" class="text-center text-muted py-4">Loading...</td></tr>`;

  const res = await fetch(config.endpoint);
  const data = await res.json();

  const items = data.items || [];

  if (items.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${config.columns.length + 1}" class="text-center text-muted py-4">No entries yet. Click "+ Add" to create one.</td></tr>`;
    return;
  }

  tbody.innerHTML = items
    .map(
      (item) => `
        <tr>
            ${config
              .fields(item)
              .map((f) => `<td>${escapeHtml(String(f))}</td>`)
              .join("")}
            <td class="text-end">
                <button class="btn btn-sm btn-outline-secondary" data-edit-id="${Number(item.id)}">Edit</button>
                <button class="btn btn-sm btn-outline-danger" onclick="deleteItem(${item.id})">Delete</button>
            </td>
        </tr>
    `,
    )
    .join("");
  tbody.querySelectorAll("[data-edit-id]").forEach((button) => {
    button.addEventListener("click", () =>
      openEditModal(
        items.find((item) => Number(item.id) === Number(button.dataset.editId)),
      ),
    );
  });
}

function formatType(type) {
  const labels = {
    warehouse: "Warehouse",
    branch: "Branch",
    client_site: "Client Site",
    other: "Other",
  };
  return labels[type] || type;
}

// ------------------------------------------------------------
// ADD / EDIT MODAL
// ------------------------------------------------------------
function setFieldVisibility() {
  document
    .querySelectorAll(".field-location")
    .forEach((el) => el.classList.add("d-none"));

  if (currentTab === "locations") {
    document
      .querySelectorAll(".field-location")
      .forEach((el) => el.classList.remove("d-none"));
  }
}

function openAddModal() {
  const labels = {
    locations: "Location",
    operating_systems: "Operating System",
    categories: "Category",
    features: "Feature",
  };
  document.getElementById("itemModalTitle").textContent =
    `Add ${labels[currentTab]}`;
  document.getElementById("itemForm").reset();
  document.getElementById("itemId").value = "";
  document.getElementById("itemFormError").classList.add("d-none");
  setFieldVisibility();
  itemModal.show();
}

function openEditModal(item) {
  const labels = {
    locations: "Location",
    operating_systems: "Operating System",
    categories: "Category",
    features: "Feature",
  };
  document.getElementById("itemModalTitle").textContent =
    `Edit ${labels[currentTab]}`;
  document.getElementById("itemFormError").classList.add("d-none");
  document.getElementById("itemId").value = item.id;
  document.getElementById("fieldName").value = item.name || "";
  document.getElementById("fieldType").value = item.type || "warehouse";
  document.getElementById("fieldAddress").value = item.address || "";
  setFieldVisibility();
  itemModal.show();
}

async function saveItem() {
  const id = document.getElementById("itemId").value;
  const errorBox = document.getElementById("itemFormError");
  errorBox.classList.add("d-none");

  const name = document.getElementById("fieldName").value.trim();
  if (!name) {
    errorBox.textContent = "Name is required.";
    errorBox.classList.remove("d-none");
    return;
  }

  let payload = { name };
  let endpoint = TAB_CONFIG[currentTab].endpoint.split("?")[0]; // strip ?type=... for POST/PUT base

  if (currentTab === "locations") {
    payload.type = document.getElementById("fieldType").value;
    payload.address = document.getElementById("fieldAddress").value.trim();
  } else {
    // operating_systems / categories use the generic lookups endpoint
    endpoint = `../api/lookups.php?type=${currentTab}`;
  }

  const isEdit = !!id;
  if (isEdit) payload.id = id;

  const res = await fetch(endpoint, {
    method: isEdit ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();

  if (data.success) {
    itemModal.hide();
    await loadTab();
  } else {
    errorBox.textContent = data.error || "Something went wrong.";
    errorBox.classList.remove("d-none");
  }
}

async function deleteItem(id) {
  if (!confirm("Are you sure you want to delete this entry?")) return;

  let endpoint;
  if (currentTab === "locations") endpoint = `../api/locations.php?id=${id}`;
  else endpoint = `../api/lookups.php?type=${currentTab}&id=${id}`;

  const res = await fetch(endpoint, { method: "DELETE" });
  const data = await res.json();

  if (data.success) {
    await loadTab();
  } else {
    alert(data.error || "Failed to delete.");
  }
}

// ------------------------------------------------------------
function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}
