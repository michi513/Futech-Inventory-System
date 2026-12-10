"use strict";

/**
 * Compressed photo (WebP/JPEG ~150-300 KB) & PDF attachment manager
 * backed by private Supabase Storage bucket `inventory-attachments`.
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

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  async function compressImageIfNeeded(file) {
    if (!file || !file.type || !file.type.startsWith("image/")) {
      return file;
    }
    const bitmap = await new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Could not read image file."));
      };
      img.src = url;
    });

    const maxEdge = 1280;
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, width, height);

    let blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.82),
    );
    let mime = "image/webp";
    let ext = "webp";
    if (!blob || blob.type !== "image/webp") {
      blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.82),
      );
      mime = "image/jpeg";
      ext = "jpg";
    }
    if (!blob) return file;

    const baseName = file.name.replace(/\.[^.]+$/, "");
    return new File([blob], `${baseName}.${ext}`, {
      type: mime,
      lastModified: Date.now(),
    });
  }

  async function uploadSingle(entityType, entityId, rawFile) {
    const allowed = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "application/pdf",
    ];
    if (!rawFile || !allowed.includes(rawFile.type)) {
      throw new Error("Only JPG, PNG, WebP images or PDF documents are allowed.");
    }
    const processed = rawFile.type.startsWith("image/")
      ? await compressImageIfNeeded(rawFile)
      : rawFile;

    if (processed.size > 5 * 1024 * 1024) {
      throw new Error(`${rawFile.name} exceeds the 5 MB limit.`);
    }

    const sb = window.FutechSupabase.getClient();
    const safeName = processed.name.replace(/[^A-Za-z0-9._-]+/g, "_");
    const unique =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const storagePath = `${entityType}/${entityId}/${unique}-${safeName}`;

    const { error: upErr } = await sb.storage
      .from("inventory-attachments")
      .upload(storagePath, processed, {
        contentType: processed.type,
        upsert: false,
      });
    if (upErr) {
      throw new Error(upErr.message || "Failed to upload file.");
    }

    const resp = await fetch("../api/attachments.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entity_type: entityType,
        entity_id: entityId,
        storage_path: storagePath,
        file_name: rawFile.name,
        mime_type: processed.type,
        size_bytes: processed.size,
      }),
    });
    const data = await resp.json();
    if (!data.success) {
      await sb.storage
        .from("inventory-attachments")
        .remove([storagePath])
        .catch(() => {});
      throw new Error(data.error || "Failed to save attachment record.");
    }
    return data;
  }

  async function fetchList(entityType, entityId) {
    const resp = await fetch(
      `../api/attachments.php?entity_type=${encodeURIComponent(entityType)}&entity_id=${encodeURIComponent(entityId)}`,
    );
    const data = await resp.json();
    if (!data.success) {
      throw new Error(data.error || "Failed to load attachments.");
    }
    return data.attachments || [];
  }

  function renderWidget(hostEl, opts = {}) {
    if (!hostEl) return null;
    const {
      entityType,
      entityId = null,
      canEdit = false,
      title = "Photos & Documents",
    } = opts;
    const pendingFiles = [];
    let currentEntityId = entityId;

    hostEl.innerHTML = `
      <div class="attachments-panel">
        <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
          <div>
            <strong class="small text-uppercase">${esc(title)}</strong>
            <div class="form-text mt-0">Images auto-compress to ~200 KB · PDF up to 5 MB</div>
          </div>
          ${
            canEdit
              ? `<label class="btn btn-sm btn-outline-primary mb-0">
                  Add Photo / PDF
                  <input type="file" class="d-none att-file-input" accept="image/*,application/pdf" multiple>
                </label>`
              : ""
          }
        </div>
        <div class="att-status small text-danger d-none mb-2"></div>
        <div class="att-list"></div>
      </div>
    `;

    const fileInput = hostEl.querySelector(".att-file-input");
    const listEl = hostEl.querySelector(".att-list");
    const statusEl = hostEl.querySelector(".att-status");

    function setStatus(msg) {
      if (!statusEl) return;
      statusEl.textContent = msg || "";
      statusEl.classList.toggle("d-none", !msg);
    }

    async function refresh() {
      if (!currentEntityId) {
        if (!pendingFiles.length) {
          listEl.innerHTML = `<div class="small text-muted">No files attached yet.</div>`;
          return;
        }
        listEl.innerHTML = pendingFiles
          .map(
            (f, idx) => `
            <div class="att-row">
              <span class="att-name">${esc(f.name)} <span class="text-muted">(${formatBytes(f.size)} · Ready to upload)</span></span>
              <button type="button" class="btn btn-sm btn-outline-danger" data-remove-pending="${idx}">Remove</button>
            </div>`,
          )
          .join("");
        return;
      }

      listEl.innerHTML = `<div class="small text-muted">Loading attachments...</div>`;
      try {
        const items = await fetchList(entityType, currentEntityId);
        if (!items.length) {
          listEl.innerHTML = `<div class="small text-muted">No files attached yet.</div>`;
          return;
        }
        listEl.innerHTML = items
          .map(
            (item) => `
            <div class="att-row">
              <div class="att-info">
                ${item.signed_url && item.mime_type.startsWith("image/") ? `<img src="${esc(item.signed_url)}" alt="${esc(item.file_name)}" class="att-thumb">` : `<span class="att-badge">PDF</span>`}
                <div>
                  <a href="${esc(item.signed_url || "#")}" target="_blank" rel="noopener noreferrer" class="att-name">${esc(item.file_name)}</a>
                  <div class="att-meta">${formatBytes(item.size_bytes)} · ${esc(item.created_at || "")}</div>
                </div>
              </div>
              ${
                canEdit
                  ? `<button type="button" class="btn btn-sm btn-outline-danger" data-delete-att="${item.id}">Remove</button>`
                  : ""
              }
            </div>`,
          )
          .join("");
      } catch (err) {
        setStatus(err.message);
      }
    }

    if (fileInput) {
      fileInput.addEventListener("change", async () => {
        const files = Array.from(fileInput.files || []);
        fileInput.value = "";
        if (!files.length) return;
        setStatus("");

        if (!currentEntityId) {
          pendingFiles.push(...files);
          await refresh();
          return;
        }

        try {
          listEl.innerHTML = `<div class="small text-muted">Compressing and uploading...</div>`;
          for (const f of files) {
            await uploadSingle(entityType, currentEntityId, f);
          }
          await refresh();
        } catch (err) {
          setStatus(err.message);
          await refresh();
        }
      });
    }

    listEl.addEventListener("click", async (e) => {
      const remPending = e.target.closest("[data-remove-pending]");
      if (remPending) {
        pendingFiles.splice(Number(remPending.dataset.removePending), 1);
        await refresh();
        return;
      }
      const delBtn = e.target.closest("[data-delete-att]");
      if (delBtn && canEdit) {
        const id = Number(delBtn.dataset.deleteAtt);
        const ok = window.Futech?.confirm
          ? await window.Futech.confirm("Remove this attached file?", "Remove Attachment")
          : true;
        if (!ok) return;
        try {
          const resp = await fetch(`../api/attachments.php?id=${id}`, {
            method: "DELETE",
          });
          const data = await resp.json();
          if (!data.success) throw new Error(data.error || "Failed to delete attachment.");
          await refresh();
        } catch (err) {
          setStatus(err.message);
        }
      }
    });

    refresh();

    return {
      flushPending: async (newEntityId) => {
        currentEntityId = newEntityId;
        if (!pendingFiles.length || !currentEntityId) return;
        const copy = pendingFiles.splice(0, pendingFiles.length);
        for (const f of copy) {
          await uploadSingle(entityType, currentEntityId, f);
        }
      },
      refresh,
    };
  }

  root.Attachments = {
    uploadSingle,
    fetchList,
    renderWidget,
  };
})(window);
