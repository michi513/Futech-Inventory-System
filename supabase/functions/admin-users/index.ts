import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function generateTempPassword(): string {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return `Futech-${hex}`;
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !serviceRoleKey) {
    return json(500, {
      success: false,
      error: "Server configuration is incomplete.",
    });
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    return json(401, {
      success: false,
      error: "Please log in again. Your account or session has changed.",
    });
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const {
    data: { user: callerAuth },
    error: authError,
  } = await adminClient.auth.getUser(token);
  if (authError || !callerAuth) {
    return json(401, {
      success: false,
      error: "Please log in again. Your account or session has changed.",
    });
  }

  const { data: callerProfile, error: profileError } = await adminClient
    .from("profiles")
    .select("id, name, email, role, status")
    .eq("id", callerAuth.id)
    .maybeSingle();

  if (profileError || !callerProfile || callerProfile.status !== "active") {
    return json(401, {
      success: false,
      error: "Please log in again. Your account or session has changed.",
    });
  }

  if (callerProfile.role !== "admin") {
    return json(403, {
      success: false,
      error: "You do not have permission to do this.",
    });
  }

  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "";

  async function logActivity(
    actionType: string,
    description: string,
  ) {
    await adminClient.from("activity_logs").insert({
      user_id: callerProfile.id,
      action_type: actionType,
      target_table: "users",
      target_id: null,
      description,
    });
  }

  try {
    if (req.method === "GET") {
      const { data: users, error } = await adminClient
        .from("profiles")
        .select("id, name, email, role, status, created_at")
        .order("name", { ascending: true });

      if (error) {
        return json(500, { success: false, error: "Failed to load users." });
      }
      return json(200, { success: true, users: users ?? [] });
    }

    if (req.method === "POST") {
      const input = await req.json().catch(() => ({}));

      if (action === "reset_password") {
        const id = String(input.id ?? "").trim();
        if (!id) {
          return json(400, { success: false, error: "User ID is required." });
        }

        const tempPassword = generateTempPassword();
        const { error: updateErr } =
          await adminClient.auth.admin.updateUserById(id, {
            password: tempPassword,
          });

        if (updateErr) {
          return json(500, {
            success: false,
            error: updateErr.message || "Failed to reset password.",
          });
        }

        const { data: target } = await adminClient
          .from("profiles")
          .select("email, name")
          .eq("id", id)
          .maybeSingle();

        await logActivity(
          "update",
          `Reset password for user: ${target?.name ?? id}`,
        );
        return json(200, { success: true, temp_password: tempPassword });
      }

      const name = String(input.name ?? "").trim();
      const email = String(input.email ?? "").trim().toLowerCase();
      const role = String(input.role ?? "staff");

      if (
        !name ||
        !isValidEmail(email) ||
        name.length > 100 ||
        email.length > 150
      ) {
        return json(400, {
          success: false,
          error: "Enter a name and a valid email address.",
        });
      }

      if (!["admin", "staff", "viewer"].includes(role)) {
        return json(400, { success: false, error: "Invalid role." });
      }

      const tempPassword = generateTempPassword();
      const { data: created, error: createErr } =
        await adminClient.auth.admin.createUser({
          email,
          password: tempPassword,
          email_confirm: true,
          user_metadata: { name },
          app_metadata: { role },
        });

      if (createErr || !created.user) {
        const msg = createErr?.message ?? "";
        const isDup = /already|exists|registered/i.test(msg);
        return json(isDup ? 409 : 500, {
          success: false,
          error: isDup
            ? "A user with this email already exists."
            : "Failed to create user.",
        });
      }

      const { error: insertErr } = await adminClient.from("profiles").insert({
        id: created.user.id,
        name,
        email,
        role,
        status: "active",
      });

      if (insertErr) {
        await adminClient.auth.admin.deleteUser(created.user.id);
        return json(insertErr.code === "23505" ? 409 : 500, {
          success: false,
          error:
            insertErr.code === "23505"
              ? "A user with this email already exists."
              : "Failed to create user profile.",
        });
      }

      await logActivity("create", `Created user: ${name} (${role})`);
      return json(200, {
        success: true,
        id: created.user.id,
        temp_password: tempPassword,
      });
    }

    if (req.method === "PUT") {
      const input = await req.json().catch(() => ({}));
      const id = String(input.id ?? "").trim();
      const name = String(input.name ?? "").trim();
      const email = String(input.email ?? "").trim().toLowerCase();
      const role = String(input.role ?? "staff");
      const status = String(input.status ?? "active");

      if (
        !id ||
        !name ||
        !isValidEmail(email) ||
        name.length > 100 ||
        email.length > 150
      ) {
        return json(400, {
          success: false,
          error: "Enter a user ID, name, and valid email address.",
        });
      }

      if (
        !["admin", "staff", "viewer"].includes(role) ||
        !["active", "inactive"].includes(status)
      ) {
        return json(400, {
          success: false,
          error: "Invalid role or account status.",
        });
      }

      if (
        id === callerProfile.id &&
        (status !== "active" || role !== "admin")
      ) {
        return json(400, {
          success: false,
          error: "You cannot deactivate or demote your own account.",
        });
      }

      const { error: authUpdErr } =
        await adminClient.auth.admin.updateUserById(id, {
          email,
          email_confirm: true,
          app_metadata: { role },
          ban_duration: status === "inactive" ? "876000h" : "none",
        });

      if (authUpdErr) {
        const isDup = /already|exists|duplicate/i.test(authUpdErr.message);
        return json(isDup ? 409 : 500, {
          success: false,
          error: isDup
            ? "A user with this email already exists."
            : "Failed to update user.",
        });
      }

      const { error: profUpdErr } = await adminClient
        .from("profiles")
        .update({ name, email, role, status })
        .eq("id", id);

      if (profUpdErr) {
        return json(profUpdErr.code === "23505" ? 409 : 500, {
          success: false,
          error:
            profUpdErr.code === "23505"
              ? "A user with this email already exists."
              : "Failed to update user.",
        });
      }

      if (status === "inactive") {
        await adminClient.auth.admin.signOut(id).catch(() => {});
      }

      await logActivity("update", `Updated user: ${name}`);
      return json(200, { success: true });
    }

    if (req.method === "DELETE") {
      const id = String(url.searchParams.get("id") ?? "").trim();
      if (!id) {
        return json(400, { success: false, error: "User ID is required." });
      }
      if (id === callerProfile.id) {
        return json(400, {
          success: false,
          error: "You cannot delete your own account.",
        });
      }

      const { data: target } = await adminClient
        .from("profiles")
        .select("name")
        .eq("id", id)
        .maybeSingle();

      const { error: delErr } = await adminClient.auth.admin.deleteUser(id);
      if (delErr) {
        return json(500, { success: false, error: "Failed to delete user." });
      }

      await logActivity("delete", `Deleted user: ${target?.name ?? id}`);
      return json(200, { success: true });
    }

    return json(405, { success: false, error: "Method not allowed." });
  } catch (err) {
    return json(500, {
      success: false,
      error: err instanceof Error ? err.message : "Failed to process user request.",
    });
  }
});
