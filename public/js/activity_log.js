"use strict";

let currentUser = null;
let currentPage = 1;
let totalPages = 1;

const actionLabels = {
  create: "Created",
  update: "Updated",
  delete: "Deleted",
  status_change: "Status Changed",
  login: "Logged In",
  logout: "Logged Out",
};

const actionColors = {
  create: "success",
  update: "info",
  delete: "danger",
  status_change: "warning",
  login: "neutral",
  logout: "neutral",
};

const tableLabels = {
  item_units: "Screen",
  item_models: "Screen Type",
  maintenance_logs: "Repair",
  screen_rentals: "Rental",
  screen_sales: "Sale",
  parts: "Part",
  locations: "Location",
  features: "Feature",
  categories: "Category",
  operating_systems: "Operating System",
  entity_attachments: "Attachment",
  users: "User",
};

document.addEventListener("DOMContentLoaded", async () => {
  const loggedIn = await checkAuth();
  if (!loggedIn) {
    window.location.href = "login.html";
    return;
  }

  if (currentUser.role !== "admin") {
    window.location.href = "index.html";
    return;
  }

  mountShell("activity_log", currentUser);

  document.getElementById("logoutBtn").addEventListener("click", logout);
  document.getElementById("applyFiltersBtn").addEventListener("click", () => {
    currentPage = 1;
    loadLogs();
  });
  document.getElementById("exportLogsCsvBtn").addEventListener("click", exportLogsCsv);
  document.getElementById("prevPageBtn").addEventListener("click", () => {
    if (currentPage > 1) {
      currentPage--;
      loadLogs();
    }
  });
  document.getElementById("nextPageBtn").addEventListener("click", () => {
    if (currentPage < totalPages) {
      currentPage++;
      loadLogs();
    }
  });

  await loadUserFilterOptions();
  await loadLogs();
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

async function loadUserFilterOptions() {
  const res = await fetch("../api/users.php");
  const data = await res.json();
  if (!data.success) return;

  const select = document.getElementById("filterUser");
  (data.users || []).forEach((u) => {
    const opt = document.createElement("option");
    opt.value = u.id;
    opt.textContent = u.name;
    select.appendChild(opt);
  });
}

function buildFilterParams(perPage = 30, pageOverride = null) {
  const from = document.getElementById("filterDateFrom").value;
  const to = document.getElementById("filterDateTo").value;
  if (from && to && from > to) {
    window.Futech?.notify?.("The From date must be on or before the To date.", true);
    return null;
  }
  return new URLSearchParams({
    page: String(pageOverride || currentPage),
    per_page: String(perPage),
    user_id: document.getElementById("filterUser").value,
    action_type: document.getElementById("filterActionType").value,
    date_from: from,
    date_to: to,
  });
}

async function exportLogsCsv() {
  const params = buildFilterParams(1000, 1);
  if (!params) return;
  const res = await fetch(`../api/activity_logs.php?${params.toString()}`);
  const data = await res.json();
  if (!data.success) {
    window.Futech?.notify?.(data.error || "Unable to export logs.", true);
    return;
  }
  window.TableTools.exportCsv(
    `activity-log-${new Date().toISOString().slice(0, 10)}.csv`,
    [
      { label: "Date/Time", key: "created_at" },
      { label: "User", key: "user_name" },
      { label: "Action", value: (r) => actionLabels[r.action_type] || r.action_type },
      { label: "Record Type", value: (r) => tableLabels[r.target_table] || r.target_table },
      { label: "Record ID", key: "target_id" },
      { label: "Description", key: "description" },
    ],
    data.logs || [],
  );
}

async function loadLogs() {
  const params = buildFilterParams(30);
  if (!params) return;

  const tbody = document.getElementById("logsTableBody");
  tbody.innerHTML =
    '<tr><td colspan="5" class="text-center text-muted py-4">Loading...</td></tr>';

  const res = await fetch(`../api/activity_logs.php?${params.toString()}`);
  const data = await res.json();

  if (!data.success) {
    tbody.innerHTML =
      '<tr><td colspan="5" class="text-center text-danger py-4">Failed to load activity log.</td></tr>';
    return;
  }

  totalPages = data.total_pages || 1;
  const rows = data.logs || [];

  if (rows.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="5" class="text-center text-muted py-4">No activity found for these filters.</td></tr>';
  } else {
    tbody.innerHTML = rows
      .map(
        (log) => `
        <tr>
          <td>${formatDate(log.created_at)}</td>
          <td>${escapeHtml(log.user_name || "Unknown")}</td>
          <td><span class="pill pill-${actionColors[log.action_type] || "neutral"}">${escapeHtml(actionLabels[log.action_type] || log.action_type)}</span></td>
          <td>${escapeHtml(tableLabels[log.target_table] || "Record")}${log.target_id ? " #" + escapeHtml(String(log.target_id)) : ""}</td>
          <td>${escapeHtml(log.description || "—")}</td>
        </tr>`,
      )
      .join("");
  }

  document.getElementById("resultsSummary").textContent =
    `${data.total} entries · Page ${data.page} of ${Math.max(1, data.total_pages)}`;
  document.getElementById("prevPageBtn").disabled = currentPage <= 1;
  document.getElementById("nextPageBtn").disabled = currentPage >= totalPages;
}

function formatDate(dateStr) {
  if (!dateStr) return "—";
  const d = new Date(dateStr.replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? String(dateStr) : d.toLocaleString();
}

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}
