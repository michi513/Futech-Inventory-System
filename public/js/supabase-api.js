"use strict";
// Translates ../api/*.php calls to Supabase Auth, PostgREST, RPCs, Storage, and Edge Functions.
(function () {
  if (!window.FutechSupabase || !window.FutechSupabase.isConfigured()) {
    return;
  }

  const nativeFetch = window.fetch.bind(window);
  const getClient = () => window.FutechSupabase.getClient();

  function jsonResponse(status, body) {
    return new Response(JSON.stringify(body), {
      status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  }

  function todayManila() {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Manila",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      })
        .formatToParts(new Date())
        .map((p) => [p.type, p.value]),
    );
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  function addDaysIso(dateStr, days) {
    const d = new Date(`${dateStr}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }

  function fmtManila(value) {
    if (!value) return null;
    const str = String(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
    const d = new Date(str);
    if (Number.isNaN(d.getTime())) return str;
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Manila",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      })
        .formatToParts(d)
        .map((p) => [p.type, p.value]),
    );
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
  }

  function mapDbError(err, fallback = "Unable to complete this request.") {
    if (!err) return { status: 500, error: fallback };
    const code = String(err.code || "");
    const msg = String(err.message || fallback);
    if (code === "42501") {
      const isAuth = /log in|session/i.test(msg);
      return { status: isAuth ? 401 : 403, error: msg };
    }
    if (code === "P0002") return { status: 404, error: msg };
    if (code === "22023" || code === "22P02" || code === "22007") {
      return { status: 400, error: msg };
    }
    if (code === "23505" || code === "23503" || code === "23514") {
      return { status: 409, error: msg };
    }
    if (code === "PGRST116") return { status: 404, error: "Record not found." };
    return { status: 500, error: msg || fallback };
  }

  function sanitizeSearchTerm(val) {
    return String(val || "")
      .replace(/[,()*%]/g, " ")
      .trim();
  }

  async function requireSessionUser(allowedRoles = null) {
    const sb = getClient();
    const { data: authData, error: authErr } = await sb.auth.getUser();
    if (authErr || !authData?.user) {
      await sb.auth.signOut().catch(() => {});
      throw {
        status: 401,
        message: "Please log in again. Your account or session has changed.",
      };
    }
    const { data: profile, error: profErr } = await sb
      .from("profiles")
      .select("id, name, email, role, status, must_change_password, created_at")
      .eq("id", authData.user.id)
      .maybeSingle();

    if (profErr || !profile || profile.status !== "active") {
      await sb.auth.signOut().catch(() => {});
      throw {
        status: 401,
        message: "Please log in again. Your account or session has changed.",
      };
    }
    if (allowedRoles && !allowedRoles.includes(profile.role)) {
      throw { status: 403, message: "You do not have permission to do this." };
    }
    return profile;
  }

  async function logActivity(userId, actionType, targetTable, targetId, description) {
    await getClient()
      .from("activity_logs")
      .insert({
        user_id: userId,
        action_type: actionType,
        target_table: targetTable,
        target_id: targetId ?? null,
        description,
      });
  }

  async function parseBody(options) {
    if (!options || options.body == null) return {};
    if (typeof options.body === "string") {
      return options.body.trim() ? JSON.parse(options.body) : {};
    }
    return options.body;
  }

  async function handleAuth(method, params, options) {
    const sb = getClient();
    const action = params.get("action") || "";

    if (method === "POST" && action === "login") {
      const input = await parseBody(options);
      const email = String(input.email || "").trim();
      const password = String(input.password || "");
      if (!email || !password) {
        return jsonResponse(400, {
          success: false,
          error: "Email and password are required.",
        });
      }
      const { data, error } = await sb.auth.signInWithPassword({
        email,
        password,
      });
      if (error || !data?.user) {
        return jsonResponse(401, {
          success: false,
          error: "Invalid email or password.",
        });
      }
      const { data: profile, error: profErr } = await sb
        .from("profiles")
        .select("id, name, email, role, status, must_change_password")
        .eq("id", data.user.id)
        .maybeSingle();

      if (profErr || !profile || profile.status !== "active") {
        await sb.auth.signOut().catch(() => {});
        return jsonResponse(403, {
          success: false,
          error: "This account has been deactivated.",
        });
      }

      await logActivity(profile.id, "login", "users", null, "User logged in");
      return jsonResponse(200, {
        success: true,
        csrf_token: "supabase-jwt",
        user: {
          id: profile.id,
          name: profile.name,
          email: profile.email,
          role: profile.role,
          must_change_password: Boolean(profile.must_change_password),
        },
      });
    }

    if (method === "POST" && action === "forgot_password") {
      const input = await parseBody(options);
      const email = String(input.email || "").trim();
      const redirectTo = String(
        input.redirect_to || `${window.location.origin}/login.html?reset=1`,
      );
      if (!email) {
        return jsonResponse(400, {
          success: false,
          error: "Email address is required.",
        });
      }
      await sb.auth.resetPasswordForEmail(email, { redirectTo }).catch(() => {});
      return jsonResponse(200, {
        success: true,
        message:
          "If an account matches that email, a password reset link has been sent.",
      });
    }

    if (method === "POST" && action === "change_password") {
      const input = await parseBody(options);
      const password = String(input.password || "");
      if (password.length < 8) {
        return jsonResponse(400, {
          success: false,
          error: "Password must be at least 8 characters.",
        });
      }
      const { data: authData, error: authErr } = await sb.auth.getUser();
      if (authErr || !authData?.user) {
        return jsonResponse(401, {
          success: false,
          error: "Session expired or invalid reset link.",
        });
      }
      const { error: updErr } = await sb.auth.updateUser({ password });
      if (updErr) {
        return jsonResponse(400, {
          success: false,
          error: updErr.message || "Unable to update password.",
        });
      }
      await sb.rpc("complete_password_change").catch(() => {});
      return jsonResponse(200, { success: true });
    }

    if (method === "POST" && action === "update_profile") {
      await requireSessionUser();
      const input = await parseBody(options);
      const { data, error } = await sb.rpc("update_my_profile", {
        p_name: String(input.name || ""),
      });
      if (error) {
        const mapped = mapDbError(error);
        return jsonResponse(mapped.status, { success: false, error: mapped.error });
      }
      return jsonResponse(200, { success: true, user: data });
    }

    if (method === "POST" && action === "logout") {
      try {
        const user = await requireSessionUser();
        await logActivity(user.id, "logout", "users", null, "User logged out");
      } catch (_) {}
      await sb.auth.signOut().catch(() => {});
      return jsonResponse(200, { success: true });
    }

    if (method === "GET" && action === "me") {
      const user = await requireSessionUser();
      return jsonResponse(200, {
        success: true,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          created_at: fmtManila(user.created_at),
          must_change_password: Boolean(user.must_change_password),
        },
        csrf_token: "supabase-jwt",
      });
    }

    return jsonResponse(404, { success: false, error: "Unknown action." });
  }

  async function handleSummary(method) {
    if (method !== "GET") {
      return jsonResponse(405, { success: false, error: "Method not allowed." });
    }
    const { data, error } = await getClient().rpc("get_dashboard_summary");
    if (error) {
      const mapped = mapDbError(error);
      return jsonResponse(mapped.status, { success: false, error: mapped.error });
    }
    return jsonResponse(200, { success: true, ...(data || {}) });
  }

  async function handleAlerts(method, params, options) {
    const sb = getClient();
    if (method === "GET") {
      const { data, error } = await sb.rpc("get_workspace_alerts");
      if (error) {
        const mapped = mapDbError(error);
        return jsonResponse(mapped.status, { success: false, error: mapped.error });
      }
      return jsonResponse(200, { success: true, alerts: data || {} });
    }
    if (method === "POST" && (params.get("action") || "dismiss") === "dismiss") {
      await requireSessionUser();
      const input = await parseBody(options);
      const { data, error } = await sb.rpc("dismiss_workspace_alerts", {
        p_dismissals: input.dismissals && typeof input.dismissals === "object" ? input.dismissals : {},
      });
      if (error) {
        const mapped = mapDbError(error);
        return jsonResponse(mapped.status, { success: false, error: mapped.error });
      }
      return jsonResponse(200, { success: true, dismissed: data || {} });
    }
    return jsonResponse(405, { success: false, error: "Method not allowed." });
  }

  async function handleLookups(method, params, options) {
    const sb = getClient();
    const type = params.get("type") || "";
    const allowedTables = {
      operating_systems: { modelCol: "os_id" },
      categories: { modelCol: "category_id" },
      features: { junctionTable: "item_unit_features", junctionCol: "feature_id" },
    };
    if (!allowedTables[type]) {
      return jsonResponse(400, {
        success: false,
        error: "Invalid lookup type.",
      });
    }

    if (method === "GET") {
      await requireSessionUser();
      const { data, error } = await sb
        .from(type)
        .select("*")
        .order("name", { ascending: true });
      if (error) throw mapDbError(error);
      return jsonResponse(200, { success: true, items: data || [] });
    }

    await requireSessionUser(["admin"]);

    if (method === "POST" || method === "PUT") {
      const input = await parseBody(options);
      const id = input.id;
      const name = String(input.name || "").trim();
      if (method === "PUT" && (!id || !name)) {
        return jsonResponse(400, {
          success: false,
          error: "ID and name are required.",
        });
      }
      if (method === "POST" && !name) {
        return jsonResponse(400, {
          success: false,
          error: "Name is required.",
        });
      }
      if (name.length > 100) {
        return jsonResponse(400, {
          success: false,
          error: "Name must fit within 100 characters.",
        });
      }
      if (method === "POST") {
        const { data, error } = await sb
          .from(type)
          .insert({ name })
          .select("id")
          .single();
        if (error) {
          const mapped = mapDbError(error);
          if (error.code === "23505") mapped.error = "That option already exists.";
          return jsonResponse(mapped.status, { success: false, error: mapped.error });
        }
        return jsonResponse(200, { success: true, id: data.id });
      }
      const { error } = await sb.from(type).update({ name }).eq("id", id);
      if (error) {
        const mapped = mapDbError(error);
        if (error.code === "23505") mapped.error = "That option already exists.";
        return jsonResponse(mapped.status, { success: false, error: mapped.error });
      }
      return jsonResponse(200, { success: true });
    }

    if (method === "DELETE") {
      const id = params.get("id");
      if (!id) {
        return jsonResponse(400, { success: false, error: "ID is required." });
      }
      const meta = allowedTables[type];
      if (meta.modelCol) {
        const { count, error } = await sb
          .from("item_models")
          .select("*", { count: "exact", head: true })
          .eq(meta.modelCol, id);
        if (error) throw mapDbError(error);
        if ((count || 0) > 0) {
          return jsonResponse(409, {
            success: false,
            error: "Cannot delete: in use by existing screen types.",
          });
        }
      } else if (meta.junctionTable) {
        const { count, error } = await sb
          .from(meta.junctionTable)
          .select("*", { count: "exact", head: true })
          .eq(meta.junctionCol, id)
          .eq("is_enabled", true);
        if (error) throw mapDbError(error);
        if ((count || 0) > 0) {
          return jsonResponse(409, {
            success: false,
            error: "Cannot delete: in use by existing screen units.",
          });
        }
      }
      const { error } = await sb.from(type).delete().eq("id", id);
      if (error) throw mapDbError(error);
      return jsonResponse(200, { success: true });
    }

    return jsonResponse(405, { success: false, error: "Method not allowed." });
  }

  async function handleLocations(method, params, options) {
    const sb = getClient();
    if (method === "GET") {
      await requireSessionUser();
      const search = String(params.get("search") || "").trim().toLowerCase();
      const { data, error } = await sb
        .from("locations")
        .select("*, item_units(count)")
        .order("name", { ascending: true });
      if (error) throw mapDbError(error);
      let items = (data || []).map((l) => {
        const unitCount = Array.isArray(l.item_units) && l.item_units[0]
          ? Number(l.item_units[0].count || 0)
          : 0;
        const copy = { ...l, unit_count: unitCount };
        delete copy.item_units;
        return copy;
      });
      if (search) {
        items = items.filter((l) =>
          [l.name, l.type, l.address].some((v) =>
            String(v || "").toLowerCase().includes(search),
          ),
        );
      }
      return jsonResponse(200, { success: true, items });
    }

    await requireSessionUser(["admin"]);

    if (method === "POST" || method === "PUT") {
      const input = await parseBody(options);
      const id = input.id;
      const name = String(input.name || "").trim();
      const type = input.type || "warehouse";
      const address =
        input.address == null || String(input.address).trim() === ""
          ? null
          : String(input.address).trim();

      if ((method === "PUT" && (!id || !name)) || (method === "POST" && !name)) {
        return jsonResponse(400, {
          success: false,
          error: "Location name is required.",
        });
      }
      if (
        name.length > 150 ||
        !["warehouse", "branch", "client_site", "other"].includes(type) ||
        (address && address.length > 255)
      ) {
        return jsonResponse(400, {
          success: false,
          error: "Check the location name, type and address.",
        });
      }

      if (method === "POST") {
        const { data, error } = await sb
          .from("locations")
          .insert({ name, type, address })
          .select("id")
          .single();
        if (error) {
          const mapped = mapDbError(error);
          if (error.code === "23505") {
            mapped.error = "A location with this name already exists.";
          }
          return jsonResponse(mapped.status, { success: false, error: mapped.error });
        }
        return jsonResponse(200, { success: true, id: data.id });
      }

      const { error } = await sb
        .from("locations")
        .update({ name, type, address })
        .eq("id", id);
      if (error) {
        const mapped = mapDbError(error);
        if (error.code === "23505") {
          mapped.error = "A location with this name already exists.";
        }
        return jsonResponse(mapped.status, { success: false, error: mapped.error });
      }
      return jsonResponse(200, { success: true });
    }

    if (method === "DELETE") {
      const id = params.get("id");
      if (!id) {
        return jsonResponse(400, { success: false, error: "ID is required." });
      }
      const [uRes, pRes, dRes, sRes, mRes, rRes] = await Promise.all([
        sb.from("item_units").select("*", { count: "exact", head: true }).eq("current_location_id", id),
        sb.from("parts").select("*", { count: "exact", head: true }).eq("location_id", id),
        sb.from("deployment_logs").select("*", { count: "exact", head: true }).or(`from_location_id.eq.${id},to_location_id.eq.${id}`),
        sb.from("screen_sales").select("*", { count: "exact", head: true }).eq("installation_location_id", id),
        sb.from("maintenance_logs").select("*", { count: "exact", head: true }).eq("repair_location_id", id),
        sb.from("screen_rentals").select("*", { count: "exact", head: true }).eq("site_location_id", id),
      ]);
      for (const r of [uRes, pRes, dRes, sRes, mRes, rRes]) {
        if (r.error) throw mapDbError(r.error);
      }
      if ((uRes.count || 0) > 0) {
        return jsonResponse(409, {
          success: false,
          error: "Cannot delete: screens are currently located here.",
        });
      }
      if ((pRes.count || 0) > 0) {
        return jsonResponse(409, {
          success: false,
          error: "Cannot delete: spare parts are assigned to this location.",
        });
      }
      if ((dRes.count || 0) + (sRes.count || 0) + (mRes.count || 0) + (rRes.count || 0) > 0) {
        return jsonResponse(409, {
          success: false,
          error: "This location is referenced in historical records. Keep it for tracking.",
        });
      }
      const { error } = await sb.from("locations").delete().eq("id", id);
      if (error) throw mapDbError(error);
      return jsonResponse(200, { success: true });
    }

    return jsonResponse(405, { success: false, error: "Method not allowed." });
  }

  async function handleModels(method, params, options) {
    const sb = getClient();

    if (method === "GET") {
      await requireSessionUser();
      const id = params.get("id");
      if (id !== null) {
        const { data, error } = await sb
          .from("item_models")
          .select("*, operating_systems(name), categories(name)")
          .eq("id", id)
          .maybeSingle();
        if (error) throw mapDbError(error);
        if (!data) {
          return jsonResponse(404, {
            success: false,
            error: "Screen type not found.",
          });
        }
        const model = {
          ...data,
          os_name: data.operating_systems ? data.operating_systems.name : null,
          category_name: data.categories ? data.categories.name : null,
        };
        delete model.operating_systems;
        delete model.categories;
        return jsonResponse(200, { success: true, model });
      }

      const search = params.get("search") || null;
      const { data, error } = await sb.rpc("get_models_with_counts", {
        p_search: search,
      });
      if (error) throw mapDbError(error);
      let models = data?.models || [];
      if (params.get("low_stock") === "1") {
        models = models.filter((m) => m.is_low_stock);
      }
      return jsonResponse(200, { success: true, models });
    }

    if (method === "POST" || method === "PUT") {
      await requireSessionUser(["admin", "staff"]);
      const input = await parseBody(options);
      const isEdit = method === "PUT";
      const { data, error } = await sb.rpc("save_item_model", {
        p_input: input,
        p_is_edit: isEdit,
      });
      if (error) {
        const mapped = mapDbError(error);
        if (error.code === "23505") {
          mapped.error =
            "A screen type with these exact specifications already exists.";
        }
        return jsonResponse(mapped.status, {
          success: false,
          error: mapped.error,
        });
      }
      return jsonResponse(200, { success: true, ...(data || {}) });
    }

    if (method === "DELETE") {
      await requireSessionUser(["admin"]);
      const id = params.get("id");
      if (!id) {
        return jsonResponse(400, {
          success: false,
          error: "Screen type ID is required.",
        });
      }
      const { count, error: cntErr } = await sb
        .from("item_units")
        .select("*", { count: "exact", head: true })
        .eq("item_model_id", id);
      if (cntErr) throw mapDbError(cntErr);
      if ((count || 0) > 0) {
        return jsonResponse(409, {
          success: false,
          error: "Cannot delete: this screen type has existing units.",
        });
      }
      const { error } = await sb.from("item_models").delete().eq("id", id);
      if (error) throw mapDbError(error);
      return jsonResponse(200, { success: true });
    }

    return jsonResponse(405, { success: false, error: "Method not allowed." });
  }

  function formatUnitRow(u) {
    const model = u.item_models || {};
    const sale = Array.isArray(u.screen_sales)
      ? u.screen_sales[0]
      : u.screen_sales;
    const rentals = Array.isArray(u.screen_rentals) ? u.screen_rentals : [];
    const activeRental = rentals.find((r) => r.rental_status === "active") || null;
    const repairs = Array.isArray(u.maintenance_logs)
      ? u.maintenance_logs
      : [];
    const openRepairs = repairs.filter((r) => r.repair_status !== "resolved");
    const resolvedRepairs = repairs.filter(
      (r) => r.repair_status === "resolved" && r.resolved_at,
    );
    openRepairs.sort((a, b) => {
      const aTime = new Date(a.reported_at || 0).getTime();
      const bTime = new Date(b.reported_at || 0).getTime();
      if (bTime !== aTime) return bTime - aTime;
      return b.id - a.id;
    });
    const statusSortedOpen = [...openRepairs].sort((a, b) => {
      const rank = { in_progress: 0, waiting_parts: 1, waiting_quotation: 2, queued: 3 };
      const aPri = rank[a.repair_status] ?? 9;
      const bPri = rank[b.repair_status] ?? 9;
      if (aPri !== bPri) return aPri - bPri;
      return (
        new Date(b.reported_at || 0).getTime() -
        new Date(a.reported_at || 0).getTime()
      );
    });
    let lastRepaired = null;
    for (const r of resolvedRepairs) {
      if (!lastRepaired || new Date(r.resolved_at) > new Date(lastRepaired)) {
        lastRepaired = r.resolved_at;
      }
    }
    const features = (u.item_unit_features || [])
      .filter((uf) => uf && uf.is_enabled !== false && uf.features)
      .map((uf) => ({
        id: Number(uf.features.id),
        name: uf.features.name,
      }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);

    return {
      id: u.id,
      item_model_id: u.item_model_id,
      serial_number: u.serial_number,
      asset_tag: u.asset_tag,
      condition_status: u.condition_status,
      color: u.color,
      unit_processor: u.processor ?? null,
      unit_ram: u.ram ?? null,
      unit_storage_capacity: u.storage_capacity ?? null,
      unit_os_version: u.os_version ?? null,
      unit_architecture: u.architecture ?? null,
      processor: u.processor || model.default_processor || null,
      ram: u.ram || model.default_ram || null,
      storage_capacity:
        u.storage_capacity || model.default_storage_capacity || null,
      os_version: u.os_version || model.default_os_version || null,
      architecture: u.architecture || model.default_architecture || null,
      status: u.status,
      current_location_id: u.current_location_id,
      purchase_date: u.purchase_date,
      warranty_expiry: u.warranty_expiry,
      created_at: fmtManila(u.created_at),
      updated_at: fmtManila(u.updated_at),
      archived_at: fmtManila(u.archived_at),
      archive_reason: u.archive_reason || null,
      model_name: model.model_name || null,
      screen_size: model.screen_size || null,
      screen_displays: model.screen_displays || null,
      touch_capability: model.touch_capability || null,
      orientation: model.orientation || null,
      indoor_outdoor: model.indoor_outdoor || null,
      os_name: model.operating_systems ? model.operating_systems.name : null,
      category_name: model.categories ? model.categories.name : null,
      location_id: u.locations ? u.locations.id : null,
      location_name: u.locations ? u.locations.name : null,
      sale_id: sale ? sale.id : null,
      customer_name: sale ? sale.customer_name : null,
      contact_person: sale ? sale.contact_person : null,
      contact_number: sale ? sale.contact_number : null,
      sale_date: sale ? sale.sale_date : null,
      warranty_start: sale ? sale.warranty_start : null,
      warranty_end: sale ? sale.warranty_end : null,
      warranty_notes: sale ? sale.warranty_notes : null,
      sale_notes: sale ? sale.notes : null,
      installation_location_id: sale ? sale.installation_location_id : null,
      installation_location: sale?.locations ? sale.locations.name : null,
      active_rental_id: activeRental ? activeRental.id : null,
      rental_client_name: activeRental ? activeRental.client_name : null,
      rental_due_date: activeRental ? activeRental.expected_return_date : null,
      open_repairs: openRepairs.length,
      last_repaired: fmtManila(lastRepaired),
      current_issue: openRepairs[0] ? openRepairs[0].issue_description : null,
      active_repair_id: statusSortedOpen[0] ? statusSortedOpen[0].id : null,
      repair_status: statusSortedOpen[0]
        ? statusSortedOpen[0].repair_status
        : null,
      features,
      feature_ids: features.map((f) => f.id),
    };
  }

  async function handleUnits(method, params, options) {
    const sb = getClient();
    const soldOnly = params.get("sold") === "1";
    const unitSelect = `
      *,
      item_models(
        model_name, screen_size, screen_displays, touch_capability, orientation, indoor_outdoor,
        default_processor, default_ram, default_storage_capacity, default_os_version, default_architecture,
        operating_systems(name), categories(name)
      ),
      locations!item_units_current_location_id_fkey(id, name),
      screen_sales${soldOnly ? "!inner" : ""}(id, customer_name, contact_person, contact_number, sale_date, warranty_start, warranty_end, warranty_notes, notes, installation_location_id, locations(name)),
      screen_rentals(id, client_name, expected_return_date, contract_ref, rental_status),
      maintenance_logs(id, repair_status, issue_description, reported_at, resolved_at),
      item_unit_features(is_enabled, features(id, name))
    `;

    if (method === "GET") {
      await requireSessionUser();
      const action = params.get("action") || "";

      if (action === "next_asset_tag") {
        const modelId = Number(params.get("model_id"));
        if (!Number.isInteger(modelId) || modelId < 1) {
          return jsonResponse(400, {
            success: false,
            error: "Select a valid screen type.",
          });
        }
        const { data, error } = await sb.rpc("next_unit_asset_tag", {
          p_model_id: modelId,
          p_lock: false,
        });
        if (error) {
          const mapped = mapDbError(error);
          return jsonResponse(mapped.status, { success: false, error: mapped.error });
        }
        return jsonResponse(200, { success: true, ...(data || {}) });
      }

      if (params.has("id")) {
        const { data, error } = await sb
          .from("item_units")
          .select(unitSelect)
          .eq("id", params.get("id"))
          .maybeSingle();
        if (error) throw mapDbError(error);
        if (!data) {
          return jsonResponse(404, { success: false, error: "Screen not found." });
        }
        return jsonResponse(200, { success: true, unit: formatUnitRow(data) });
      }

      if (params.has("code")) {
        const code = sanitizeSearchTerm(params.get("code"));
        if (!code) {
          return jsonResponse(400, { success: false, error: "Code is required." });
        }
        const { data, error } = await sb
          .from("item_units")
          .select(unitSelect)
          .or(`asset_tag.ilike.${code},serial_number.ilike.${code}`)
          .limit(1)
          .maybeSingle();
        if (error) throw mapDbError(error);
        if (!data) {
          return jsonResponse(404, { success: false, error: "Screen not found." });
        }
        return jsonResponse(200, { success: true, unit: formatUnitRow(data) });
      }

      const safeSearch = sanitizeSearchTerm(params.get("search"));
      let openRepairUnitIds = null;
      if (params.get("open_repairs") === "1") {
        const { data: openRows, error: oErr } = await sb
          .from("maintenance_logs")
          .select("item_unit_id")
          .neq("repair_status", "resolved");
        if (oErr) throw mapDbError(oErr);
        openRepairUnitIds = Array.from(
          new Set((openRows || []).map((r) => r.item_unit_id)),
        );
        if (!openRepairUnitIds.length) {
          return jsonResponse(200, {
            success: true,
            units: [],
            total: 0,
            page: 1,
            per_page: 30,
            total_pages: 1,
          });
        }
      }

      let matchingModelIds = [];
      let matchingSaleUnitIds = [];
      if (safeSearch) {
        const [mRes, sRes] = await Promise.all([
          sb
            .from("item_models")
            .select("id")
            .or(`model_name.ilike.%${safeSearch}%,screen_size.ilike.%${safeSearch}%`),
          sb
            .from("screen_sales")
            .select("item_unit_id")
            .or(`customer_name.ilike.%${safeSearch}%,contact_person.ilike.%${safeSearch}%`),
        ]);
        matchingModelIds = (mRes.data || []).map((x) => x.id);
        matchingSaleUnitIds = (sRes.data || []).map((x) => x.item_unit_id);
      }

      let query = sb.from("item_units").select(unitSelect, { count: "exact" });

      if (params.get("model_id")) {
        query = query.eq("item_model_id", params.get("model_id"));
      }
      if (params.get("location_id")) {
        query = query.eq("current_location_id", params.get("location_id"));
      }
      if (params.get("status")) {
        query = query.eq("status", params.get("status"));
      }
      if (params.get("not_retired") === "1") {
        query = query.neq("status", "retired");
      }
      if (params.get("unsold_only") === "1") {
        query = query.neq("status", "sold");
      }
      if (openRepairUnitIds) {
        query = query.in("id", openRepairUnitIds);
      }
      if (safeSearch) {
        const clauses = [
          `asset_tag.ilike.%${safeSearch}%`,
          `serial_number.ilike.%${safeSearch}%`,
          `processor.ilike.%${safeSearch}%`,
          `ram.ilike.%${safeSearch}%`,
          `storage_capacity.ilike.%${safeSearch}%`,
          `os_version.ilike.%${safeSearch}%`,
          `architecture.ilike.%${safeSearch}%`,
        ];
        if (matchingModelIds.length) {
          clauses.push(`item_model_id.in.(${matchingModelIds.join(",")})`);
        }
        if (matchingSaleUnitIds.length) {
          clauses.push(`id.in.(${matchingSaleUnitIds.join(",")})`);
        }
        query = query.or(clauses.join(","));
      }

      const sortMap = {
        asset_tag: "asset_tag",
        serial_number: "serial_number",
        status: "status",
        condition_status: "condition_status",
        warranty_expiry: "warranty_expiry",
        purchase_date: "purchase_date",
        created_at: "created_at",
      };
      const sortCol = sortMap[params.get("sort_key")] || "created_at";
      const sortAsc = params.get("sort_dir") === "asc";
      query = query.order(sortCol, { ascending: sortAsc }).order("id", { ascending: false });

      const perPageRaw = Number(params.get("per_page") || 30);
      const perPage = Math.min(1000, Math.max(1, Number.isFinite(perPageRaw) ? perPageRaw : 30));
      const page = Math.max(1, Number(params.get("page") || 1));
      const from = (page - 1) * perPage;
      const to = from + perPage - 1;

      const { data, count, error } = await query.range(from, to);
      if (error) throw mapDbError(error);

      const total = count || 0;
      return jsonResponse(200, {
        success: true,
        units: (data || []).map(formatUnitRow),
        total,
        page,
        per_page: perPage,
        total_pages: Math.max(1, Math.ceil(total / perPage)),
      });
    }

    if (method === "POST" || method === "PUT") {
      await requireSessionUser(["admin", "staff"]);
      const input = await parseBody(options);
      const action = params.get("action") || "";

      if (method === "POST" && action === "retire") {
        await requireSessionUser(["admin"]);
        const { data, error } = await sb.rpc("retire_screen", {
          p_input: input,
        });
        if (error) {
          const mapped = mapDbError(error);
          return jsonResponse(mapped.status, { success: false, error: mapped.error });
        }
        return jsonResponse(200, { success: true, ...(data || {}) });
      }

      if (method === "POST" && action === "restore") {
        await requireSessionUser(["admin"]);
        const { data, error } = await sb.rpc("restore_retired_screen", {
          p_input: input,
        });
        if (error) {
          const mapped = mapDbError(error);
          return jsonResponse(mapped.status, { success: false, error: mapped.error });
        }
        return jsonResponse(200, { success: true, ...(data || {}) });
      }

      if (method === "POST" && action === "batch") {
        const { data, error } = await sb.rpc("save_screen_batch", {
          p_input: input,
        });
        if (error) {
          const mapped = mapDbError(error);
          if (error.code === "23505") {
            mapped.error = "One of the serial numbers in this batch already exists.";
          }
          return jsonResponse(mapped.status, { success: false, error: mapped.error });
        }
        return jsonResponse(201, { success: true, ...(data || {}) });
      }

      const isEdit = method === "PUT";
      const { data, error } = await sb.rpc("save_screen", {
        p_input: input,
        p_is_edit: isEdit,
      });
      if (error) {
        const mapped = mapDbError(error);
        if (error.code === "23505" && !/Must remain Sold|Resolve|Use Move|Return/i.test(mapped.error)) {
          mapped.error = "That serial number or asset tag already exists.";
        }
        return jsonResponse(mapped.status, {
          success: false,
          error: mapped.error,
        });
      }
      return jsonResponse(isEdit ? 200 : 201, {
        success: true,
        id: data.id,
        asset_tag: data.asset_tag,
        serial_number: data.serial_number,
      });
    }

    if (method === "DELETE") {
      await requireSessionUser(["admin"]);
      return jsonResponse(409, {
        success: false,
        error: "Screens are retained for tracking. Set unused screens to Retired instead.",
      });
    }

    return jsonResponse(405, { success: false, error: "Method not allowed." });
  }

  async function handleMovements(method, params, options) {
    if (method !== "POST") {
      return jsonResponse(405, { success: false, error: "Method not allowed." });
    }
    await requireSessionUser(["admin", "staff"]);
    const input = await parseBody(options);
    const action = params.get("action") || "";

    if (action === "bulk") {
      const { data, error } = await getClient().rpc("bulk_move_screens", {
        p_input: input,
      });
      if (error) {
        const mapped = mapDbError(error);
        return jsonResponse(mapped.status, { success: false, error: mapped.error });
      }
      return jsonResponse(201, { success: true, ...(data || {}) });
    }

    const { data, error } = await getClient().rpc("record_screen_movement", {
      p_input: input,
    });
    if (error) {
      const mapped = mapDbError(error);
      return jsonResponse(mapped.status, { success: false, error: mapped.error });
    }
    return jsonResponse(data?.replayed ? 200 : 201, {
      success: true,
      ...(data || {}),
    });
  }

  async function handleRentals(method, params, options) {
    const sb = getClient();
    const action = params.get("action") || "";
    const rentalSelect = `
      *,
      locations(id, name),
      profiles:created_by(name),
      item_units(id, asset_tag, serial_number, status, condition_status, item_models(model_name, screen_size))
    `;

    function formatRentalRow(r) {
      const unit = r.item_units || {};
      const model = unit.item_models || {};
      const todayStr = todayManila();
      const isOverdue =
        r.rental_status === "active" && r.expected_return_date < todayStr;
      const isDueSoon =
        r.rental_status === "active" &&
        r.expected_return_date >= todayStr &&
        r.expected_return_date <= addDaysIso(todayStr, 3);
      return {
        id: r.id,
        item_unit_id: r.item_unit_id,
        asset_tag: unit.asset_tag || null,
        serial_number: unit.serial_number || null,
        screen_status: unit.status || null,
        condition_status: unit.condition_status || null,
        model_name: model.model_name || null,
        screen_size: model.screen_size || null,
        client_name: r.client_name,
        site_location_id: r.site_location_id,
        site_location_name: r.locations ? r.locations.name : null,
        contact_person: r.contact_person,
        contact_number: r.contact_number,
        start_date: r.start_date,
        expected_return_date: r.expected_return_date,
        returned_at: fmtManila(r.returned_at),
        contract_ref: r.contract_ref,
        rental_status: r.rental_status,
        is_overdue: isOverdue,
        is_due_soon: isDueSoon,
        notes: r.notes,
        created_by_name: r.profiles ? r.profiles.name : null,
        created_at: fmtManila(r.created_at),
      };
    }

    if (method === "GET") {
      await requireSessionUser();
      if (params.has("id")) {
        const { data, error } = await sb
          .from("screen_rentals")
          .select(rentalSelect)
          .eq("id", params.get("id"))
          .maybeSingle();
        if (error) throw mapDbError(error);
        if (!data) {
          return jsonResponse(404, { success: false, error: "Rental not found." });
        }
        return jsonResponse(200, { success: true, rental: formatRentalRow(data) });
      }

      const todayStr = todayManila();
      const dueSoonStr = addDaysIso(todayStr, 3);
      const [activeCnt, overdueCnt, soonCnt, returnedCnt] = await Promise.all([
        sb.from("screen_rentals").select("*", { count: "exact", head: true }).eq("rental_status", "active"),
        sb.from("screen_rentals").select("*", { count: "exact", head: true }).eq("rental_status", "active").lt("expected_return_date", todayStr),
        sb.from("screen_rentals").select("*", { count: "exact", head: true }).eq("rental_status", "active").gte("expected_return_date", todayStr).lte("expected_return_date", dueSoonStr),
        sb.from("screen_rentals").select("*", { count: "exact", head: true }).eq("rental_status", "returned"),
      ]);

      const safeSearch = sanitizeSearchTerm(params.get("search"));
      let matchingUnitIds = [];
      if (safeSearch) {
        const { data: uRows } = await sb
          .from("item_units")
          .select("id")
          .or(`asset_tag.ilike.%${safeSearch}%,serial_number.ilike.%${safeSearch}%`);
        matchingUnitIds = (uRows || []).map((x) => x.id);
      }

      let query = sb.from("screen_rentals").select(rentalSelect, { count: "exact" });
      const status = params.get("status") || "";
      if (status === "active") {
        query = query.eq("rental_status", "active");
      } else if (status === "overdue") {
        query = query.eq("rental_status", "active").lt("expected_return_date", todayStr);
      } else if (status === "due_soon") {
        query = query
          .eq("rental_status", "active")
          .gte("expected_return_date", todayStr)
          .lte("expected_return_date", dueSoonStr);
      } else if (status === "returned") {
        query = query.eq("rental_status", "returned");
      }

      if (params.get("location_id")) {
        query = query.eq("site_location_id", params.get("location_id"));
      }
      if (safeSearch) {
        const clauses = [
          `client_name.ilike.%${safeSearch}%`,
          `contact_person.ilike.%${safeSearch}%`,
          `contract_ref.ilike.%${safeSearch}%`,
        ];
        if (matchingUnitIds.length) {
          clauses.push(`item_unit_id.in.(${matchingUnitIds.join(",")})`);
        }
        query = query.or(clauses.join(","));
      }

      const sortMap = {
        client_name: "client_name",
        start_date: "start_date",
        expected_return_date: "expected_return_date",
        rental_status: "rental_status",
      };
      const sortCol = sortMap[params.get("sort_key")] || "expected_return_date";
      const sortAsc = params.get("sort_dir")
        ? params.get("sort_dir") === "asc"
        : true;
      query = query.order(sortCol, { ascending: sortAsc }).order("id", { ascending: false });

      const perPage = Math.min(1000, Math.max(1, Number(params.get("per_page") || 30)));
      const page = Math.max(1, Number(params.get("page") || 1));
      const from = (page - 1) * perPage;

      const { data, count, error } = await query.range(from, from + perPage - 1);
      if (error) throw mapDbError(error);

      const total = count || 0;
      return jsonResponse(200, {
        success: true,
        rentals: (data || []).map(formatRentalRow),
        total,
        page,
        per_page: perPage,
        total_pages: Math.max(1, Math.ceil(total / perPage)),
        stats: {
          active: activeCnt.count || 0,
          overdue: overdueCnt.count || 0,
          due_soon: soonCnt.count || 0,
          returned: returnedCnt.count || 0,
        },
      });
    }

    if (method === "POST" || method === "PUT") {
      await requireSessionUser(["admin", "staff"]);
      const input = await parseBody(options);
      if (action === "extend") {
        const { data, error } = await sb.rpc("extend_screen_rental", { p_input: input });
        if (error) {
          const mapped = mapDbError(error);
          return jsonResponse(mapped.status, { success: false, error: mapped.error });
        }
        return jsonResponse(200, { success: true, ...(data || {}) });
      }
      if (action === "return") {
        const { data, error } = await sb.rpc("return_screen_rental", { p_input: input });
        if (error) {
          const mapped = mapDbError(error);
          return jsonResponse(mapped.status, { success: false, error: mapped.error });
        }
        return jsonResponse(200, { success: true, ...(data || {}) });
      }
      const isEdit = method === "PUT";
      const { data, error } = await sb.rpc("save_screen_rental", {
        p_input: input,
        p_is_edit: isEdit,
      });
      if (error) {
        const mapped = mapDbError(error);
        return jsonResponse(mapped.status, { success: false, error: mapped.error });
      }
      return jsonResponse(isEdit ? 200 : 201, { success: true, ...(data || {}) });
    }

    return jsonResponse(405, { success: false, error: "Method not allowed." });
  }

  async function handleSales(method, options) {
    if (!["POST", "PUT"].includes(method)) {
      return jsonResponse(405, { success: false, error: "Method not allowed." });
    }
    await requireSessionUser(["admin", "staff"]);
    const input = await parseBody(options);
    const isEdit = method === "PUT";
    const { data, error } = await getClient().rpc("save_screen_sale", {
      p_input: input,
      p_is_edit: isEdit,
    });
    if (error) {
      const mapped = mapDbError(error);
      return jsonResponse(mapped.status, { success: false, error: mapped.error });
    }
    return jsonResponse(isEdit ? 200 : 201, {
      success: true,
      item_unit_id: data.item_unit_id,
    });
  }

  function formatRepairRow(ml) {
    const unit = ml.item_units || {};
    const model = unit.item_models || {};
    const sale = Array.isArray(unit.screen_sales)
      ? unit.screen_sales[0]
      : unit.screen_sales;
    const partsUsed = (ml.repair_parts || [])
      .filter((rp) => Number(rp.quantity || 0) > 0 && rp.parts)
      .map((rp) => ({
        part_id: Number(rp.part_id),
        quantity: Number(rp.quantity),
        part_name: rp.parts.part_name,
        available_qty: Number(rp.parts.quantity || 0),
        location_name: rp.parts.locations ? rp.parts.locations.name : null,
      }))
      .sort((a, b) => a.part_name.localeCompare(b.part_name));

    const reportedIso = ml.reported_at ? String(ml.reported_at).slice(0, 10) : null;
    const isAging =
      ml.repair_status !== "resolved" &&
      reportedIso &&
      reportedIso <= addDaysIso(todayManila(), -7);
    const needsMove =
      ml.repair_status !== "resolved" &&
      Number(unit.current_location_id || 0) !== Number(ml.repair_location_id || 0);

    return {
      id: ml.id,
      item_unit_id: ml.item_unit_id,
      client_name: ml.client_name,
      contact_person: ml.contact_person,
      contact_number: ml.contact_number,
      color: ml.color,
      warranty_status: ml.warranty_status,
      defective_part: ml.defective_part,
      reported_by: ml.reported_by,
      issue_description: ml.issue_description,
      repair_status: ml.repair_status,
      technician: ml.technician,
      reported_at: fmtManila(ml.reported_at),
      resolved_at: fmtManila(ml.resolved_at),
      resolution_notes: ml.resolution_notes,
      remarks: ml.remarks,
      return_status: ml.return_status,
      repair_mode: ml.repair_mode,
      repair_location_id: ml.repair_location_id,
      reported_by_name: ml.profiles ? ml.profiles.name : null,
      asset_tag: unit.asset_tag || null,
      serial_number: unit.serial_number || null,
      screen_status: unit.status || null,
      unit_location_id: unit.current_location_id || null,
      sale_customer: sale ? sale.customer_name : null,
      repair_location_name: ml.locations ? ml.locations.name : null,
      model_name: model.model_name || null,
      screen_size: model.screen_size || null,
      category_name: model.categories ? model.categories.name : null,
      parts_used: partsUsed,
      is_aging: Boolean(isAging),
      needs_move: Boolean(needsMove),
    };
  }

  async function notifyRepairEmail(repairResult) {
    try {
      const sb = getClient();
      const { data: sessionData } = await sb.auth.getSession();
      const accessToken = sessionData?.session?.access_token;
      const config = window.FUTECH_SUPABASE_CONFIG;
      if (!accessToken || !config?.url) return null;

      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 4000);
      try {
        const resp = await nativeFetch(
          `${config.url}/functions/v1/repair-notifications`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              apikey: config.publishableKey,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              repair_id: repairResult.id,
              is_new: repairResult.is_new,
              previous_status: repairResult.previous_status,
            }),
            signal: controller.signal,
          },
        );
        return await resp.json().catch(() => null);
      } finally {
        window.clearTimeout(timer);
      }
    } catch (_) {
      return null;
    }
  }

  async function handleMaintenance(method, params, options) {
    const sb = getClient();
    const repairSelect = `
      *,
      profiles(name),
      locations(name),
      item_units(asset_tag, serial_number, status, current_location_id, item_models(model_name, screen_size, categories(name)), screen_sales(customer_name)),
      repair_parts(part_id, quantity, parts(id, part_name, quantity, locations(name)))
    `;

    if (method === "GET") {
      await requireSessionUser();
      if (params.has("id")) {
        const { data, error } = await sb
          .from("maintenance_logs")
          .select(repairSelect)
          .eq("id", params.get("id"))
          .maybeSingle();
        if (error) throw mapDbError(error);
        if (!data) {
          return jsonResponse(404, { success: false, error: "Repair not found." });
        }
        return jsonResponse(200, { success: true, log: formatRepairRow(data) });
      }

      if (params.has("history_for_unit")) {
        let hQuery = sb
          .from("maintenance_logs")
          .select(repairSelect)
          .eq("item_unit_id", params.get("history_for_unit"))
          .order("reported_at", { ascending: false })
          .order("id", { ascending: false });
        if (params.get("exclude_id")) {
          hQuery = hQuery.neq("id", params.get("exclude_id"));
        }
        const { data, error } = await hQuery.limit(50);
        if (error) throw mapDbError(error);
        return jsonResponse(200, {
          success: true,
          logs: (data || []).map(formatRepairRow),
        });
      }

      const safeSearch = sanitizeSearchTerm(params.get("search"));
      let matchingUnitIds = [];
      if (safeSearch) {
        const { data: uRows } = await sb
          .from("item_units")
          .select("id")
          .or(`asset_tag.ilike.%${safeSearch}%,serial_number.ilike.%${safeSearch}%`);
        matchingUnitIds = (uRows || []).map((x) => x.id);
      }

      let query = sb.from("maintenance_logs").select(repairSelect, { count: "exact" });
      if (params.get("unit_id")) query = query.eq("item_unit_id", params.get("unit_id"));
      if (params.get("status")) query = query.eq("repair_status", params.get("status"));

      const alertFilter = params.get("alert") || "";
      if (alertFilter === "aging") {
        query = query
          .neq("repair_status", "resolved")
          .lte("reported_at", `${addDaysIso(todayManila(), -7)}T23:59:59+08:00`);
      } else if (alertFilter === "unassigned") {
        query = query
          .neq("repair_status", "resolved")
          .or("technician.is.null,technician.eq.");
      } else if (alertFilter === "needs_move") {
        query = query.neq("repair_status", "resolved");
      }

      if (safeSearch) {
        const clauses = [
          `issue_description.ilike.%${safeSearch}%`,
          `client_name.ilike.%${safeSearch}%`,
          `technician.ilike.%${safeSearch}%`,
        ];
        if (matchingUnitIds.length) {
          clauses.push(`item_unit_id.in.(${matchingUnitIds.join(",")})`);
        }
        query = query.or(clauses.join(","));
      }

      const sortMap = {
        reported_at: "reported_at",
        repair_status: "repair_status",
        technician: "technician",
        client_name: "client_name",
      };
      const sortCol = sortMap[params.get("sort_key")] || "reported_at";
      const sortAsc = params.get("sort_dir") === "asc";
      query = query.order(sortCol, { ascending: sortAsc }).order("id", { ascending: false });

      const perPage = Math.min(1000, Math.max(1, Number(params.get("per_page") || 30)));
      const page = Math.max(1, Number(params.get("page") || 1));
      const from = (page - 1) * perPage;

      const { data, count, error } = await query.range(from, from + perPage - 1);
      if (error) throw mapDbError(error);

      let logs = (data || []).map(formatRepairRow);
      if (alertFilter === "needs_move") {
        logs = logs.filter((l) => l.needs_move);
      }
      const total = alertFilter === "needs_move" ? logs.length : count || 0;

      return jsonResponse(200, {
        success: true,
        logs,
        total,
        page,
        per_page: perPage,
        total_pages: Math.max(1, Math.ceil(total / perPage)),
      });
    }

    if (method === "POST" || method === "PUT") {
      await requireSessionUser(["admin", "staff"]);
      const input = await parseBody(options);
      const isEdit = method === "PUT";
      const { data, error } = await sb.rpc("save_repair_record", {
        p_input: input,
        p_is_edit: isEdit,
      });
      if (error) {
        const mapped = mapDbError(error);
        return jsonResponse(mapped.status, {
          success: false,
          error: mapped.error,
        });
      }

      let emailNotice = null;
      if (data && (data.is_new || data.status_changed)) {
        const res = await notifyRepairEmail(data);
        if (res && res.emailed) {
          emailNotice = `Email alert sent to ${res.recipients_count} team member(s).`;
        } else if (res && res.reason) {
          emailNotice = res.reason;
        }
      }

      return jsonResponse(isEdit ? 200 : 201, {
        success: true,
        id: data.id,
        unit_status: data.unit_status,
        open_repairs: data.open_repairs,
        email_notice: emailNotice,
      });
    }

    if (method === "DELETE") {
      await requireSessionUser(["admin"]);
      return jsonResponse(409, {
        success: false,
        error: "Repair records are retained as screen history.",
      });
    }

    return jsonResponse(405, { success: false, error: "Method not allowed." });
  }

  async function handleParts(method, params, options) {
    const sb = getClient();
    const action = params.get("action") || "";

    if (method === "GET") {
      await requireSessionUser();
      if (action === "meta") {
        const { data, error } = await sb
          .from("locations")
          .select("id, name")
          .order("name", { ascending: true });
        if (error) throw mapDbError(error);
        return jsonResponse(200, {
          success: true,
          csrf_token: "supabase-jwt",
          locations: data || [],
        });
      }

      if (action === "history") {
        const partId = Number(params.get("part_id"));
        if (!Number.isInteger(partId) || partId < 1) {
          return jsonResponse(400, { success: false, error: "Invalid part ID." });
        }
        const { count, error: cErr } = await sb
          .from("part_stock_movements")
          .select("*", { count: "exact", head: true })
          .eq("part_id", partId);
        if (cErr) throw mapDbError(cErr);

        const total = count || 0;
        const totalPages = Math.max(1, Math.ceil(total / 25));
        const page = Math.min(totalPages, Math.max(1, Number(params.get("page") || 1)));
        const offset = (page - 1) * 25;

        const { data, error } = await sb
          .from("part_stock_movements")
          .select(
            "id, movement_type, quantity, balance_before, balance_after, reason, performed_by_name, repair_id, created_at",
          )
          .eq("part_id", partId)
          .order("id", { ascending: false })
          .range(offset, offset + 24);
        if (error) throw mapDbError(error);

        return jsonResponse(200, {
          success: true,
          movements: (data || []).map((m) => ({
            ...m,
            created_at: fmtManila(m.created_at),
          })),
          page,
          total_pages: totalPages,
        });
      }

      if (params.has("id")) {
        const { data, error } = await sb
          .from("parts")
          .select("id, part_name, location_id, quantity, reorder_level, notes, created_at, updated_at, locations(name)")
          .eq("id", params.get("id"))
          .maybeSingle();
        if (error) throw mapDbError(error);
        if (!data) {
          return jsonResponse(404, { success: false, error: "Part not found." });
        }
        return jsonResponse(200, {
          success: true,
          part: {
            id: data.id,
            part_name: data.part_name,
            location_id: data.location_id,
            quantity: data.quantity,
            reorder_level: data.reorder_level || 0,
            notes: data.notes,
            created_at: fmtManila(data.created_at),
            updated_at: fmtManila(data.updated_at),
            location_name: data.locations ? data.locations.name : null,
          },
        });
      }

      const [statRowsRes, filteredRes] = await Promise.all([
        sb.from("parts").select("quantity, reorder_level"),
        (() => {
          let q = sb
            .from("parts")
            .select(
              "id, part_name, location_id, quantity, reorder_level, notes, created_at, updated_at, locations(name)",
              { count: "exact" },
            );
          const safeSearch = sanitizeSearchTerm(params.get("search"));
          if (safeSearch) {
            q = q.or(`part_name.ilike.%${safeSearch}%,notes.ilike.%${safeSearch}%`);
          }
          const loc = params.get("location_id") || "";
          if (loc === "unassigned") q = q.is("location_id", null);
          else if (loc) q = q.eq("location_id", loc);

          const status = params.get("status") || "";
          if (status === "available") q = q.gt("quantity", 0);
          else if (status === "empty") q = q.eq("quantity", 0);

          const sortMap = {
            part_name: "part_name",
            quantity: "quantity",
            reorder_level: "reorder_level",
            updated_at: "updated_at",
          };
          const sortCol = sortMap[params.get("sort_key")] || "part_name";
          const sortAsc = params.get("sort_dir")
            ? params.get("sort_dir") === "asc"
            : sortCol === "part_name";
          q = q.order(sortCol, { ascending: sortAsc }).order("id", { ascending: true });

          if (status === "low_stock" || params.get("low_stock") === "1") {
            return q.range(0, 999);
          }
          const perPage = Math.min(1000, Math.max(1, Number(params.get("per_page") || 25)));
          const page = Math.max(1, Number(params.get("page") || 1));
          const offset = (page - 1) * perPage;
          return q.range(offset, offset + perPage - 1);
        })(),
      ]);

      if (statRowsRes.error) throw mapDbError(statRowsRes.error);
      if (filteredRes.error) throw mapDbError(filteredRes.error);

      const statRows = statRowsRes.data || [];
      const stats = {
        entries: statRows.length,
        available: statRows.reduce((s, p) => s + Number(p.quantity || 0), 0),
        empty: statRows.filter((p) => Number(p.quantity || 0) === 0).length,
        low_stock: statRows.filter(
          (p) => Number(p.reorder_level || 0) > 0 && Number(p.quantity || 0) <= Number(p.reorder_level || 0),
        ).length,
      };

      let partsList = (filteredRes.data || []).map((p) => ({
        id: p.id,
        part_name: p.part_name,
        location_id: p.location_id,
        quantity: p.quantity,
        reorder_level: p.reorder_level || 0,
        is_low_stock:
          Number(p.reorder_level || 0) > 0 &&
          Number(p.quantity || 0) <= Number(p.reorder_level || 0),
        notes: p.notes,
        created_at: fmtManila(p.created_at),
        updated_at: fmtManila(p.updated_at),
        location_name: p.locations ? p.locations.name : null,
      }));

      const lowOnly = params.get("status") === "low_stock" || params.get("low_stock") === "1";
      let total = filteredRes.count || 0;
      const perPage = Math.min(1000, Math.max(1, Number(params.get("per_page") || 25)));
      const page = Math.max(1, Number(params.get("page") || 1));
      if (lowOnly) {
        partsList = partsList.filter((p) => p.is_low_stock);
        total = partsList.length;
        const off = (page - 1) * perPage;
        partsList = partsList.slice(off, off + perPage);
      }

      return jsonResponse(200, {
        success: true,
        parts: partsList,
        total,
        page,
        total_pages: Math.max(1, Math.ceil(total / perPage)),
        stats,
      });
    }

    if (method === "POST" || method === "PUT") {
      await requireSessionUser(["admin", "staff"]);
      const input = await parseBody(options);

      if (method === "PUT") {
        const { error } = await sb.rpc("update_part", { p_input: input });
        if (error) {
          const mapped = mapDbError(error);
          if (error.code === "23505" && /uq_parts/i.test(mapped.error)) {
            mapped.error =
              "A part with this name already exists at that location.";
          }
          return jsonResponse(mapped.status, { success: false, error: mapped.error });
        }
        return jsonResponse(200, { success: true });
      }

      if (action === "movement") {
        const { data, error } = await sb.rpc("move_part_stock", { p_input: input });
        if (error) {
          const mapped = mapDbError(error);
          return jsonResponse(mapped.status, { success: false, error: mapped.error });
        }
        return jsonResponse(200, { success: true, ...data });
      }

      if (action === "") {
        const { data, error } = await sb.rpc("create_part", { p_input: input });
        if (error) {
          const mapped = mapDbError(error);
          if (error.code === "23505") {
            mapped.error = "A part with this name already exists at that location.";
          }
          return jsonResponse(mapped.status, { success: false, error: mapped.error });
        }
        return jsonResponse(201, { success: true, id: data.id });
      }

      return jsonResponse(404, { success: false, error: "Unknown action." });
    }

    return jsonResponse(405, { success: false, error: "Method not allowed." });
  }

  async function handleAttachments(method, params, options) {
    const sb = getClient();

    if (method === "GET") {
      await requireSessionUser();
      const entityType = params.get("entity_type") || "";
      const entityId = Number(params.get("entity_id") || 0);
      if (!entityType || !Number.isInteger(entityId) || entityId < 1) {
        return jsonResponse(400, { success: false, error: "Invalid attachment query." });
      }
      const { data, error } = await sb
        .from("entity_attachments")
        .select("*")
        .eq("entity_type", entityType)
        .eq("entity_id", entityId)
        .order("created_at", { ascending: false });
      if (error) throw mapDbError(error);

      const rows = data || [];
      const paths = rows.map((r) => r.storage_path);
      const urlMap = new Map();
      if (paths.length) {
        const { data: signed } = await sb.storage
          .from("inventory-attachments")
          .createSignedUrls(paths, 3600);
        for (const entry of signed || []) {
          if (entry.path && entry.signedUrl) urlMap.set(entry.path, entry.signedUrl);
        }
      }

      return jsonResponse(200, {
        success: true,
        attachments: rows.map((r) => ({
          id: r.id,
          entity_type: r.entity_type,
          entity_id: r.entity_id,
          storage_path: r.storage_path,
          file_name: r.file_name,
          mime_type: r.mime_type,
          size_bytes: r.size_bytes,
          created_at: fmtManila(r.created_at),
          signed_url: urlMap.get(r.storage_path) || null,
        })),
      });
    }

    if (method === "POST") {
      await requireSessionUser(["admin", "staff"]);
      const input = await parseBody(options);
      const { data, error } = await sb.rpc("register_attachment", { p_input: input });
      if (error) {
        const mapped = mapDbError(error);
        return jsonResponse(mapped.status, { success: false, error: mapped.error });
      }
      return jsonResponse(201, { success: true, id: data.id });
    }

    if (method === "DELETE") {
      await requireSessionUser(["admin", "staff"]);
      const id = Number(params.get("id") || 0);
      if (!Number.isInteger(id) || id < 1) {
        return jsonResponse(400, { success: false, error: "Invalid attachment ID." });
      }
      const { data: row, error: fetchErr } = await sb
        .from("entity_attachments")
        .select("storage_path")
        .eq("id", id)
        .maybeSingle();
      if (fetchErr) throw mapDbError(fetchErr);
      if (!row) {
        return jsonResponse(404, { success: false, error: "Attachment not found." });
      }
      const { error: delErr } = await sb
        .from("entity_attachments")
        .delete()
        .eq("id", id);
      if (delErr) throw mapDbError(delErr);

      if (row.storage_path) {
        await sb.storage
          .from("inventory-attachments")
          .remove([row.storage_path])
          .catch(() => {});
      }
      return jsonResponse(200, { success: true });
    }

    return jsonResponse(405, { success: false, error: "Method not allowed." });
  }

  async function handleHistory(method, params) {
    if (method !== "GET") {
      return jsonResponse(405, { success: false, error: "Method not allowed." });
    }
    await requireSessionUser();
    const sb = getClient();
    const unitId = Number(params.get("unit_id"));
    if (!Number.isInteger(unitId) || unitId < 1) {
      return jsonResponse(400, { success: false, error: "Invalid screen." });
    }

    const { data: unitRow, error: uErr } = await sb
      .from("item_units")
      .select("id, asset_tag, serial_number")
      .eq("id", unitId)
      .maybeSingle();
    if (uErr) throw mapDbError(uErr);
    if (!unitRow) {
      return jsonResponse(404, { success: false, error: "Screen not found." });
    }

    const filter = params.get("type") || "all";
    let query = sb
      .from("screen_events")
      .select("*", { count: "exact" })
      .eq("item_unit_id", unitId);

    if (filter === "movements") {
      query = query.in("event_type", [
        "demo_out",
        "rental_out",
        "rental_returned",
        "rental_extended",
        "rental_updated",
        "deploy",
        "transfer",
        "pullout",
        "return_customer",
        "screen_retired",
        "screen_restored",
        "legacy_movement",
      ]);
    } else if (filter === "rentals") {
      query = query.in("event_type", [
        "rental_out",
        "rental_returned",
        "rental_extended",
        "rental_updated",
      ]);
    } else if (filter === "repairs") {
      query = query.like("event_type", "repair_%");
    } else if (filter === "sales") {
      query = query.in("event_type", ["sold", "sale_updated"]);
    } else if (filter !== "all") {
      return jsonResponse(400, { success: false, error: "Invalid history filter." });
    }

    const page = Math.max(1, Number(params.get("page") || 1));
    const offset = (page - 1) * 50;
    const { data, count, error } = await query
      .order("occurred_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + 49);
    if (error) throw mapDbError(error);

    const total = count || 0;
    return jsonResponse(200, {
      success: true,
      asset_tag: unitRow.asset_tag,
      serial_number: unitRow.serial_number,
      events: (data || []).map((e) => ({
        ...e,
        details: e.details || {},
        occurred_at: fmtManila(e.occurred_at),
        recorded_at: fmtManila(e.recorded_at),
      })),
      page,
      total,
      total_pages: Math.ceil(total / 50),
    });
  }

  async function handleActivityLogs(method, params) {
    if (method !== "GET") {
      return jsonResponse(405, { success: false, error: "Method not allowed." });
    }
    await requireSessionUser(["admin"]);
    const sb = getClient();

    const userId = params.get("user_id") || "";
    const actionType = params.get("action_type") || "";
    const dateFrom = params.get("date_from") || "";
    const dateTo = params.get("date_to") || "";
    const page = Math.max(1, Number(params.get("page") || 1));
    const perPage = Math.min(1000, Math.max(1, Number(params.get("per_page") || 50)));
    const offset = (page - 1) * perPage;

    let query = sb
      .from("activity_logs")
      .select("*, profiles(name)", { count: "exact" });

    if (userId) query = query.eq("user_id", userId);
    if (actionType) query = query.eq("action_type", actionType);
    if (dateFrom) query = query.gte("created_at", `${dateFrom}T00:00:00+08:00`);
    if (dateTo) query = query.lte("created_at", `${dateTo}T23:59:59+08:00`);

    const { data, count, error } = await query
      .order("created_at", { ascending: false })
      .range(offset, offset + perPage - 1);
    if (error) throw mapDbError(error);

    const total = count || 0;
    const logs = (data || []).map((l) => ({
      ...l,
      user_name: l.profiles ? l.profiles.name : null,
      created_at: fmtManila(l.created_at),
      profiles: undefined,
    }));

    return jsonResponse(200, {
      success: true,
      logs,
      total,
      page,
      per_page: perPage,
      total_pages: Math.ceil(total / perPage),
    });
  }

  async function handleUsers(method, targetUrl, options) {
    await requireSessionUser(["admin"]);
    const sb = getClient();
    const { data: sessionData } = await sb.auth.getSession();
    const accessToken = sessionData?.session?.access_token;
    if (!accessToken) {
      return jsonResponse(401, {
        success: false,
        error: "Please log in again. Your account or session has changed.",
      });
    }

    const config = window.FUTECH_SUPABASE_CONFIG;
    const edgeUrl = `${config.url}/functions/v1/admin-users${targetUrl.search}`;
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      apikey: config.publishableKey,
    };
    if (options.body != null) {
      headers["Content-Type"] = "application/json";
    }

    const res = await nativeFetch(edgeUrl, {
      method,
      headers,
      body: options.body,
      cache: "no-store",
    });
    const text = await res.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch (_) {
      payload = { success: false, error: "Unexpected response from user service." };
    }
    if (Array.isArray(payload.users)) {
      payload.users = payload.users.map((u) => ({
        ...u,
        created_at: fmtManila(u.created_at),
      }));
    }
    return jsonResponse(res.status, payload);
  }

  async function handlePublicUnit(method, params) {
    if (method !== "GET") {
      return jsonResponse(405, { success: false, error: "Method not allowed." });
    }
    const rawId = String(params.get("id") || "").trim();
    const pUnitId = /^\d+$/.test(rawId) ? Number(rawId) : null;
    const tag = String(params.get("tag") || "").trim();
    if (!tag) {
      return jsonResponse(400, { success: false, error: "Asset tag is required." });
    }
    const { data, error } = await getClient().rpc("get_public_unit_specs", {
      p_unit_id: pUnitId,
      p_asset_tag: tag,
    });
    if (error) {
      const mapped = mapDbError(error);
      return jsonResponse(mapped.status, { success: false, error: mapped.error });
    }
    return jsonResponse(200, { success: true, unit: data });
  }

  window.fetch = async function (url, options = {}) {
    const rawUrl = typeof url === "string" ? url : url.url;
    const target = new URL(rawUrl, window.location.href);
    if (
      target.origin !== window.location.origin ||
      !target.pathname.includes("/api/")
    ) {
      return nativeFetch(url, options);
    }

    const endpoint = target.pathname.split("/").pop();
    const method = (
      options.method ||
      (typeof url === "object" && url.method) ||
      "GET"
    ).toUpperCase();
    const params = target.searchParams;

    try {
      switch (endpoint) {
        case "auth.php":
          return await handleAuth(method, params, options);
        case "summary.php":
        case "dashboard.php":
          return await handleSummary(method);
        case "alerts.php":
          return await handleAlerts(method, params, options);
        case "lookups.php":
          return await handleLookups(method, params, options);
        case "locations.php":
          return await handleLocations(method, params, options);
        case "models.php":
          return await handleModels(method, params, options);
        case "units.php":
          return await handleUnits(method, params, options);
        case "public_unit.php":
          return await handlePublicUnit(method, params);
        case "movements.php":
          return await handleMovements(method, params, options);
        case "rentals.php":
          return await handleRentals(method, params, options);
        case "sales.php":
          return await handleSales(method, options);
        case "maintenance.php":
          return await handleMaintenance(method, params, options);
        case "parts.php":
          return await handleParts(method, params, options);
        case "attachments.php":
          return await handleAttachments(method, params, options);
        case "history.php":
          return await handleHistory(method, params);
        case "activity_logs.php":
          return await handleActivityLogs(method, params);
        case "users.php":
          return await handleUsers(method, target, options);
        default:
          return jsonResponse(404, { success: false, error: "Unknown endpoint." });
      }
    } catch (err) {
      if (err && typeof err.status === "number" && err.message) {
        return jsonResponse(err.status, { success: false, error: err.message });
      }
      const mapped = mapDbError(err);
      return jsonResponse(mapped.status, { success: false, error: mapped.error });
    }
  };
})();
