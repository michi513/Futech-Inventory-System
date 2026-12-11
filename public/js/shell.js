"use strict";
// Shared shell navigation, notification bell + dismissible alerts, My Profile modal, quick-scan, confirm dialog, and request guards.
(function () {
  const baseFetch = window.fetch.bind(window);
  let writesInProgress = 0;
  let savedButtonStates = [];
  let currentShellUser = null;
  let lastAlertsData = null;

  function esc(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function feedback(message, danger = false) {
    let box = document.getElementById("appFeedback");
    if (!box) {
      const host = document.querySelector(".main-content");
      if (!host) return;
      box = document.createElement("div");
      box.id = "appFeedback";
      box.setAttribute("role", "status");
      box.setAttribute("aria-live", "polite");
      host.prepend(box);
    }
    if (!box.dataset.dismissBound) {
      box.dataset.dismissBound = "1";
      box.addEventListener("click", (e) => {
        if (e.target.closest("button:not(.btn-close), a")) return;
        box.className = "d-none";
        box.innerHTML = "";
      });
    }
    box.className = "alert alert-dismissible " + (danger ? "alert-danger" : "alert-success");
    box.innerHTML = "";
    const msgSpan = document.createElement("span");
    msgSpan.className = "feedback-text";
    msgSpan.textContent = message;
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn-close";
    closeBtn.setAttribute("aria-label", "Dismiss notification");
    box.appendChild(msgSpan);
    box.appendChild(closeBtn);
  }

  function confirmDialog(
    message,
    title = "Confirm Action",
    confirmLabel = "Confirm",
    danger = true,
  ) {
    return new Promise((resolve) => {
      if (!window.bootstrap?.Modal) {
        resolve(window.confirm(message));
        return;
      }
      let modalEl = document.getElementById("futechConfirmModal");
      if (!modalEl) {
        modalEl = document.createElement("div");
        modalEl.id = "futechConfirmModal";
        modalEl.className = "modal fade";
        modalEl.tabIndex = -1;
        modalEl.innerHTML = `
          <div class="modal-dialog modal-dialog-centered modal-sm">
            <div class="modal-content">
              <div class="modal-header">
                <h2 class="modal-title fs-6" id="futechConfirmTitle"></h2>
                <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
              </div>
              <div class="modal-body" id="futechConfirmBody"></div>
              <div class="modal-footer">
                <button type="button" class="btn btn-sm btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>
                <button type="button" class="btn btn-sm" id="futechConfirmOk"></button>
              </div>
            </div>
          </div>`;
        document.body.appendChild(modalEl);
      }

      const titleEl = modalEl.querySelector("#futechConfirmTitle");
      const bodyEl = modalEl.querySelector("#futechConfirmBody");
      const okBtn = modalEl.querySelector("#futechConfirmOk");

      titleEl.textContent = title;
      bodyEl.textContent = message;
      okBtn.textContent = confirmLabel;
      okBtn.className = `btn btn-sm ${danger ? "btn-danger" : "btn-primary"}`;

      let settled = false;
      const modal = window.bootstrap.Modal.getOrCreateInstance(modalEl);

      const onHidden = () => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      };
      modalEl.addEventListener("hidden.bs.modal", onHidden, { once: true });

      okBtn.onclick = () => {
        settled = true;
        modal.hide();
        resolve(true);
      };

      modal.show();
    });
  }

  function lockSaveButtons(lock) {
    if (lock) {
      savedButtonStates = Array.from(
        document.querySelectorAll('button[id^="save"]'),
        (button) => [button, button.disabled],
      );
      savedButtonStates.forEach(([button]) => {
        button.disabled = true;
        button.setAttribute("aria-busy", "true");
      });
    } else {
      savedButtonStates.forEach(([button, previous]) => {
        button.disabled = previous;
        button.removeAttribute("aria-busy");
      });
      savedButtonStates = [];
    }
  }

  window.fetch = async function (url, options = {}) {
    const target = new URL(
      typeof url === "string" ? url : url.url,
      window.location.href,
    );
    if (
      target.origin !== window.location.origin ||
      !target.pathname.includes("/api/")
    ) {
      return baseFetch(url, options);
    }
    const method = (
      options.method ||
      (typeof url === "object" && url.method) ||
      "GET"
    ).toUpperCase();
    const writing = !["GET", "HEAD"].includes(method);
    if (writing && writesInProgress) {
      throw new Error("A save is already in progress. Please wait.");
    }
    if (writing) {
      writesInProgress++;
      lockSaveButtons(true);
    }
    try {
      let response;
      const requestHeaders = new Headers(
        options.headers || (typeof url === "object" ? url.headers : undefined),
      );
      if (writing && window.appCsrf) {
        requestHeaders.set("X-Futech-CSRF", window.appCsrf);
      }
      try {
        response = await baseFetch(url, {
          ...options,
          headers: requestHeaders,
          cache: "no-store",
        });
      } catch (_) {
        throw new Error(
          "Connection interrupted. Your changes may not have been saved. Check the connection and try again.",
        );
      }
      if (response.status === 401) {
        const currentFile =
          window.location.pathname.split("/").pop() || "index.html";
        if (currentFile.toLowerCase() !== "login.html") {
          const next = currentFile + window.location.search;
          window.location.href = `login.html?next=${encodeURIComponent(next)}`;
        }
        throw new Error("Your session changed. Please log in again.");
      }
      let data;
      try {
        data = await response.clone().json();
      } catch (_) {
        throw new Error(
          `Unexpected server response from ${target.pathname.split("/").pop()} (HTTP ${response.status}).`,
        );
      }
      if (target.pathname.endsWith("/auth.php") && data.csrf_token) {
        window.appCsrf = data.csrf_token;
      }
      if (response.status >= 500) {
        feedback(
          data.error || "The server could not complete the request.",
          true,
        );
      }
      return response;
    } finally {
      if (writing) {
        writesInProgress--;
        lockSaveButtons(false);
      }
    }
  };

  window.addEventListener("unhandledrejection", (event) => {
    feedback(
      event.reason && event.reason.message
        ? event.reason.message
        : "Something went wrong. Please try again.",
      true,
    );
    event.preventDefault();
  });

  const NAV_ITEMS = [
    {
      section: "Workspace",
      items: [
        { key: "dashboard", label: "Dashboard", icon: "grid", href: "index.html" },
        { key: "units", label: "Units", icon: "screen", href: "units.html" },
        { key: "rentals", label: "Rentals", icon: "calendar", href: "rentals.html" },
        { key: "sales", label: "Sold Screens", icon: "bag", href: "sales.html" },
        { key: "parts", label: "Parts Available", icon: "box", href: "parts.html" },
        { key: "repairs", label: "Repairs", icon: "tool", href: "repairs.html" },
        {
          key: "screen_types",
          label: "Screen Types",
          icon: "layers",
          href: "screen_types.html",
        },
        { key: "locations", label: "Locations", icon: "pin", href: "locations.html" },
      ],
    },
    {
      section: "Administration",
      adminOnly: true,
      items: [
        { key: "users", label: "Users", icon: "users", href: "users.html" },
        {
          key: "activity_log",
          label: "Activity Log",
          icon: "clock",
          href: "activity_log.html",
        },
        { key: "settings", label: "Settings", icon: "settings", href: "settings.html" },
      ],
    },
  ];

  function navIcon(key) {
    const paths = {
      grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
      screen: "M3 4h18v13H3z M8 21h8 M12 17v4",
      calendar: "M3 5h18v16H3z M16 2v4 M8 2v4 M3 10h18",
      bag: "M5 7h14l2 14H3z M9 7V5a3 3 0 0 1 6 0v2",
      box: "M3 6l9-4 9 4v12l-9 4-9-4z M3 6l9 4 9-4 M12 10v12",
      tool: "M14 6a5 5 0 0 0-6 6L3 17a3 3 0 0 0 4 4l5-5a5 5 0 0 0 6-6l-3 3-4-4z",
      layers: "M2 7l10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5",
      pin: "M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0z M9 10a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
      users:
        "M16 21v-3a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v3 M5 6a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M17 3a4 4 0 0 1 0 8 M22 21v-3a4 4 0 0 0-3-4",
      clock: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M12 7v5l3 2",
      settings:
        "M12 3v3 M12 18v3 M3 12h3 M18 12h3 M6 6l2 2 M16 16l2 2 M6 18l2-2 M16 8l2-2 M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0",
    };
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key] || paths.screen}"/></svg>`;
  }

  function initialsFromName(name) {
    return String(name || "")
      .split(" ")
      .filter(Boolean)
      .map((part) => part[0])
      .slice(0, 2)
      .join("")
      .toUpperCase();
  }

  function ensureProfileModal() {
    let modalEl = document.getElementById("futechProfileModal");
    if (modalEl) return modalEl;

    modalEl = document.createElement("div");
    modalEl.id = "futechProfileModal";
    modalEl.className = "modal fade";
    modalEl.tabIndex = -1;
    modalEl.setAttribute("aria-labelledby", "futechProfileTitle");
    modalEl.innerHTML = `
      <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable">
        <div class="modal-content">
          <div class="modal-header">
            <div>
              <p class="eyebrow mb-1">ACCOUNT</p>
              <h2 class="modal-title fs-5" id="futechProfileTitle">My Profile</h2>
            </div>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
          </div>
          <div class="modal-body">
            <div class="profile-hero mb-4">
              <div class="user-avatar profile-hero-avatar" id="futechProfAvatar"></div>
              <div class="min-w-0 flex-grow-1">
                <div class="fw-bold fs-6 text-truncate" id="futechProfHeaderName"></div>
                <div class="small text-muted text-truncate" id="futechProfHeaderEmail"></div>
                <div class="d-flex align-items-center flex-wrap gap-2 mt-1">
                  <span class="pill pill-info text-capitalize" id="futechProfRole"></span>
                  <span class="small text-muted" id="futechProfJoined"></span>
                </div>
              </div>
            </div>

            <form id="futechProfileInfoForm" class="mb-4">
              <div class="form-section mb-3">PROFILE DETAILS</div>
              <div id="futechProfInfoMsg" class="alert py-2 px-3 small d-none" role="status"></div>
              <div class="mb-3">
                <label class="form-label" for="futechProfNameInput">Full Name *</label>
                <input type="text" class="form-control" id="futechProfNameInput" maxlength="100" required>
              </div>
              <div class="mb-3">
                <label class="form-label" for="futechProfEmailInput">Email Address</label>
                <input type="email" class="form-control" id="futechProfEmailInput" disabled>
              </div>
              <div class="d-flex justify-content-end">
                <button type="submit" class="btn btn-primary btn-sm" id="saveProfileInfoBtn">Save Profile</button>
              </div>
            </form>

            <form id="futechPwForm">
              <div class="form-section mb-3">CHANGE PASSWORD</div>
              <div id="futechPwNotice" class="alert alert-warning py-2 px-3 small d-none">
                You are signing in with a temporary password. Please set your own password now.
              </div>
              <div id="futechPwError" class="alert py-2 px-3 small d-none" role="alert"></div>
              <div class="mb-3">
                <label class="form-label" for="futechNewPw">New Password</label>
                <input type="password" class="form-control" id="futechNewPw" minlength="8" required autocomplete="new-password">
                <div class="form-text">Minimum 8 characters.</div>
              </div>
              <div class="mb-3">
                <label class="form-label" for="futechConfirmPw">Confirm New Password</label>
                <input type="password" class="form-control" id="futechConfirmPw" minlength="8" required autocomplete="new-password">
              </div>
              <div class="d-flex justify-content-end gap-2">
                <button type="button" class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Close</button>
                <button type="submit" class="btn btn-primary btn-sm" id="saveProfilePwBtn">Update Password</button>
              </div>
            </form>
          </div>
        </div>
      </div>`;
    document.body.appendChild(modalEl);

    const infoForm = modalEl.querySelector("#futechProfileInfoForm");
    const infoMsg = modalEl.querySelector("#futechProfInfoMsg");
    const nameInput = modalEl.querySelector("#futechProfNameInput");
    const saveInfoBtn = modalEl.querySelector("#saveProfileInfoBtn");

    infoForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      infoMsg.className = "alert py-2 px-3 small d-none";
      const nextName = nameInput.value.trim();
      if (!nextName || nextName.length > 100) {
        infoMsg.className = "alert alert-danger py-2 px-3 small";
        infoMsg.textContent = "Full name must be between 1 and 100 characters.";
        return;
      }
      saveInfoBtn.disabled = true;
      saveInfoBtn.textContent = "Saving...";
      try {
        const res = await fetch("../api/auth.php?action=update_profile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: nextName }),
        });
        const data = await res.json();
        if (!data.success) {
          throw new Error(data.error || "Unable to update profile.");
        }
        const savedName = data.user?.name || nextName;
        if (currentShellUser) currentShellUser.name = savedName;
        const init = initialsFromName(savedName);
        const topName = document.getElementById("topbarUserName");
        const topAvatar = document.getElementById("topbarUserAvatar");
        if (topName) topName.textContent = savedName;
        if (topAvatar) topAvatar.textContent = init;
        modalEl.querySelector("#futechProfHeaderName").textContent = savedName;
        modalEl.querySelector("#futechProfAvatar").textContent = init;
        infoMsg.className = "alert alert-success py-2 px-3 small";
        infoMsg.textContent = "Profile updated.";
      } catch (err) {
        infoMsg.className = "alert alert-danger py-2 px-3 small";
        infoMsg.textContent = err.message;
      } finally {
        saveInfoBtn.disabled = false;
        saveInfoBtn.textContent = "Save Profile";
      }
    });

    const pwForm = modalEl.querySelector("#futechPwForm");
    const errBox = modalEl.querySelector("#futechPwError");
    const noticeBox = modalEl.querySelector("#futechPwNotice");
    const newInput = modalEl.querySelector("#futechNewPw");
    const confirmInput = modalEl.querySelector("#futechConfirmPw");
    const savePwBtn = modalEl.querySelector("#saveProfilePwBtn");

    pwForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      errBox.className = "alert py-2 px-3 small d-none";
      const pw = newInput.value;
      const cf = confirmInput.value;
      if (pw.length < 8) {
        errBox.className = "alert alert-danger py-2 px-3 small";
        errBox.textContent = "Password must be at least 8 characters.";
        return;
      }
      if (pw !== cf) {
        errBox.className = "alert alert-danger py-2 px-3 small";
        errBox.textContent = "Passwords do not match.";
        return;
      }
      savePwBtn.disabled = true;
      savePwBtn.textContent = "Saving...";
      try {
        const res = await fetch("../api/auth.php?action=change_password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: pw }),
        });
        const data = await res.json();
        if (!data.success) {
          throw new Error(data.error || "Unable to update password.");
        }
        if (currentShellUser) currentShellUser.must_change_password = false;
        noticeBox.classList.add("d-none");
        pwForm.reset();
        errBox.className = "alert alert-success py-2 px-3 small";
        errBox.textContent = "Your password has been updated.";
        feedback("Your password has been updated.");
      } catch (err) {
        errBox.className = "alert alert-danger py-2 px-3 small";
        errBox.textContent = err.message;
      } finally {
        savePwBtn.disabled = false;
        savePwBtn.textContent = "Update Password";
      }
    });

    return modalEl;
  }

  function openProfile(forcedPassword = false) {
    if (!window.bootstrap?.Modal || !currentShellUser) return;
    const modalEl = ensureProfileModal();
    const u = currentShellUser;
    const init = initialsFromName(u.name);
    modalEl.querySelector("#futechProfAvatar").textContent = init;
    modalEl.querySelector("#futechProfHeaderName").textContent = u.name || "";
    modalEl.querySelector("#futechProfHeaderEmail").textContent = u.email || "";
    modalEl.querySelector("#futechProfRole").textContent = u.role || "staff";
    modalEl.querySelector("#futechProfJoined").textContent = u.created_at
      ? `Member since ${String(u.created_at).slice(0, 10)}`
      : "";
    modalEl.querySelector("#futechProfNameInput").value = u.name || "";
    modalEl.querySelector("#futechProfEmailInput").value = u.email || "";
    modalEl.querySelector("#futechProfInfoMsg").className = "alert py-2 px-3 small d-none";

    modalEl.querySelector("#futechPwForm").reset();
    modalEl.querySelector("#futechPwError").className = "alert py-2 px-3 small d-none";
    modalEl.querySelector("#futechPwNotice").classList.toggle("d-none", !forcedPassword);

    const instance = window.bootstrap.Modal.getOrCreateInstance(modalEl);
    if (forcedPassword) {
      modalEl.addEventListener(
        "shown.bs.modal",
        () => modalEl.querySelector("#futechNewPw")?.focus(),
        { once: true },
      );
    }
    instance.show();
  }

  async function openQuickScan() {
    if (!window.UnitCodes) return;
    window.UnitCodes.openScannerModal(async (raw) => {
      const parsed = window.UnitCodes.parseScannedCode(raw);
      let query = "";
      if (parsed?.type === "id") {
        query = `id=${encodeURIComponent(parsed.id)}`;
      } else if (parsed?.code) {
        query = `code=${encodeURIComponent(parsed.code)}`;
      } else {
        feedback("Scanned QR code did not contain a valid Asset Tag or Screen ID.", true);
        return;
      }
      try {
        const res = await fetch(`../api/units.php?${query}`);
        const data = await res.json();
        if (!data.success || !data.unit) {
          throw new Error(data.error || "Screen not found.");
        }
        const u = data.unit;
        window.location.href = `units.html?screen=${encodeURIComponent(u.id)}`;
      } catch (err) {
        feedback(err.message || "Screen not found.", true);
      }
    });
  }

  function dismissalStorageKey() {
    return `futech_dismissed_alerts_${currentShellUser?.id || "anon"}`;
  }

  function readLocalDismissals() {
    try {
      const raw = localStorage.getItem(dismissalStorageKey());
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function writeLocalDismissals(nextMap) {
    try {
      localStorage.setItem(dismissalStorageKey(), JSON.stringify(nextMap));
    } catch (_) {}
  }

  function persistDismissals(entries) {
    if (!entries || typeof entries !== "object" || !Object.keys(entries).length) {
      return Promise.resolve();
    }
    const merged = { ...readLocalDismissals(), ...entries };
    writeLocalDismissals(merged);
    if (lastAlertsData) {
      lastAlertsData.dismissed = { ...(lastAlertsData.dismissed || {}), ...entries };
      renderAlertsState(lastAlertsData);
    }
    return baseFetch("../api/alerts.php?action=dismiss", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dismissals: entries }),
    }).catch(() => {});
  }

  function setSidebarBadge(key, count, kind = "warn") {
    const link = document.querySelector(`#appSidebar a.nav-item[data-nav-key="${key}"]`);
    if (!link) return;
    let badge = link.querySelector(".nav-badge");
    const n = Number(count || 0);
    if (n <= 0) {
      if (badge) badge.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "nav-badge";
      link.appendChild(badge);
    }
    badge.className = `nav-badge nav-badge-${kind}`;
    badge.textContent = n > 99 ? "99+" : String(n);
  }

  function renderAlertsState(a) {
    if (!a) return a;
    const repairs = a.repairs || {};
    const rentals = a.rentals || {};
    const lowModels = Number(a.low_stock_models || 0);
    const lowParts = Number(a.low_stock_parts || 0);
    const sigs = a.signatures || {};
    const dismissed = { ...(a.dismissed || {}), ...readLocalDismissals() };

    const isActiveAlert = (key, count) => {
      if (Number(count || 0) <= 0) return false;
      const sig = sigs[key];
      if (sig && dismissed[key] === sig) return false;
      return true;
    };

    const activeRepairCount =
      (isActiveAlert("queued", repairs.queued)
        ? Number(repairs.queued || 0)
        : 0) +
      (isActiveAlert("waiting_quotation", repairs.waiting_quotation)
        ? Number(repairs.waiting_quotation || 0)
        : 0) +
      (isActiveAlert("waiting_parts", repairs.waiting_parts)
        ? Number(repairs.waiting_parts || 0)
        : 0) +
      (isActiveAlert("in_progress", repairs.in_progress)
        ? Number(repairs.in_progress || 0)
        : 0);

    const activeOverdueRentals = isActiveAlert("overdue_rentals", rentals.overdue)
      ? Number(rentals.overdue || 0)
      : 0;
    const activeDueSoonRentals = isActiveAlert("due_soon_rentals", rentals.due_soon)
      ? Number(rentals.due_soon || 0)
      : 0;
    const activeLowModels = isActiveAlert("low_stock_models", lowModels) ? lowModels : 0;
    const activeLowParts = isActiveAlert("low_stock_parts", lowParts) ? lowParts : 0;

    setSidebarBadge(
      "repairs",
      activeRepairCount,
      isActiveAlert("aging", repairs.aging_open) ? "danger" : "warn",
    );
    setSidebarBadge(
      "rentals",
      activeOverdueRentals > 0 ? activeOverdueRentals : activeDueSoonRentals,
      activeOverdueRentals > 0 ? "danger" : "warn",
    );
    setSidebarBadge("screen_types", activeLowModels, "warn");
    setSidebarBadge("parts", activeLowParts, "warn");

    const items = [];
    if (isActiveAlert("queued", repairs.queued)) {
      items.push({
        key: "queued",
        sig: sigs.queued || String(repairs.queued),
        count: Number(repairs.queued),
        href: "repairs.html?status=queued",
        tone: "warn",
        title: `${repairs.queued} repair${repairs.queued === 1 ? "" : "s"} queued for repair`,
      });
    }
    if (isActiveAlert("waiting_quotation", repairs.waiting_quotation)) {
      items.push({
        key: "waiting_quotation",
        sig: sigs.waiting_quotation || String(repairs.waiting_quotation),
        count: Number(repairs.waiting_quotation),
        href: "repairs.html?status=waiting_quotation",
        tone: "warn",
        title: `${repairs.waiting_quotation} repair${repairs.waiting_quotation === 1 ? "" : "s"} waiting for quotation approval`,
      });
    }
    if (isActiveAlert("waiting_parts", repairs.waiting_parts)) {
      items.push({
        key: "waiting_parts",
        sig: sigs.waiting_parts || String(repairs.waiting_parts),
        count: Number(repairs.waiting_parts),
        href: "repairs.html?status=waiting_parts",
        tone: "warn",
        title: `${repairs.waiting_parts} repair${repairs.waiting_parts === 1 ? "" : "s"} waiting for parts`,
      });
    }
    if (isActiveAlert("in_progress", repairs.in_progress)) {
      items.push({
        key: "in_progress",
        sig: sigs.in_progress || String(repairs.in_progress),
        count: Number(repairs.in_progress),
        href: "repairs.html?status=in_progress",
        tone: "info",
        title: `${repairs.in_progress} repair${repairs.in_progress === 1 ? "" : "s"} in progress`,
      });
    }
    if (isActiveAlert("aging", repairs.aging_open)) {
      items.push({
        key: "aging",
        sig: sigs.aging || String(repairs.aging_open),
        count: 0,
        href: "repairs.html?alert=aging",
        tone: "danger",
        title: `${repairs.aging_open} open repair${repairs.aging_open === 1 ? "" : "s"} older than 7 days`,
      });
    }
    if (isActiveAlert("needs_move", repairs.needs_move)) {
      items.push({
        key: "needs_move",
        sig: sigs.needs_move || String(repairs.needs_move),
        count: 0,
        href: "repairs.html?alert=needs_move",
        tone: "info",
        title: `${repairs.needs_move} screen${repairs.needs_move === 1 ? "" : "s"} not yet moved to repair location`,
      });
    }
    if (activeOverdueRentals > 0) {
      items.push({
        key: "overdue_rentals",
        sig: sigs.overdue_rentals || String(activeOverdueRentals),
        count: activeOverdueRentals,
        href: "rentals.html?status=overdue",
        tone: "danger",
        title: `${activeOverdueRentals} overdue rental return${activeOverdueRentals === 1 ? "" : "s"}`,
      });
    } else if (activeDueSoonRentals > 0) {
      items.push({
        key: "due_soon_rentals",
        sig: sigs.due_soon_rentals || String(activeDueSoonRentals),
        count: activeDueSoonRentals,
        href: "rentals.html?status=due_soon",
        tone: "warn",
        title: `${activeDueSoonRentals} rental${activeDueSoonRentals === 1 ? "" : "s"} due back within 3 days`,
      });
    }
    if (activeLowModels > 0) {
      items.push({
        key: "low_stock_models",
        sig: sigs.low_stock_models || String(activeLowModels),
        count: activeLowModels,
        href: "screen_types.html?low_stock=1",
        tone: "warn",
        title: `${activeLowModels} screen type${activeLowModels === 1 ? "" : "s"} at or below reorder level`,
      });
    }
    if (activeLowParts > 0) {
      items.push({
        key: "low_stock_parts",
        sig: sigs.low_stock_parts || String(activeLowParts),
        count: activeLowParts,
        href: "parts.html?low_stock=1",
        tone: "warn",
        title: `${activeLowParts} spare part${activeLowParts === 1 ? "" : "s"} at or below reorder level`,
      });
    }

    const bellBadge = document.getElementById("notifBellCount");
    const bellList = document.getElementById("notifBellList");
    const clearBtn = document.getElementById("notifClearAllBtn");
    const totalUnread = items.length;

    if (bellBadge) {
      bellBadge.textContent = totalUnread > 99 ? "99+" : String(totalUnread);
      bellBadge.classList.toggle("d-none", totalUnread === 0);
    }
    if (clearBtn) {
      clearBtn.classList.toggle("d-none", items.length === 0);
    }
    if (bellList) {
      bellList.innerHTML = items.length
        ? items
            .map(
              (item) =>
                `<a class="dropdown-item notif-item notif-${item.tone}" href="${item.href}" data-alert-key="${esc(item.key)}" data-alert-sig="${esc(item.sig)}">${esc(item.title)}</a>`,
            )
            .join("")
        : `<div class="dropdown-item-text small text-muted py-2">All clear — no unread alerts.</div>`;
    }
    return a;
  }

  async function refreshAlerts() {
    try {
      const res = await fetch("../api/alerts.php");
      const data = await res.json();
      if (!data.success || !data.alerts) return null;
      lastAlertsData = data.alerts;
      return renderAlertsState(lastAlertsData);
    } catch (_) {
      return null;
    }
  }

  function enhanceTopbarControls(user) {
    const actionHost = document.querySelector(".topbar > .d-flex");
    if (!actionHost) return;

    // 1. Add Global Quick-Scan button when UnitCodes is loaded on this page
    if (window.UnitCodes && !document.getElementById("globalQuickScanBtn")) {
      const scanBtn = document.createElement("button");
      scanBtn.type = "button";
      scanBtn.id = "globalQuickScanBtn";
      scanBtn.className = "btn btn-outline-secondary btn-sm";
      scanBtn.textContent = "Quick Scan";
      scanBtn.title = "Scan unit QR code to open record";
      scanBtn.addEventListener("click", openQuickScan);
      const userChip = actionHost.querySelector(".user-chip");
      if (userChip) actionHost.insertBefore(scanBtn, userChip);
      else actionHost.appendChild(scanBtn);
    }

    // 2. Add Notification Bell dropdown with Clear All and per-item dismissal
    if (!document.getElementById("notifBellWrap")) {
      const bellWrap = document.createElement("div");
      bellWrap.id = "notifBellWrap";
      bellWrap.className = "dropdown notif-bell-wrap";
      bellWrap.innerHTML = `
        <button type="button" class="btn btn-outline-secondary btn-sm notif-bell-btn" id="notifBellBtn" data-bs-toggle="dropdown" aria-expanded="false" aria-label="Workspace alerts">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/>
            <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
          </svg>
          <span class="notif-dot d-none" id="notifBellCount">0</span>
        </button>
        <div class="dropdown-menu dropdown-menu-end notif-dropdown" aria-labelledby="notifBellBtn">
          <div class="dropdown-header notif-header-row">
            <span class="fw-semibold">Workspace Alerts</span>
            <button type="button" class="btn btn-link btn-sm p-0 text-decoration-none d-none" id="notifClearAllBtn">Clear All</button>
          </div>
          <div id="notifBellList">
            <div class="dropdown-item-text small text-muted py-2">Checking alerts...</div>
          </div>
        </div>`;

      const userChip = actionHost.querySelector(".user-chip");
      if (userChip) actionHost.insertBefore(bellWrap, userChip);
      else actionHost.appendChild(bellWrap);

      bellWrap.addEventListener("click", async (e) => {
        const clearBtn = e.target.closest("#notifClearAllBtn");
        if (clearBtn) {
          e.preventDefault();
          e.stopPropagation();
          const sigs = lastAlertsData?.signatures || {};
          const payload = {};
          Object.entries(sigs).forEach(([k, s]) => {
            if (s) payload[k] = s;
          });
          await persistDismissals(payload);
          return;
        }
        const itemLink = e.target.closest("a.notif-item[data-alert-key]");
        if (itemLink) {
          e.preventDefault();
          const key = itemLink.dataset.alertKey;
          const sig = itemLink.dataset.alertSig;
          const href = itemLink.getAttribute("href");
          await Promise.race([
            persistDismissals({ [key]: sig }),
            new Promise((resolve) => window.setTimeout(resolve, 250)),
          ]);
          if (href) window.location.href = href;
        }
      });
    }

    // 3. Make Topbar User Chip open My Profile modal (replacing standalone Password button)
    const chip = document.querySelector(".topbar .user-chip");
    if (chip && user && !chip.dataset.profileBound) {
      chip.dataset.profileBound = "1";
      chip.classList.add("user-chip-btn");
      chip.setAttribute("role", "button");
      chip.setAttribute("tabindex", "0");
      chip.setAttribute("title", "Open My Profile & Password");
      chip.setAttribute("aria-label", "Open My Profile");
      const caret = document.createElement("span");
      caret.className = "user-chip-caret";
      caret.setAttribute("aria-hidden", "true");
      caret.textContent = "▾";
      chip.appendChild(caret);
      chip.addEventListener("click", () => openProfile(false));
      chip.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openProfile(false);
        }
      });
    }
  }

  window.Futech = {
    notify: feedback,
    confirm: confirmDialog,
    refreshAlerts,
    openProfile,
    openChangePassword: (forced = false) => openProfile(Boolean(forced)),
    navIcon,
  };

  function mountShell(activeKey, user) {
    currentShellUser = user;
    const isAdmin = user && user.role === "admin";
    const initials = initialsFromName(user?.name);
    let markup = `<aside class="sidebar" id="appSidebar" aria-label="Main navigation">
      <div class="sidebar-brand"><div class="logo-box">F</div>
      <span class="brand-name">fuTECH<small>INVENTORY SYSTEM</small></span><button type="button" class="mobile-nav-close" id="navCloseBtn" aria-label="Close navigation">×</button></div>`;
    NAV_ITEMS.forEach((section) => {
      if (section.adminOnly && !isAdmin) return;
      markup += `<div class="sidebar-section-label">${section.section.toUpperCase()}</div>`;
      section.items.forEach((item) => {
        const active = item.key === activeKey;
        markup += `<a href="${item.href}" data-nav-key="${item.key}" class="nav-item${active ? " active" : ""}" title="${item.label}" aria-label="${item.label}"${active ? ' aria-current="page"' : ""}>
          ${navIcon(item.icon)}<span class="nav-label">${item.label}</span></a>`;
      });
    });
    markup +=
      '<div class="sidebar-foot">Every screen. Every movement.</div></aside><button type="button" class="nav-backdrop" id="navBackdrop" aria-label="Close navigation" tabindex="-1" hidden></button>';
    document.getElementById("appShell").innerHTML = markup;
    if (user) {
      const values = {
        topbarUserName: user.name,
        topbarUserRole: user.role,
        topbarUserAvatar: initials,
      };
      Object.entries(values).forEach(([id, value]) => {
        const element = document.getElementById(id);
        if (element) element.textContent = value;
      });
    }
    const heading = document.querySelector(".topbar > div:first-child");
    if (heading && !document.getElementById("navToggleBtn")) {
      const title = document.createElement("div");
      title.className = "topbar-title-group";
      while (heading.firstChild) title.appendChild(heading.firstChild);
      heading.classList.add("topbar-heading");
      const toggle = document.createElement("button");
      toggle.id = "navToggleBtn";
      toggle.type = "button";
      toggle.className = "mobile-nav-toggle";
      toggle.setAttribute("aria-label", "Open navigation");
      toggle.setAttribute("aria-controls", "appSidebar");
      toggle.setAttribute("aria-expanded", "false");
      toggle.textContent = "☰";
      heading.appendChild(toggle);
      heading.appendChild(title);
    }
    const toggle = document.getElementById("navToggleBtn");
    const sidebar = document.getElementById("appSidebar");
    const backdrop = document.getElementById("navBackdrop");
    const media = window.matchMedia("(max-width: 575px)");
    const sync = () => {
      if (!media.matches) document.body.classList.remove("nav-open");
      const open = media.matches && document.body.classList.contains("nav-open");
      sidebar.inert = media.matches && !open;
      if (sidebar.inert) sidebar.setAttribute("aria-hidden", "true");
      else sidebar.removeAttribute("aria-hidden");
      backdrop.hidden = !open;
      if (toggle) {
        toggle.setAttribute("aria-expanded", String(open));
        toggle.setAttribute(
          "aria-label",
          open ? "Close navigation" : "Open navigation",
        );
      }
    };
    const setOpen = (open, restoreFocus = true) => {
      document.body.classList.toggle("nav-open", open && media.matches);
      sync();
      if (open && media.matches) document.getElementById("navCloseBtn").focus();
      else if (restoreFocus && toggle) toggle.focus();
    };
    if (toggle) {
      toggle.addEventListener("click", () =>
        setOpen(!document.body.classList.contains("nav-open")),
      );
    }
    document
      .getElementById("navCloseBtn")
      .addEventListener("click", () => setOpen(false));
    backdrop.addEventListener("click", () => setOpen(false));
    sidebar
      .querySelectorAll("a")
      .forEach((link) =>
        link.addEventListener("click", () => setOpen(false, false)),
      );
    document.addEventListener("keydown", (event) => {
      if (!media.matches || !document.body.classList.contains("nav-open")) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
      if (event.key === "Tab") {
        const controls = Array.from(
          sidebar.querySelectorAll("a, button:not([disabled])"),
        );
        const first = controls[0],
          last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    });
    if (media.addEventListener) media.addEventListener("change", sync);
    else media.addListener(sync);
    sync();

    const actionIds = ["addModelBtn", "addPartBtn", "addUserBtn", "addItemBtn"];
    const actionHost = document.querySelector(".topbar > .d-flex");
    actionIds.forEach((id) => {
      const button = document.getElementById(id);
      if (button && actionHost) {
        button.classList.remove("w-100");
        actionHost.prepend(button);
      }
    });

    enhanceTopbarControls(user);
    if (user) {
      refreshAlerts();
      if (user.must_change_password) {
        window.setTimeout(() => openProfile(true), 250);
      }
    }

    document.querySelectorAll("label.form-label:not([for])").forEach((label) => {
      const field = label.parentElement.querySelector("input,select,textarea");
      if (field && field.id) label.htmlFor = field.id;
    });
    document.querySelectorAll(".modal").forEach((modal) => {
      modal.setAttribute("role", "dialog");
      const title = modal.querySelector(".modal-title");
      if (title && title.id) modal.setAttribute("aria-labelledby", title.id);
      modal
        .querySelectorAll(".btn-close")
        .forEach((button) => button.setAttribute("aria-label", "Close"));
    });
    document.querySelectorAll(".table-flat > table").forEach((table) => {
      const region = document.createElement("div");
      region.className = "table-responsive";
      region.tabIndex = 0;
      region.setAttribute("role", "region");
      region.setAttribute("aria-label", "Scrollable table");
      table.parentNode.insertBefore(region, table);
      region.appendChild(table);
    });
  }

  window.mountShell = mountShell;
})();

if (typeof window !== "undefined" && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
