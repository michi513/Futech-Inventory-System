// Shared request checks and feedback for every signed-in page.
(function () {
  const baseFetch = window.fetch.bind(window);
  let writesInProgress = 0;
  let savedButtonStates = [];
  function feedback(message, danger = false) {
    let box = document.getElementById("appFeedback");
    if (!box) {
      const host = document.querySelector(".main-content");
      if (!host) return;
      box = document.createElement("div");
      box.id = "appFeedback";
      box.setAttribute("role", "status");
      host.prepend(box);
    }
    box.className = "alert " + (danger ? "alert-danger" : "alert-success");
    box.textContent = message;
  }
  window.Futech = { notify: feedback };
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
    )
      return baseFetch(url, options);
    const method = (
      options.method ||
      (typeof url === "object" && url.method) ||
      "GET"
    ).toUpperCase();
    const writing = !["GET", "HEAD"].includes(method);
    if (writing && writesInProgress)
      throw new Error("A save is already in progress. Please wait.");
    if (writing) {
      writesInProgress++;
      lockSaveButtons(true);
    }
    try {
      let response;
      const requestHeaders = new Headers(
        options.headers || (typeof url === "object" ? url.headers : undefined),
      );
      if (writing && window.appCsrf)
        requestHeaders.set("X-Futech-CSRF", window.appCsrf);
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
          `Unexpected server response from ${target.pathname.split("/").pop()} (HTTP ${response.status}). Check that the complete PHP file was uploaded.`,
        );
      }
      if (target.pathname.endsWith("/auth.php") && data.csrf_token)
        window.appCsrf = data.csrf_token;
      if (response.status >= 500)
        feedback(
          data.error || "The server could not complete the request.",
          true,
        );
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
})();

const NAV_ITEMS = [
  {
    section: "Workspace",
    items: [
      {
        key: "dashboard",
        label: "Dashboard",
        icon: "grid",
        href: "index.html",
      },
      { key: "units", label: "Units", icon: "screen", href: "units.html" },
      { key: "sales", label: "Sold Screens", icon: "bag", href: "sales.html" },
      {
        key: "parts",
        label: "Parts Available",
        icon: "box",
        href: "parts.html",
      },
      { key: "repairs", label: "Repairs", icon: "tool", href: "repairs.html" },
      {
        key: "screen_types",
        label: "Screen Types",
        icon: "layers",
        href: "screen_types.html",
      },
      {
        key: "locations",
        label: "Locations",
        icon: "pin",
        href: "locations.html",
      },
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
      {
        key: "settings",
        label: "Settings",
        icon: "settings",
        href: "settings.html",
      },
    ],
  },
];
function navIcon(key) {
  const paths = {
    grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    screen: "M3 4h18v13H3z M8 21h8 M12 17v4",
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

function mountShell(activeKey, user) {
  const isAdmin = user && user.role === "admin";
  const initials = user
    ? user.name
        .split(" ")
        .filter(Boolean)
        .map((name) => name[0])
        .slice(0, 2)
        .join("")
        .toUpperCase()
    : "";
  let markup = `<aside class="sidebar" id="appSidebar" aria-label="Main navigation">
        <div class="sidebar-brand"><div class="logo-box">F</div>
        <span class="brand-name">fuTECH<small>INVENTORY SYSTEM</small></span><button type="button" class="mobile-nav-close" id="navCloseBtn" aria-label="Close navigation">×</button></div>`;
  NAV_ITEMS.forEach((section) => {
    if (section.adminOnly && !isAdmin) return;
    markup += `<div class="sidebar-section-label">${section.section.toUpperCase()}</div>`;
    section.items.forEach((item) => {
      const active = item.key === activeKey;
      markup += `<a href="${item.href}" class="nav-item${active ? " active" : ""}" title="${item.label}" aria-label="${item.label}"${active ? ' aria-current="page"' : ""}>
                ${navIcon(item.icon)}<span>${item.label}</span></a>`;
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
  if (toggle)
    toggle.addEventListener("click", () =>
      setOpen(!document.body.classList.contains("nav-open")),
    );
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
  // Older pages have some tables without a responsive wrapper.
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

if (typeof window !== "undefined" && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
