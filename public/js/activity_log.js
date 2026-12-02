// ============================================================
// ACTIVITY LOG PAGE LOGIC
// ============================================================

let currentUser = null;
let currentPage = 1;
let totalPages = 1;

document.addEventListener("DOMContentLoaded", async () => {
  const loggedIn = await checkAuth();
  if (!loggedIn) {
    window.location.href = "login.html";
    return;
  }

  if (currentUser.role !== "admin") {
    alert("Only admins can access the Activity Log.");
    window.location.href = "index.html";
    return;
  }

  mountShell("activity_log", currentUser);

  document.getElementById("logoutBtn").addEventListener("click", logout);
  document.getElementById("applyFiltersBtn").addEventListener("click", () => {
    currentPage = 1;
    loadLogs();
  });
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
async function loadUserFilterOptions() {
  const res = await fetch("../api/users.php");
  const data = await res.json();
  if (!data.success) return;

  const select = document.getElementById("filterUser");
  data.users.forEach((u) => {
    select.innerHTML += `<option value="${u.id}">${escapeHtml(u.name)}</option>`;
  });
}

// ------------------------------------------------------------
async function loadLogs() {
  const from = document.getElementById("filterDateFrom").value;
  const to = document.getElementById("filterDateTo").value;
  if (from && to && from > to) {
    Futech.notify("The From date must be on or before the To date.", true);
    return;
  }
  const tbody = document.getElementById("logsTableBody");
  tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted py-4">Loading...</td></tr>`;

  const params = new URLSearchParams({
    page: currentPage,
    user_id: document.getElementById("filterUser").value,
    action_type: document.getElementById("filterActionType").value,
    date_from: document.getElementById("filterDateFrom").value,
    date_to: document.getElementById("filterDateTo").value,
  });

  const res = await fetch(`../api/activity_logs.php?${params.toString()}`);
  const data = await res.json();

  if (!data.success) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center text-danger py-4">Failed to load activity log.</td></tr>`;
    return;
  }

  totalPages = data.total_pages || 1;

  if (data.logs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted py-4">No activity found for these filters.</td></tr>`;
  } else {
    const actionColors = {
      create: "success",
      update: "info",
      delete: "danger",
      status_change: "warning",
      login: "neutral",
      logout: "neutral",
    };

    tbody.innerHTML = data.logs
      .map(
        (log) => `
            <tr>
                <td>${formatDate(log.created_at)}</td>
                <td>${escapeHtml(log.user_name || "Unknown")}</td>
                <td><span class="pill pill-${actionColors[log.action_type] || "neutral"}">${escapeHtml({ create: "Created", update: "Updated", delete: "Deleted", status_change: "Status Changed", login: "Logged In", logout: "Logged Out" }[log.action_type] || log.action_type)}</span></td>
                <td>${escapeHtml({ item_units: "Screen", item_models: "Screen Type", maintenance_logs: "Repair", parts: "Part", screen_sales: "Sale", users: "User", locations: "Location", features: "Feature", categories: "Category", operating_systems: "Operating System" }[log.target_table] || "Record")}${log.target_id ? " #" + log.target_id : ""}</td>
                <td>${escapeHtml(log.description || "—")}</td>
            </tr>
        `,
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
  return d.toLocaleString();
}

// ------------------------------------------------------------
function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}
