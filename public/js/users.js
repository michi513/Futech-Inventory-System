"use strict";

let currentUser = null;
let userModal = null;
let loadedUsers = [];

const notify = (msg, danger = false) => {
  if (window.Futech?.notify) window.Futech.notify(msg, danger);
};

document.addEventListener("DOMContentLoaded", async () => {
  userModal = new bootstrap.Modal(document.getElementById("userModal"));

  const loggedIn = await checkAuth();
  if (!loggedIn) {
    window.location.href = "login.html";
    return;
  }

  if (currentUser.role !== "admin") {
    window.location.href = "index.html";
    return;
  }

  mountShell("users", currentUser);

  document.getElementById("logoutBtn").addEventListener("click", logout);
  document.getElementById("addUserBtn").addEventListener("click", openAddModal);
  document.getElementById("saveUserBtn").addEventListener("click", saveUser);
  document.getElementById("userForm").addEventListener("submit", (e) => {
    e.preventDefault();
    saveUser();
  });

  document.getElementById("usersTableBody").addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-edit-user]");
    if (editBtn) {
      const target = loadedUsers.find((u) => String(u.id) === String(editBtn.dataset.editUser));
      if (target) openEditModal(target);
      return;
    }
    const resetBtn = e.target.closest("[data-reset-user]");
    if (resetBtn) {
      resetPassword(resetBtn.dataset.resetUser);
      return;
    }
    const delBtn = e.target.closest("[data-delete-user]");
    if (delBtn) {
      deleteUser(delBtn.dataset.deleteUser);
    }
  });

  await loadUsers();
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

async function loadUsers() {
  const tbody = document.getElementById("usersTableBody");
  const res = await fetch("../api/users.php");
  const data = await res.json();

  if (!data.success) {
    tbody.innerHTML =
      '<tr><td colspan="6" class="text-center text-danger py-4">Failed to load users.</td></tr>';
    return;
  }

  loadedUsers = data.users || [];
  const roleLabels = { admin: "Admin", staff: "Staff", viewer: "Viewer" };

  tbody.innerHTML = loadedUsers
    .map(
      (u) => `
      <tr>
        <td>${escapeHtml(u.name)} ${String(u.id) === String(currentUser.id) ? '<span class="pill pill-neutral">You</span>' : ""}</td>
        <td>${escapeHtml(u.email)}</td>
        <td><span class="pill pill-info">${roleLabels[u.role] || escapeHtml(u.role)}</span></td>
        <td>${u.status === "active" ? '<span class="pill pill-success">Active</span>' : '<span class="pill pill-neutral">Inactive</span>'}</td>
        <td>${u.created_at ? escapeHtml(String(u.created_at).slice(0, 10)) : "—"}</td>
        <td class="text-end">
          <div class="d-inline-flex gap-1">
            <button type="button" class="btn btn-sm btn-outline-secondary" data-edit-user="${escapeHtml(String(u.id))}">Edit</button>
            <button type="button" class="btn btn-sm btn-outline-warning" data-reset-user="${escapeHtml(String(u.id))}">Reset Password</button>
            ${String(u.id) !== String(currentUser.id) ? `<button type="button" class="btn btn-sm btn-outline-danger" data-delete-user="${escapeHtml(String(u.id))}">Delete</button>` : ""}
          </div>
        </td>
      </tr>`,
    )
    .join("");
}

function openAddModal() {
  document.getElementById("userModalTitle").textContent = "Add User";
  document.getElementById("userForm").reset();
  document.getElementById("userId").value = "";
  document.getElementById("userFormError").classList.add("d-none");
  document.getElementById("statusGroup").classList.add("d-none");
  document.getElementById("addUserNote").classList.remove("d-none");
  userModal.show();
}

function openEditModal(userObj) {
  document.getElementById("userModalTitle").textContent = "Edit User";
  document.getElementById("userFormError").classList.add("d-none");
  document.getElementById("userId").value = userObj.id;
  document.getElementById("userName").value = userObj.name;
  document.getElementById("userEmail").value = userObj.email;
  document.getElementById("userRole").value = userObj.role;
  document.getElementById("userStatus").value = userObj.status;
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

  const isEdit = Boolean(id);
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
    } else {
      notify(isEdit ? "User updated." : "User created.");
    }
  } else {
    errorBox.textContent = data.error || "Something went wrong.";
    errorBox.classList.remove("d-none");
  }
}

async function resetPassword(id) {
  const ok = window.Futech?.confirm
    ? await window.Futech.confirm(
        "Generate a new temporary password for this user? Their old password will stop working immediately.",
        "Reset User Password",
        "Reset Password",
        true,
      )
    : false;
  if (!ok) return;

  const res = await fetch("../api/users.php?action=reset_password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
  const data = await res.json();

  if (data.success) {
    showTempPassword(null, data.temp_password, "reset");
  } else {
    notify(data.error || "Failed to reset password.", true);
  }
}

function showTempPassword(email, tempPassword, mode) {
  const alertBox = document.getElementById("tempPasswordAlert");
  const label = mode === "created" ? "New account created" : "Password reset";
  alertBox.innerHTML = `
    <strong>${label}.</strong> Temporary password: <code>${escapeHtml(tempPassword)}</code>
    — share this once with the user${email ? ` (${escapeHtml(email)})` : ""}. They will be prompted to set a new password upon signing in.`;
  alertBox.classList.remove("d-none");
  alertBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function deleteUser(id) {
  const target = loadedUsers.find((u) => String(u.id) === String(id));
  const ok = window.Futech?.confirm
    ? await window.Futech.confirm(
        `Delete user "${target?.name || target?.email || id}"? This cannot be undone.`,
        "Delete User",
        "Delete",
        true,
      )
    : false;
  if (!ok) return;

  const res = await fetch(`../api/users.php?id=${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  const data = await res.json();

  if (data.success) {
    await loadUsers();
    notify("User deleted.");
  } else {
    notify(data.error || "Failed to delete user.", true);
  }
}

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}
