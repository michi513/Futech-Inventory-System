"use strict";

/**
 * Shared table sorting, safe CSV exports, searchable screen picker, and
 * CSP-compliant Delivery Receipt / Pull-Out Slip printer.
 */
(function (root) {
  function esc(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function safeCsvCell(value) {
    let text = String(value ?? "").replace(/\r\n|\r|\n/g, " ");
    if (/^[=+\-@\t]/.test(text)) {
      text = "'" + text;
    }
    return `"${text.replaceAll('"', '""')}"`;
  }

  function exportCsv(filename, columns, rows) {
    if (!Array.isArray(rows) || rows.length === 0) {
      if (window.Futech && typeof window.Futech.notify === "function") {
        window.Futech.notify("No rows to export.", true);
      }
      return;
    }
    const header = columns.map((c) => safeCsvCell(c.label)).join(",");
    const body = rows.map((row) =>
      columns
        .map((c) => {
          const val =
            typeof c.value === "function" ? c.value(row) : row[c.key];
          return safeCsvCell(val ?? "");
        })
        .join(","),
    );
    const csv = "\uFEFF" + [header, ...body].join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function compareValues(a, b, dir = "asc") {
    const mult = dir === "desc" ? -1 : 1;
    if (a == null && b == null) return 0;
    if (a == null) return 1 * mult;
    if (b == null) return -1 * mult;
    if (typeof a === "number" && typeof b === "number") {
      return (a - b) * mult;
    }
    const numA = Number(a);
    const numB = Number(b);
    if (
      String(a).trim() !== "" &&
      String(b).trim() !== "" &&
      !Number.isNaN(numA) &&
      !Number.isNaN(numB)
    ) {
      return (numA - numB) * mult;
    }
    return (
      String(a).localeCompare(String(b), undefined, {
        numeric: true,
        sensitivity: "base",
      }) * mult
    );
  }

  function bindSortHeaders(container, state, onChange) {
    if (!container) return;
    container.querySelectorAll("th[data-sort-key]").forEach((th) => {
      const key = th.dataset.sortKey;
      th.classList.add("sortable-th");
      const active = state.key === key;
      th.setAttribute(
        "aria-sort",
        active ? (state.dir === "asc" ? "ascending" : "descending") : "none",
      );
      let btn = th.querySelector("button.sort-header-btn");
      if (!btn) {
        const label = th.textContent.trim();
        th.innerHTML = `<button type="button" class="sort-header-btn"><span>${esc(label)}</span><span class="sort-indicator" aria-hidden="true"></span></button>`;
        btn = th.querySelector("button.sort-header-btn");
      }
      const ind = btn.querySelector(".sort-indicator");
      if (ind) {
        ind.textContent = active ? (state.dir === "asc" ? "▲" : "▼") : "⇅";
      }
      btn.onclick = () => {
        if (state.key === key) {
          state.dir = state.dir === "asc" ? "desc" : "asc";
        } else {
          state.key = key;
          state.dir = "asc";
        }
        onChange();
      };
    });
  }

  function unitSearchText(u) {
    return [
      u.asset_tag,
      u.serial_number,
      u.model_name,
      u.screen_size,
      u.location_name,
      u.customer_name,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
  }

  function unitDisplayLine(u) {
    const primary = u.asset_tag || u.serial_number || `#${u.id}`;
    const parts = [primary];
    if (u.asset_tag && u.serial_number) parts.push(`S/N: ${u.serial_number}`);
    const model = [u.model_name, u.screen_size].filter(Boolean).join(" ");
    if (model) parts.push(model);
    if (u.location_name) parts.push(u.location_name);
    return parts.join(" · ");
  }

  function mountScreenPicker(hostEl, options = {}) {
    if (!hostEl) return null;
    const {
      name = "item_unit_id",
      units = [],
      value = "",
      disabled = false,
      required = true,
      onChange = null,
      placeholder = "Type Asset Tag, S/N, model, or location...",
    } = options;

    let selectedId = value ? String(value) : "";
    const selectedUnit = units.find((u) => String(u.id) === selectedId) || null;

    hostEl.innerHTML = `
      <div class="screen-picker" data-picker-host>
        <input type="hidden" name="${esc(name)}" value="${esc(selectedId)}">
        <div class="scan-input-group">
          <input type="text" class="form-control screen-picker-search"
            placeholder="${esc(placeholder)}"
            value="${selectedUnit ? esc(unitDisplayLine(selectedUnit)) : ""}"
            ${disabled ? "disabled" : ""}
            autocomplete="off"
            aria-label="Search screen">
          ${
            !disabled && window.UnitCodes
              ? `<button type="button" class="btn btn-outline-secondary screen-picker-scan" title="Scan QR">Scan QR</button>`
              : ""
          }
        </div>
        ${
          !disabled
            ? `<div class="screen-picker-list d-none" role="listbox"></div>`
            : ""
        }
      </div>
    `;

    const hiddenInput = hostEl.querySelector(`input[name="${name}"]`);
    const searchInput = hostEl.querySelector(".screen-picker-search");
    const listEl = hostEl.querySelector(".screen-picker-list");
    const scanBtn = hostEl.querySelector(".screen-picker-scan");

    function renderDropdown(term) {
      if (!listEl || disabled) return;
      const needle = String(term || "").trim().toLowerCase();
      const matches = (needle
        ? units.filter((u) => unitSearchText(u).includes(needle))
        : units
      ).slice(0, 40);

      if (matches.length === 0) {
        listEl.innerHTML = `<div class="screen-picker-empty">No matching screens found.</div>`;
      } else {
        listEl.innerHTML = matches
          .map(
            (u) => `
            <button type="button" class="screen-picker-option ${String(u.id) === selectedId ? "active" : ""}" data-unit-id="${u.id}">
              <strong>${esc(u.asset_tag || u.serial_number || "#" + u.id)}</strong>
              <span>${esc([u.serial_number && u.asset_tag ? `S/N: ${u.serial_number}` : "", u.model_name, u.screen_size, u.location_name].filter(Boolean).join(" · "))}</span>
            </button>`,
          )
          .join("");
      }
      listEl.classList.remove("d-none");
    }

    function selectUnit(u) {
      selectedId = u ? String(u.id) : "";
      hiddenInput.value = selectedId;
      searchInput.value = u ? unitDisplayLine(u) : "";
      if (listEl) listEl.classList.add("d-none");
      if (typeof onChange === "function") onChange(u || null);
    }

    if (!disabled) {
      searchInput.addEventListener("focus", () => {
        renderDropdown("");
      });
      searchInput.addEventListener("input", () => {
        if (!searchInput.value.trim()) {
          hiddenInput.value = "";
          selectedId = "";
          if (typeof onChange === "function") onChange(null);
        }
        renderDropdown(searchInput.value);
      });
      if (listEl) {
        listEl.addEventListener("click", (e) => {
          const opt = e.target.closest("[data-unit-id]");
          if (!opt) return;
          const unit = units.find(
            (u) => String(u.id) === String(opt.dataset.unitId),
          );
          if (unit) selectUnit(unit);
        });
      }
      document.addEventListener(
        "click",
        (e) => {
          if (listEl && !hostEl.contains(e.target)) {
            listEl.classList.add("d-none");
          }
        },
        true,
      );

      if (scanBtn && window.UnitCodes) {
        scanBtn.addEventListener("click", () => {
          window.UnitCodes.openScannerModal((raw) => {
            const parsed = window.UnitCodes.parseScannedCode(raw);
            let match = null;
            if (parsed?.type === "id") {
              match = units.find((u) => Number(u.id) === Number(parsed.id));
            } else if (parsed?.code) {
              const c = parsed.code.trim().toLowerCase();
              match = units.find(
                (u) =>
                  String(u.asset_tag || "").toLowerCase() === c ||
                  String(u.serial_number || "").toLowerCase() === c,
              );
            }
            if (match) {
              selectUnit(match);
            } else if (window.Futech?.notify) {
              window.Futech.notify(
                "Scanned screen is not eligible or not found for this form.",
                true,
              );
            }
          });
        });
      }
    }

    return {
      getValue: () => hiddenInput.value,
      validate: () => {
        if (required && !hiddenInput.value) {
          searchInput.setCustomValidity("Please select a screen from the list.");
          searchInput.reportValidity();
          return false;
        }
        searchInput.setCustomValidity("");
        return true;
      },
    };
  }

  function printMovementSlip(receipt, labels = {}) {
    if (!receipt || typeof document === "undefined") return;
    let iframe = document.getElementById("futechSlipPrintFrame");
    if (!iframe) {
      iframe = document.createElement("iframe");
      iframe.id = "futechSlipPrintFrame";
      iframe.setAttribute("aria-hidden", "true");
      iframe.style.position = "fixed";
      iframe.style.right = "0";
      iframe.style.bottom = "0";
      iframe.style.width = "0";
      iframe.style.height = "0";
      iframe.style.border = "0";
      iframe.style.visibility = "hidden";
      document.body.appendChild(iframe);
    }

    const typeMap = {
      demo_out: "Demo Delivery Receipt",
      rental_out: "Rental Dispatch Slip",
      rental_return: "Rental Return Receipt",
      deploy: "Deployment Delivery Receipt",
      transfer: "Stock Transfer Slip",
      pullout: "Pull-Out Receipt",
      return_customer: "Customer Return Receipt",
    };
    const title =
      typeMap[receipt.movement_type] || "Screen Movement / Delivery Slip";
    const rowsHtml = (receipt.units || [])
      .map(
        (u, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><strong>${esc(u.asset_tag || "#" + u.id)}</strong></td>
        <td>${esc(u.serial_number || "—")}</td>
        <td>${esc(u.model_name || "Screen")}</td>
        <td>${esc(labels[u.condition_status] || u.condition_status || "—")}</td>
        <td>${esc(labels[u.status] || u.status || "—")}</td>
      </tr>`,
      )
      .join("");

    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; margin: 0; font-size: 12px; }
  .slip-header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #105b99; padding-bottom: 10px; margin-bottom: 16px; }
  .brand { font-size: 18px; font-weight: 800; color: #105b99; letter-spacing: 0.4px; }
  .sub { color: #475569; font-size: 11px; margin-top: 2px; }
  .slip-title { text-align: right; }
  .slip-title h1 { margin: 0; font-size: 16px; }
  .slip-meta { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px 18px; margin-bottom: 16px; background: #f8fafc; border: 1px solid #cbd5e1; padding: 10px 12px; border-radius: 6px; }
  .meta-row strong { color: #334155; display: inline-block; min-width: 115px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
  th, td { border: 1px solid #cbd5e1; padding: 7px 8px; text-align: left; }
  th { background: #f1f5f9; font-size: 11px; text-transform: uppercase; letter-spacing: 0.4px; }
  .notes-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px 12px; margin-bottom: 24px; min-height: 44px; }
  .sig-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; margin-top: 32px; }
  .sig-box { border-top: 1px solid #334155; padding-top: 6px; font-size: 11px; color: #475569; }
</style>
</head>
<body>
  <div class="slip-header">
    <div>
      <div class="brand">fuTECH</div>
      <div class="sub">Digital Signage &amp; Screen Inventory Operations</div>
    </div>
    <div class="slip-title">
      <h1>${esc(title)}</h1>
      <div class="sub">Ref #${esc(receipt.movement_id || "—")} · ${esc(receipt.moved_at || "")}</div>
    </div>
  </div>
  <div class="slip-meta">
    <div class="meta-row"><strong>From Location:</strong> ${esc(receipt.from_location_name || "—")}</div>
    <div class="meta-row"><strong>Destination:</strong> ${esc(receipt.to_location_name || "—")}</div>
    <div class="meta-row"><strong>Handled By:</strong> ${esc(receipt.handled_by || "—")}</div>
    <div class="meta-row"><strong>Recorded By:</strong> ${esc(receipt.recorded_by || "—")}</div>
    ${receipt.to_address ? `<div class="meta-row" style="grid-column:1/-1"><strong>Site Address:</strong> ${esc(receipt.to_address)}</div>` : ""}
  </div>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Asset Tag</th>
        <th>Serial Number</th>
        <th>Screen Type</th>
        <th>Condition</th>
        <th>Status</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="notes-box">
    <strong>Notes / Remarks:</strong><br>
    ${esc(receipt.notes || "None")}
  </div>
  <div class="sig-grid">
    <div class="sig-box">Released / Checked By<br><strong>${esc(receipt.recorded_by || "")}</strong></div>
    <div class="sig-box">Delivered / Transported By<br><strong>${esc(receipt.handled_by || "")}</strong></div>
    <div class="sig-box">Received By (Name, Signature &amp; Date)</div>
  </div>
</body>
</html>`;

    const frameDoc = iframe.contentDocument || iframe.contentWindow.document;
    frameDoc.open();
    frameDoc.write(html);
    frameDoc.close();
    window.setTimeout(() => {
      try {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
      } catch (_) {
        iframe.contentWindow.print();
      }
    }, 150);
  }

  root.TableTools = {
    exportCsv,
    compareValues,
    bindSortHeaders,
    mountScreenPicker,
    printMovementSlip,
  };
})(window);
