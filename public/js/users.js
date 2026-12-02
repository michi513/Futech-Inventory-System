// ============================================================
// USER MANAGEMENT PAGE LOGIC
// ============================================================

let currentUser = null;
let userModal;

document.addEventListener("DOMContentLoaded", async () => {
  userModal = new bootstrap.Modal(document.getElementById("userModal"));

  const loggedIn = await checkAuth();
  if (!loggedIn) {
    window.location.href = "login.html";
    return;
  }

  if (currentUser.role !== "admin") {
    alert("Only admins can access User Management.");
    window.location.href = "index.html";
    return;
  }

  mountShell("users", currentUser);

  document.getElementById("logoutBtn").addEventListener("click", logout);
  document.getElementById("addUserBtn").addEventListener("click", openAddModal);
  document.getElementById("saveUserBtn").addEventListener("click", saveUser);

  await loadUsers();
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
async function loadUsers() {
  const tbody = document.getElementById("usersTableBody");
  const res = await fetch("../api/users.php");
  const data = await res.json();

  if (!data.success) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center text-danger py-4">Failed to load users.</td></tr>`;
    return;
  }

  const roleLabels = { admin: "Admin", staff: "Staff", viewer: "Viewer" };

  tbody.innerHTML = data.users
    .map(
      (u) => `
        <tr>
            <td>${escapeHtml(u.name)} ${u.id == currentUser.id ? '<span class="pill pill-neutral">You</span>' : ""}</td>
            <td>${escapeHtml(u.email)}</td>
            <td><span class="pill pill-info">${roleLabels[u.role] || u.role}</span></td>
            <td>${u.status === "active" ? '<span class="pill pill-success">Active</span>' : '<span class="pill pill-neutral">Inactive</span>'}</td>
            <td>${u.created_at ? String(u.created_at).slice(0, 10) : "—"}</td>
            <td class="text-end">
                <button class="btn btn-sm btn-outline-secondary" data-edit-user="${escapeHtml(String(u.id))}">Edit</button>
                <button class="btn btn-sm btn-outline-warning" data-reset-user="${escapeHtml(String(u.id))}">Reset Password</button>
                ${String(u.id) !== String(currentUser.id) ? `<button class="btn btn-sm btn-outline-danger" data-delete-user="${escapeHtml(String(u.id))}">Delete</button>` : ""}
            </td>
        </tr>
    `,
    )
    .join("");
  tbody.querySelectorAll("[data-edit-user]").forEach((button) => {
    button.addEventListener("click", () =>
      openEditModal(
        data.users.find(
          (user) => String(user.id) === String(button.dataset.editUser),
        ),
      ),
    );
  });
  tbody.querySelectorAll("[data-reset-user]").forEach((button) => {
    button.addEventListener("click", () =>
      resetPassword(button.dataset.resetUser),
    );
  });
  tbody.querySelectorAll("[data-delete-user]").forEach((button) => {
    button.addEventListener("click", () =>
      deleteUser(button.dataset.deleteUser),
    );
  });
}

// ------------------------------------------------------------
function openAddModal() {
  document.getElementById("userModalTitle").textContent = "Add User";
  document.getElementById("userForm").reset();
  document.getElementById("userId").value = "";
  document.getElementById("userFormError").classList.add("d-none");
  document.getElementById("statusGroup").classList.add("d-none");
  document.getElementById("addUserNote").classList.remove("d-none");
  userModal.show();
}

function openEditModal(user) {
  document.getElementById("userModalTitle").textContent = "Edit User";
  document.getElementById("userFormError").classList.add("d-none");
  document.getElementById("userId").value = user.id;
  document.getElementById("userName").value = user.name;
  document.getElementById("userEmail").value = user.email;
  document.getElementById("userRole").value = user.role;
  document.getElementById("userStatus").value = user.status;
  document.getElementById("statusGroup").classList.remove("d-none");
  document.getElementById("addUserNote").classList.add("d-none");
  userModal.show();
}

async function saveUser() {
  if (!document.getElementById("userForm").reportValidity()) return;
  const id = document.getElementById("userId").value;
  const errorBox = document.getElementById("userFormError");
  errorBox.classList.add("d-none");

  const payload = {
    name: document.getElementById("userName").value.trim(),
    email: document.getElementById("userEmail").value.trim(),
    role: document.getElementById("userRole").value,
    status: document.getElementById("userStatus").value,
  };

  if (!payload.name || !payload.email) {
    errorBox.textContent = "Name and email are required.";
    errorBox.classList.remove("d-none");
    return;
  }

  const isEdit = !!id;
  if (isEdit) payload.id = id;

  const res = await fetch("../api/users.php", {
    method: isEdit ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();

  if (data.success) {
    userModal.hide();
    await loadUsers();

    if (!isEdit && data.temp_password) {
      showTempPassword(payload.email, data.temp_password, "created");
    }
  } else {
    errorBox.textContent = data.error || "Something went wrong.";
    errorBox.classList.remove("d-none");
  }
}

async function resetPassword(id) {
  if (
    !confirm(
      "Generate a new temporary password for this user? Their old password will stop working.",
    )
  )
    return;

  const res = await fetch("../api/users.php?action=reset_password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
  const data = await res.json();

  if (data.success) {
    showTempPassword(null, data.temp_password, "reset");
  } else {
    alert(data.error || "Failed to reset password.");
  }
}

function showTempPassword(email, tempPassword, mode) {
  const alertBox = document.getElementById("tempPasswordAlert");
  const label = mode === "created" ? "New account created" : "Password reset";
  alertBox.innerHTML = `
        <strong>${label}.</strong> Temporary password: <code>${escapeHtml(tempPassword)}</code>
        — share this with the user now. It won't be shown again.
    `;
  alertBox.classList.remove("d-none");
  alertBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function deleteUser(id) {
  if (
    !confirm(
      "Are you sure you want to delete this user? This cannot be undone.",
    )
  )
    return;

  const res = await fetch(`../api/users.php?id=${encodeURIComponent(id)}`, { method: "DELETE" });
  const data = await res.json();

  if (data.success) {
    await loadUsers();
  } else {
    alert(data.error || "Failed to delete user.");
  }
}

// ------------------------------------------------------------
function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}
