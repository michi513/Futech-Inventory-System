"use strict";

let currentUser = null;
let itemModal = null;
let currentTab = "operating_systems";
let loadedItems = [];

const notify = (msg, danger = false) => {
  if (window.Futech?.notify) window.Futech.notify(msg, danger);
};

const TAB_CONFIG = {
  operating_systems: {
    endpoint: "../api/lookups.php?type=operating_systems",
    singular: "Operating System",
    columns: ["Name"],
    fields: (item) => [item.name],
  },
  categories: {
    endpoint: "../api/lookups.php?type=categories",
    singular: "Category",
    columns: ["Name"],
    fields: (item) => [item.name],
  },
  features: {
    endpoint: "../api/lookups.php?type=features",
    singular: "Feature",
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

  if (currentUser.role !== "admin") {
    window.location.href = "index.html";
    return;
  }

  mountShell("settings", currentUser);

  document.getElementById("logoutBtn").addEventListener("click", logout);
  document.getElementById("addItemBtn").addEventListener("click", openAddModal);
  document.getElementById("saveItemBtn").addEventListener("click", saveItem);
  document.getElementById("itemForm").addEventListener("submit", (e) => {
    e.preventDefault();
    saveItem();
  });

  document.querySelectorAll("#settingsTabs .nav-link").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.getElementById("settingsTableBody").addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-edit-id]");
    if (editBtn) {
      const target = loadedItems.find(
        (item) => Number(item.id) === Number(editBtn.dataset.editId),
      );
      if (target) openEditModal(target);
      return;
    }
    const delBtn = e.target.closest("[data-delete-id]");
    if (delBtn) {
      deleteItem(Number(delBtn.dataset.deleteId));
    }
  });

  document.getElementById("addItemBtn").textContent =
    `Add ${TAB_CONFIG[currentTab].singular}`;
  await loadTab();
});

async function checkAuth() {
  try {
    const res = await fetch("../api/auth.php?action=me");
    const data = await res.json();
    if (data.success) {
      currentUser = data.user;
      return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}

async function logout() {
  await fetch("../api/auth.php?action=logout", { method: "POST" }).catch(() => {});
  window.location.href = "login.html";
}

function switchTab(tab) {
  if (!TAB_CONFIG[tab]) return;
  currentTab = tab;
  document.getElementById("addItemBtn").textContent =
    `Add ${TAB_CONFIG[tab].singular}`;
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
    config.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join("") +
    '<th class="text-end">Actions</th>';
  tbody.innerHTML = `<tr><td colspan="${config.columns.length + 1}" class="text-center text-muted py-4">Loading...</td></tr>`;

  const res = await fetch(config.endpoint);
  const data = await res.json();
  if (!data.success) {
    tbody.innerHTML = `<tr><td colspan="${config.columns.length + 1}" class="text-center text-danger py-4">Failed to load items.</td></tr>`;
    return;
  }

  loadedItems = data.items || [];
  if (loadedItems.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${config.columns.length + 1}" class="text-center text-muted py-4">No entries yet. Click Add ${escapeHtml(config.singular)} to create one.</td></tr>`;
    return;
  }

  tbody.innerHTML = loadedItems
    .map(
      (item) => `
      <tr>
        ${config
          .fields(item)
          .map((f) => `<td>${escapeHtml(String(f))}</td>`)
          .join("")}
        <td class="text-end">
          <div class="d-inline-flex gap-1">
            <button type="button" class="btn btn-sm btn-outline-secondary" data-edit-id="${Number(item.id)}">Edit</button>
            <button type="button" class="btn btn-sm btn-outline-danger" data-delete-id="${Number(item.id)}">Delete</button>
          </div>
        </td>
      </tr>`,
    )
    .join("");
}

function openAddModal() {
  document.getElementById("itemModalTitle").textContent =
    `Add ${TAB_CONFIG[currentTab].singular}`;
  document.getElementById("itemForm").reset();
  document.getElementById("itemId").value = "";
  document.getElementById("itemFormError").classList.add("d-none");
  itemModal.show();
}

function openEditModal(item) {
  document.getElementById("itemModalTitle").textContent =
    `Edit ${TAB_CONFIG[currentTab].singular}`;
  document.getElementById("itemFormError").classList.add("d-none");
  document.getElementById("itemId").value = item.id;
  document.getElementById("fieldName").value = item.name || "";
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

  const payload = { name };
  const isEdit = Boolean(id);
  if (isEdit) payload.id = Number(id);

  const res = await fetch(`../api/lookups.php?type=${currentTab}`, {
    method: isEdit ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();

  if (data.success) {
    itemModal.hide();
    await loadTab();
    notify(`${TAB_CONFIG[currentTab].singular} ${isEdit ? "updated" : "added"}.`);
  } else {
    errorBox.textContent = data.error || "Something went wrong.";
    errorBox.classList.remove("d-none");
  }
}

async function deleteItem(id) {
  const target = loadedItems.find((item) => Number(item.id) === Number(id));
  const ok = window.Futech?.confirm
    ? await window.Futech.confirm(
        `Delete ${TAB_CONFIG[currentTab].singular.toLowerCase()} "${target?.name || id}"?`,
        `Delete ${TAB_CONFIG[currentTab].singular}`,
        "Delete",
        true,
      )
    : false;
  if (!ok) return;

  const res = await fetch(`../api/lookups.php?type=${currentTab}&id=${id}`, {
    method: "DELETE",
  });
  const data = await res.json();

  if (data.success) {
    await loadTab();
    notify(`${TAB_CONFIG[currentTab].singular} deleted.`);
  } else {
    notify(data.error || "Cannot delete: entry may be in use.", true);
  }
}

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}
