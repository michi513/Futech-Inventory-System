import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const ALLOWED_ORIGINS = new Set([
  "https://futech-inventory.netlify.app",
  "http://localhost",
  "http://127.0.0.1",
]);

function resolveCorsOrigin(req: Request): string {
  const origin = req.headers.get("Origin") ?? "";
  if (ALLOWED_ORIGINS.has(origin)) return origin;
  if (/^https:\/\/[a-z0-9-]+--futech-inventory\.netlify\.app$/i.test(origin)) {
    return origin;
  }
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return origin;
  }
  return "https://futech-inventory.netlify.app";
}

function corsHeadersFor(req: Request) {
  return {
    "Access-Control-Allow-Origin": resolveCorsOrigin(req),
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

function json(req: Request, status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeadersFor(req),
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function esc(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const REPAIR_STATUS_LABELS: Record<string, string> = {
  queued: "Queued for Repair",
  waiting_quotation: "Waiting for Quotation Approval",
  waiting_parts: "Waiting for Parts",
  in_progress: "In Progress",
  resolved: "Resolved",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeadersFor(req) });
  }
  if (req.method !== "POST") {
    return json(req, 405, { success: false, error: "Method not allowed." });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !serviceRoleKey) {
    return json(req, 500, {
      success: false,
      error: "Server configuration is incomplete.",
    });
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    return json(req, 401, { success: false, error: "Unauthorized." });
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const {
    data: { user: callerAuth },
    error: authError,
  } = await adminClient.auth.getUser(token);
  if (authError || !callerAuth) {
    return json(req, 401, { success: false, error: "Unauthorized." });
  }

  const { data: callerProfile } = await adminClient
    .from("profiles")
    .select("id, name, role, status")
    .eq("id", callerAuth.id)
    .maybeSingle();

  if (
    !callerProfile ||
    callerProfile.status !== "active" ||
    !["admin", "staff"].includes(callerProfile.role)
  ) {
    return json(req, 403, { success: false, error: "Forbidden." });
  }

  const resendKey = Deno.env.get("RESEND_API_KEY") ?? "";
  if (!resendKey) {
    return json(req, 200, {
      success: true,
      emailed: false,
      reason: "RESEND_API_KEY is not configured yet.",
    });
  }

  const input = await req.json().catch(() => ({}));
  const repairId = Number(input.repair_id ?? 0);
  if (!Number.isInteger(repairId) || repairId < 1) {
    return json(req, 400, { success: false, error: "Valid repair_id required." });
  }

  const { data: repair, error: repairErr } = await adminClient
    .from("maintenance_logs")
    .select(
      `
      id, repair_status, repair_mode, technician, issue_description, client_name,
      defective_part, reported_at, resolved_at,
      locations(name),
      item_units(asset_tag, serial_number, item_models(model_name, screen_size))
    `,
    )
    .eq("id", repairId)
    .maybeSingle();

  if (repairErr || !repair) {
    return json(req, 404, { success: false, error: "Repair record not found." });
  }

  const { data: recipients } = await adminClient
    .from("profiles")
    .select("email")
    .eq("status", "active")
    .in("role", ["admin", "staff"]);

  const toEmails = Array.from(
    new Set(
      (recipients ?? [])
        .map((r: { email?: string }) => String(r.email ?? "").trim())
        .filter((e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)),
    ),
  );

  if (toEmails.length === 0) {
    return json(req, 200, {
      success: true,
      emailed: false,
      reason: "No active Admin/Staff email recipients.",
    });
  }

  const unit = repair.item_units as {
    asset_tag?: string;
    serial_number?: string;
    item_models?: { model_name?: string; screen_size?: string };
  } | null;
  const loc = repair.locations as { name?: string } | null;

  const assetTag = unit?.asset_tag || `#${repairId}`;
  const modelLabel = [
    unit?.item_models?.model_name,
    unit?.item_models?.screen_size,
  ]
    .filter(Boolean)
    .join(" ");
  const statusLabel =
    REPAIR_STATUS_LABELS[repair.repair_status] ?? repair.repair_status;
  const previousStatus = String(input.previous_status ?? "").trim();
  const prevLabel = previousStatus
    ? REPAIR_STATUS_LABELS[previousStatus] ?? previousStatus
    : "";
  const isNew = Boolean(input.is_new);

  const subject = isNew
    ? `[FuTECH Repair #${repair.id}] New Ticket: ${assetTag} — ${statusLabel}`
    : `[FuTECH Repair #${repair.id}] ${assetTag} updated: ${statusLabel}`;

  const fromEmail =
    Deno.env.get("ALERT_FROM_EMAIL") ||
    "FuTECH Inventory <onboarding@resend.dev>";

  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:600px;margin:0 auto;color:#1b2633">
      <div style="background:#105b99;color:#ffffff;padding:16px 20px;border-radius:8px 8px 0 0">
        <strong style="font-size:15px">FuTECH Inventory — Repair Alert</strong>
      </div>
      <div style="border:1px solid #e1e7ef;border-top:none;padding:20px;border-radius:0 0 8px 8px">
        <p style="margin-top:0"><strong>Repair #${esc(repair.id)}</strong> for <strong>${esc(assetTag)}</strong>${modelLabel ? ` (${esc(modelLabel)})` : ""}</p>
        <p><strong>Status:</strong> ${prevLabel ? `${esc(prevLabel)} &rarr; ` : ""}${esc(statusLabel)}</p>
        <p><strong>Location:</strong> ${esc(loc?.name || "Not recorded")} (${esc(repair.repair_mode === "on_site" ? "On-site" : "Warehouse")})</p>
        <p><strong>Technician:</strong> ${esc(repair.technician || "Unassigned")}</p>
        ${repair.client_name ? `<p><strong>Customer:</strong> ${esc(repair.client_name)}</p>` : ""}
        <p><strong>Issue:</strong><br>${esc(repair.issue_description)}</p>
        <p style="margin-bottom:0;margin-top:18px">
          <a href="https://futech-inventory.netlify.app/repairs.html" style="display:inline-block;background:#105b99;color:#ffffff;text-decoration:none;padding:9px 14px;border-radius:6px;font-weight:600;font-size:13px">Open Repairs Workspace</a>
        </p>
      </div>
    </div>
  `;

  const resendResp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: fromEmail,
      to: toEmails,
      subject,
      html,
    }),
  });

  if (!resendResp.ok) {
    const errText = await resendResp.text().catch(() => "");
    return json(req, 200, {
      success: true,
      emailed: false,
      reason: `Resend rejected delivery (${resendResp.status}): ${errText.slice(0, 160)}`,
    });
  }

  return json(req, 200, {
    success: true,
    emailed: true,
    recipients_count: toEmails.length,
  });
});
