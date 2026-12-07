// Translates ../api/*.php calls to Supabase Auth, PostgREST, RPCs, and Edge Functions
// when deployed with supabase-config.js. Leaves local XAMPP/PHP untouched when unconfigured.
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
    if (code === "23505" || code === "23503") {
      return { status: 409, error: msg };
    }
    if (code === "PGRST116") return { status: 404, error: "Record not found." };
    return { status: 500, error: msg || fallback };
  }

  function deriveSerialPrefix(modelName, customPrefix) {
    if (customPrefix && String(customPrefix).trim() !== "") {
      const t = String(customPrefix).trim();
      if (!/^[A-Za-z0-9]{1,16}$/.test(t)) {
        throw {
          status: 400,
          message:
            "Serial prefix must contain only letters and numbers (1 to 16 characters).",
        };
      }
      return t.toUpperCase();
    }
    const words = String(modelName || "")
      .trim()
      .toUpperCase()
      .split(/[^A-Z0-9]+/)
      .filter(Boolean);
    if (words.length === 0) return "SCR";
    if (words.length >= 2) {
      return (
        words
          .slice(0, 4)
          .map((w) => w[0])
          .join("") || "SCR"
      );
    }
    return words[0].slice(0, 4) || "SCR";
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
      .select("id, name, email, role, status")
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
        .select("id, name, email, role, status")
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
        },
      });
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
    await requireSessionUser();
    const sb = getClient();

    const [unitsRes, openMaintRes, eventsRes, repairsRes] = await Promise.all([
      sb.from("item_units").select("status"),
      sb
        .from("maintenance_logs")
        .select("item_unit_id")
        .neq("repair_status", "resolved"),
      sb
        .from("screen_events")
        .select("*, item_units(asset_tag, serial_number)")
        .order("recorded_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(8),
      sb
        .from("maintenance_logs")
        .select(
          "id, item_unit_id, issue_description, repair_status, technician, repair_mode, reported_at, item_units(asset_tag, serial_number, screen_sales(customer_name))",
        )
        .neq("repair_status", "resolved")
        .order("reported_at", { ascending: true })
        .limit(6),
    ]);

    for (const r of [unitsRes, openMaintRes, eventsRes, repairsRes]) {
      if (r.error) throw mapDbError(r.error);
    }

    const counts = {
      total: 0,
      in_stock: 0,
      on_demo: 0,
      deployed: 0,
      under_repair: 0,
      sold: 0,
      retired: 0,
      open_repairs: 0,
    };
    for (const row of unitsRes.data || []) {
      if (counts[row.status] !== undefined) counts[row.status]++;
      counts.total++;
    }
    counts.open_repairs = new Set(
      (openMaintRes.data || []).map((r) => r.item_unit_id),
    ).size;

    const recentEvents = (eventsRes.data || []).map((e) => ({
      ...e,
      asset_tag: e.item_units ? e.item_units.asset_tag : null,
      serial_number: e.item_units ? e.item_units.serial_number : null,
      occurred_at: fmtManila(e.occurred_at),
      recorded_at: fmtManila(e.recorded_at),
      item_units: undefined,
    }));

    const openRepairs = (repairsRes.data || []).map((r) => {
      const sales = r.item_units?.screen_sales;
      const saleRow = Array.isArray(sales) ? sales[0] : sales;
      return {
        id: r.id,
        item_unit_id: r.item_unit_id,
        issue_description: r.issue_description,
        repair_status: r.repair_status,
        technician: r.technician,
        repair_mode: r.repair_mode,
        reported_at: fmtManila(r.reported_at),
        asset_tag: r.item_units ? r.item_units.asset_tag : null,
        serial_number: r.item_units ? r.item_units.serial_number : null,
        customer_name: saleRow ? saleRow.customer_name : null,
      };
    });

    return jsonResponse(200, {
      success: true,
      counts,
      recent_events: recentEvents,
      open_repairs: openRepairs,
    });
  }

  async function handleLookups(method, params, options) {
    const sb = getClient();
    const type = params.get("type") || "";
    if (
      !["operating_systems", "categories", "locations", "features"].includes(
        type,
      )
    ) {
      return jsonResponse(400, {
        success: false,
        error: "Invalid lookup type.",
      });
    }

    if (method === "GET") {
      await requireSessionUser();
      const { data, error } = await sb
        .from(type)
        .select("id, name")
        .order("name", { ascending: true });
      if (error) throw mapDbError(error);
      return jsonResponse(200, { success: true, items: data || [] });
    }

    if (method === "POST") {
      await requireSessionUser(["admin", "staff"]);
      const input = await parseBody(options);
      const name = String(input.name || "").trim();
      if (!name) {
        return jsonResponse(400, { success: false, error: "Name is required." });
      }
      const { data, error } = await sb
        .from(type)
        .insert({ name })
        .select("id, name")
        .single();
      if (error) {
        if (error.code === "23505") {
          return jsonResponse(409, {
            success: false,
            error: "This already exists.",
          });
        }
        throw mapDbError(error);
      }
      return jsonResponse(200, {
        success: true,
        id: data.id,
        name: data.name,
      });
    }

    if (method === "PUT") {
      await requireSessionUser(["admin", "staff"]);
      if (!["operating_systems", "categories", "features"].includes(type)) {
        return jsonResponse(400, {
          success: false,
          error: "Use /api/locations.php to edit those.",
        });
      }
      const input = await parseBody(options);
      const id = input.id;
      const name = String(input.name || "").trim();
      if (!id || !name) {
        return jsonResponse(400, {
          success: false,
          error: "ID and name are required.",
        });
      }
      const { error } = await sb.from(type).update({ name }).eq("id", id);
      if (error) {
        if (error.code === "23505") {
          return jsonResponse(409, {
            success: false,
            error: "This name already exists.",
          });
        }
        throw mapDbError(error);
      }
      return jsonResponse(200, { success: true });
    }

    if (method === "DELETE") {
      await requireSessionUser(["admin"]);
      if (!["operating_systems", "categories", "features"].includes(type)) {
        return jsonResponse(400, {
          success: false,
          error: "Use /api/locations.php to delete those.",
        });
      }
      const id = params.get("id");
      if (!id) {
        return jsonResponse(400, { success: false, error: "ID is required." });
      }
      let cnt = 0;
      if (type === "features") {
        const res = await sb
          .from("item_unit_features")
          .select("*", { count: "exact", head: true })
          .eq("feature_id", id);
        if (res.error) throw mapDbError(res.error);
        cnt = res.count || 0;
      } else {
        const col = type === "operating_systems" ? "os_id" : "category_id";
        const res = await sb
          .from("item_models")
          .select("*", { count: "exact", head: true })
          .eq(col, id);
        if (res.error) throw mapDbError(res.error);
        cnt = res.count || 0;
      }
      if (cnt > 0) {
        return jsonResponse(409, {
          success: false,
          error: "Cannot delete: still assigned to a screen type or unit.",
        });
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
      const { data, error } = await sb
        .from("locations")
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
      const type = input.type || "warehouse";
      const address =
        input.address == null || String(input.address).trim() === ""
          ? null
          : String(input.address).trim();

      if (method === "PUT" && (!id || !name)) {
        return jsonResponse(400, {
          success: false,
          error: "ID and name are required.",
        });
      }
      if (method === "POST" && !name) {
        return jsonResponse(400, { success: false, error: "Name is required." });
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
        if (error) throw mapDbError(error);
        return jsonResponse(200, { success: true, id: data.id });
      }

      const { error } = await sb
        .from("locations")
        .update({ name, type, address })
        .eq("id", id);
      if (error) throw mapDbError(error);
      return jsonResponse(200, { success: true });
    }

    if (method === "DELETE") {
      const id = params.get("id");
      if (!id) {
        return jsonResponse(400, { success: false, error: "ID is required." });
      }
      const [uRes, pRes, dRes, sRes, mRes] = await Promise.all([
        sb
          .from("item_units")
          .select("*", { count: "exact", head: true })
          .eq("current_location_id", id),
        sb
          .from("parts")
          .select("*", { count: "exact", head: true })
          .eq("location_id", id),
        sb
          .from("deployment_logs")
          .select("*", { count: "exact", head: true })
          .or(`from_location_id.eq.${id},to_location_id.eq.${id}`),
        sb
          .from("screen_sales")
          .select("*", { count: "exact", head: true })
          .eq("installation_location_id", id),
        sb
          .from("maintenance_logs")
          .select("*", { count: "exact", head: true })
          .eq("repair_location_id", id),
      ]);
      for (const r of [uRes, pRes, dRes, sRes, mRes]) {
        if (r.error) throw mapDbError(r.error);
      }
      if ((uRes.count || 0) > 0) {
        return jsonResponse(409, {
          success: false,
          error:
            "Cannot delete: units are currently assigned to this location.",
        });
      }
      if ((pRes.count || 0) > 0) {
        return jsonResponse(409, {
          success: false,
          error: "Cannot delete: parts are assigned to this location.",
        });
      }
      if ((dRes.count || 0) + (sRes.count || 0) + (mRes.count || 0) > 0) {
        return jsonResponse(409, {
          success: false,
          error:
            "This location is used in screen history. Keep it for tracking.",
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
          resolved_prefix: deriveSerialPrefix(
            data.model_name,
            data.serial_prefix,
          ),
        };
        delete model.operating_systems;
        delete model.categories;
        return jsonResponse(200, { success: true, model });
      }

      const search = String(params.get("search") || "").trim().toLowerCase();
      const [modelsRes, unitsRes] = await Promise.all([
        sb
          .from("item_models")
          .select(
            "id, model_name, serial_prefix, screen_size, screen_displays, touch_capability, orientation, indoor_outdoor, reorder_level, notes, operating_systems(name), categories(name)",
          )
          .order("model_name", { ascending: true }),
        sb.from("item_units").select("item_model_id, status"),
      ]);
      if (modelsRes.error) throw mapDbError(modelsRes.error);
      if (unitsRes.error) throw mapDbError(unitsRes.error);

      const perModel = new Map();
      const stats = {
        total_units: 0,
        in_stock: 0,
        deployed: 0,
        under_repair: 0,
        retired: 0,
        total_models: (modelsRes.data || []).length,
      };
      for (const u of unitsRes.data || []) {
        stats.total_units++;
        if (stats[u.status] !== undefined) stats[u.status]++;
        let bucket = perModel.get(u.item_model_id);
        if (!bucket) {
          bucket = {
            total_units: 0,
            in_stock_count: 0,
            deployed_count: 0,
            repair_count: 0,
            retired_count: 0,
          };
          perModel.set(u.item_model_id, bucket);
        }
        bucket.total_units++;
        if (u.status === "in_stock") bucket.in_stock_count++;
        else if (u.status === "deployed") bucket.deployed_count++;
        else if (u.status === "under_repair") bucket.repair_count++;
        else if (u.status === "retired") bucket.retired_count++;
      }

      const models = (modelsRes.data || [])
        .map((m) => {
          const osName = m.operating_systems ? m.operating_systems.name : null;
          const catName = m.categories ? m.categories.name : null;
          const b = perModel.get(m.id) || {
            total_units: 0,
            in_stock_count: 0,
            deployed_count: 0,
            repair_count: 0,
            retired_count: 0,
          };
          return {
            id: m.id,
            model_name: m.model_name,
            serial_prefix: m.serial_prefix,
            screen_size: m.screen_size,
            screen_displays: m.screen_displays,
            touch_capability: m.touch_capability,
            orientation: m.orientation,
            indoor_outdoor: m.indoor_outdoor,
            reorder_level: m.reorder_level,
            notes: m.notes,
            os_name: osName,
            category_name: catName,
            resolved_prefix: deriveSerialPrefix(m.model_name, m.serial_prefix),
            ...b,
          };
        })
        .filter((m) => {
          if (!search) return true;
          return (
            String(m.model_name || "").toLowerCase().includes(search) ||
            String(m.os_name || "").toLowerCase().includes(search) ||
            String(m.category_name || "").toLowerCase().includes(search)
          );
        });

      return jsonResponse(200, { success: true, models, stats });
    }

    if (method === "POST" || method === "PUT") {
      const user = await requireSessionUser(["admin", "staff"]);
      const input = await parseBody(options);
      const id = input.id;
      const modelName = String(input.model_name || "").trim();

      if (method === "PUT" && (!id || !modelName)) {
        return jsonResponse(400, {
          success: false,
          error: "Screen type ID and name are required.",
        });
      }
      if (method === "POST" && !modelName) {
        return jsonResponse(400, {
          success: false,
          error: "Screen type is required.",
        });
      }

      let serialPrefix = null;
      if (input.serial_prefix != null && String(input.serial_prefix).trim() !== "") {
        serialPrefix = deriveSerialPrefix(modelName, String(input.serial_prefix));
      }

      const payload = {
        model_name: modelName,
        serial_prefix: serialPrefix,
        os_id: input.os_id || null,
        category_id: input.category_id || null,
        screen_size: input.screen_size || null,
        screen_displays: input.screen_displays || "single",
        touch_capability: input.touch_capability || "non_touch",
        orientation: input.orientation || "landscape",
        indoor_outdoor: input.indoor_outdoor || "indoor",
        reorder_level: Number(input.reorder_level ?? 0),
        notes: input.notes || null,
      };

      if (method === "POST") {
        const { data, error } = await sb
          .from("item_models")
          .insert(payload)
          .select("id")
          .single();
        if (error) throw mapDbError(error);
        await logActivity(
          user.id,
          "create",
          "item_models",
          data.id,
          `Created screen type: ${modelName}`,
        );
        return jsonResponse(200, { success: true, id: data.id });
      }

      const { error } = await sb
        .from("item_models")
        .update(payload)
        .eq("id", id);
      if (error) throw mapDbError(error);
      await logActivity(
        user.id,
        "update",
        "item_models",
        Number(id),
        `Updated screen type: ${modelName}`,
      );
      return jsonResponse(200, { success: true });
    }

    if (method === "DELETE") {
      const user = await requireSessionUser(["admin"]);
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
          error:
            "Cannot delete: this screen type has existing units. Remove or reassign them first.",
        });
      }
      const { error } = await sb.from("item_models").delete().eq("id", id);
      if (error) throw mapDbError(error);
      await logActivity(
        user.id,
        "delete",
        "item_models",
        Number(id),
        `Deleted screen type ID: ${id}`,
      );
      return jsonResponse(200, { success: true });
    }

    return jsonResponse(405, { success: false, error: "Method not allowed." });
  }

  function formatUnitRow(u) {
    const model = u.item_models || {};
    const sale = Array.isArray(u.screen_sales)
      ? u.screen_sales[0]
      : u.screen_sales;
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
      const aPri = a.repair_status === "in_progress" ? 0 : 1;
      const bPri = b.repair_status === "in_progress" ? 0 : 1;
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
      .map((uf) => uf.features)
      .filter(Boolean)
      .map((f) => ({ id: Number(f.id), name: f.name }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);

    return {
      id: u.id,
      item_model_id: u.item_model_id,
      serial_number: u.serial_number,
      asset_tag: u.asset_tag,
      condition_status: u.condition_status,
      color: u.color,
      processor: u.processor ?? null,
      ram: u.ram ?? null,
      storage_capacity: u.storage_capacity ?? null,
      os_version: u.os_version ?? null,
      architecture: u.architecture ?? null,
      status: u.status,
      current_location_id: u.current_location_id,
      purchase_date: u.purchase_date,
      warranty_expiry: u.warranty_expiry,
      archived_at: fmtManila(u.archived_at),
      archive_reason: u.archive_reason,
      created_at: fmtManila(u.created_at),
      updated_at: fmtManila(u.updated_at),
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
      open_repairs: openRepairs.length,
      last_repaired: fmtManila(lastRepaired),
      current_issue: openRepairs[0] ? openRepairs[0].issue_description : null,
      repair_status: statusSortedOpen[0]
        ? statusSortedOpen[0].repair_status
        : null,
      features,
      feature_ids: features.map((f) => f.id),
    };
  }

  async function handleUnits(method, params, options) {
    const sb = getClient();
    const unitSelect = `
      *,
      item_models(model_name, screen_size, screen_displays, touch_capability, orientation, indoor_outdoor, operating_systems(name), categories(name)),
      locations(id, name),
      screen_sales(id, customer_name, contact_person, contact_number, sale_date, warranty_start, warranty_end, warranty_notes, notes, installation_location_id, locations(name)),
      maintenance_logs(id, repair_status, issue_description, reported_at, resolved_at),
      item_unit_features(feature_id, features(id, name))
    `;

    if (method === "GET") {
      await requireSessionUser();
      const action = params.get("action") || "";
      if (action === "next_asset_tag" || action === "next_serial") {
        const modelId = Number(params.get("model_id"));
        if (!Number.isInteger(modelId) || modelId < 1) {
          return jsonResponse(400, {
            success: false,
            error: "Invalid screen type.",
          });
        }
        const { data, error } = await sb.rpc("next_unit_asset_tag", {
          p_model_id: modelId,
        });
        if (error) throw mapDbError(error);
        return jsonResponse(200, { success: true, ...data });
      }

      if (params.has("id")) {
        const { data, error } = await sb
          .from("item_units")
          .select(unitSelect)
          .eq("id", params.get("id"))
          .maybeSingle();
        if (error) throw mapDbError(error);
        if (!data) {
          return jsonResponse(404, {
            success: false,
            error: "Screen not found.",
          });
        }
        return jsonResponse(200, { success: true, unit: formatUnitRow(data) });
      }

      let query = sb
        .from("item_units")
        .select(unitSelect)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });

      if (params.get("model_id")) {
        query = query.eq("item_model_id", params.get("model_id"));
      }
      if (params.get("location_id")) {
        query = query.eq("current_location_id", params.get("location_id"));
      }
      if (params.get("status")) {
        query = query.eq("status", params.get("status"));
      }

      const { data, error } = await query;
      if (error) throw mapDbError(error);

      let units = (data || []).map(formatUnitRow);
      if (params.get("sold") === "1") {
        units = units.filter((u) => u.sale_id !== null);
      }
      if (params.get("open_repairs") === "1") {
        units = units.filter((u) => u.open_repairs > 0);
      }
      const search = String(params.get("search") || "").trim().toLowerCase();
      if (search) {
        units = units.filter((u) =>
          [
            u.serial_number,
            u.asset_tag,
            u.model_name,
            u.customer_name,
            u.contact_person,
            u.processor,
            u.ram,
            u.storage_capacity,
            u.os_version,
            u.architecture,
          ].some((v) => String(v || "").toLowerCase().includes(search)),
        );
      }

      return jsonResponse(200, { success: true, units });
    }

    if (method === "POST" || method === "PUT") {
      await requireSessionUser(["admin", "staff"]);
      const input = await parseBody(options);
      const isEdit = method === "PUT";
      const { data, error } = await sb.rpc("save_screen", {
        p_input: input,
        p_is_edit: isEdit,
      });
      if (error) {
        const mapped = mapDbError(error);
        if (
          error.code === "23505" &&
          !/Must remain Sold|Resolve the open repairs|Use Move Screen/i.test(
            mapped.error,
          )
        ) {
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
        error:
          "Screens are retained for tracking. Set unused screens to Retired instead.",
      });
    }

    return jsonResponse(405, { success: false, error: "Method not allowed." });
  }

  async function handleMovements(method, options) {
    if (method !== "POST") {
      return jsonResponse(405, { success: false, error: "Method not allowed." });
    }
    await requireSessionUser(["admin", "staff"]);
    const input = await parseBody(options);
    const { data, error } = await getClient().rpc("record_screen_movement", {
      p_input: input,
    });
    if (error) {
      const mapped = mapDbError(error);
      return jsonResponse(mapped.status, {
        success: false,
        error: mapped.error,
      });
    }
    if (data?.replayed) {
      return jsonResponse(200, { success: true, replayed: true });
    }
    return jsonResponse(201, { success: true });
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
      return jsonResponse(mapped.status, {
        success: false,
        error: mapped.error,
      });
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
      sale_customer: sale ? sale.customer_name : null,
      repair_location_name: ml.locations ? ml.locations.name : null,
      model_name: model.model_name || null,
      screen_size: model.screen_size || null,
      category_name: model.categories ? model.categories.name : null,
    };
  }

  async function handleMaintenance(method, params, options) {
    const sb = getClient();
    const repairSelect = `
      *,
      profiles(name),
      locations(name),
      item_units(asset_tag, serial_number, status, item_models(model_name, screen_size, categories(name)), screen_sales(customer_name))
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
          return jsonResponse(404, {
            success: false,
            error: "Repair not found.",
          });
        }
        return jsonResponse(200, {
          success: true,
          log: formatRepairRow(data),
        });
      }

      let query = sb
        .from("maintenance_logs")
        .select(repairSelect)
        .order("reported_at", { ascending: false })
        .order("id", { ascending: false });

      if (params.has("history_for_unit")) {
        query = query.eq("item_unit_id", params.get("history_for_unit"));
        if (params.get("exclude_id")) {
          query = query.neq("id", params.get("exclude_id"));
        }
      } else {
        if (params.get("unit_id")) {
          query = query.eq("item_unit_id", params.get("unit_id"));
        }
        if (params.get("status")) {
          query = query.eq("repair_status", params.get("status"));
        }
      }

      const { data, error } = await query;
      if (error) throw mapDbError(error);
      let logs = (data || []).map(formatRepairRow);
      if (!params.has("history_for_unit")) {
        const search = String(params.get("search") || "").trim().toLowerCase();
        if (search) {
          logs = logs.filter((l) =>
            [
              l.issue_description,
              l.client_name,
              l.asset_tag,
              l.serial_number,
              l.model_name,
            ].some((v) => String(v || "").toLowerCase().includes(search)),
          );
        }
      }
      return jsonResponse(200, { success: true, logs });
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
      return jsonResponse(isEdit ? 200 : 201, {
        success: true,
        id: data.id,
        unit_status: data.unit_status,
        open_repairs: data.open_repairs,
      });
    }

    if (method === "DELETE") {
      await requireSessionUser(["admin"]);
      return jsonResponse(409, {
        success: false,
        error:
          "Repair records are retained as screen history. Correct the record instead of deleting it.",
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
          return jsonResponse(400, {
            success: false,
            error: "Part ID must be a whole number.",
          });
        }
        const { data: partRow, error: pErr } = await sb
          .from("parts")
          .select("id")
          .eq("id", partId)
          .maybeSingle();
        if (pErr) throw mapDbError(pErr);
        if (!partRow) {
          return jsonResponse(404, { success: false, error: "Part not found." });
        }
        const { count, error: cErr } = await sb
          .from("part_stock_movements")
          .select("*", { count: "exact", head: true })
          .eq("part_id", partId);
        if (cErr) throw mapDbError(cErr);

        const total = count || 0;
        const totalPages = Math.max(1, Math.ceil(total / 25));
        const rawPage = Math.max(1, Number(params.get("page") || 1));
        const page = Math.min(totalPages, rawPage);
        const offset = (page - 1) * 25;

        const { data, error } = await sb
          .from("part_stock_movements")
          .select(
            "id, movement_type, quantity, balance_before, balance_after, reason, performed_by_name, created_at",
          )
          .eq("part_id", partId)
          .order("id", { ascending: false })
          .range(offset, offset + 24);
        if (error) throw mapDbError(error);

        const movements = (data || []).map((m) => ({
          ...m,
          created_at: fmtManila(m.created_at),
        }));
        return jsonResponse(200, {
          success: true,
          movements,
          page,
          total_pages: totalPages,
        });
      }

      if (params.has("id")) {
        const { data, error } = await sb
          .from("parts")
          .select(
            "id, part_name, location_id, quantity, notes, created_at, updated_at, locations(name)",
          )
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
            notes: data.notes,
            created_at: fmtManila(data.created_at),
            updated_at: fmtManila(data.updated_at),
            location_name: data.locations ? data.locations.name : null,
          },
        });
      }

      const { data, error } = await sb
        .from("parts")
        .select(
          "id, part_name, location_id, quantity, notes, created_at, updated_at, locations(name)",
        )
        .order("part_name", { ascending: true })
        .order("id", { ascending: true });
      if (error) throw mapDbError(error);

      const allParts = (data || []).map((p) => ({
        id: p.id,
        part_name: p.part_name,
        location_id: p.location_id,
        quantity: p.quantity,
        notes: p.notes,
        created_at: fmtManila(p.created_at),
        updated_at: fmtManila(p.updated_at),
        location_name: p.locations ? p.locations.name : null,
      }));

      const stats = {
        entries: allParts.length,
        available: allParts.reduce((s, p) => s + Number(p.quantity || 0), 0),
        empty: allParts.filter((p) => Number(p.quantity || 0) === 0).length,
      };

      const search = String(params.get("search") || "").trim().toLowerCase();
      const status = params.get("status") || "";
      const location = params.get("location_id") || "";

      const filtered = allParts.filter((p) => {
        if (
          search &&
          ![p.part_name, p.notes, p.location_name].some((v) =>
            String(v || "").toLowerCase().includes(search),
          )
        ) {
          return false;
        }
        if (location === "unassigned" && p.location_id !== null) return false;
        if (
          location &&
          location !== "unassigned" &&
          String(p.location_id) !== String(location)
        ) {
          return false;
        }
        if (status === "available" && Number(p.quantity) <= 0) return false;
        if (status === "empty" && Number(p.quantity) !== 0) return false;
        return true;
      });

      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / 25));
      const rawPage = Math.max(1, Number(params.get("page") || 1));
      const page = Math.min(totalPages, rawPage);
      const offset = (page - 1) * 25;

      return jsonResponse(200, {
        success: true,
        parts: filtered.slice(offset, offset + 25),
        total,
        page,
        total_pages: totalPages,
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
              "A part with this name already exists at that location, or a selected record is invalid.";
          }
          return jsonResponse(mapped.status, {
            success: false,
            error: mapped.error,
          });
        }
        return jsonResponse(200, { success: true });
      }

      if (action === "movement") {
        const { data, error } = await sb.rpc("move_part_stock", {
          p_input: input,
        });
        if (error) {
          const mapped = mapDbError(error);
          return jsonResponse(mapped.status, {
            success: false,
            error: mapped.error,
          });
        }
        return jsonResponse(200, { success: true, ...data });
      }

      if (action === "") {
        const { data, error } = await sb.rpc("create_part", { p_input: input });
        if (error) {
          const mapped = mapDbError(error);
          if (error.code === "23505") {
            mapped.error =
              "A part with this name already exists at that location, or a selected record is invalid.";
          }
          return jsonResponse(mapped.status, {
            success: false,
            error: mapped.error,
          });
        }
        return jsonResponse(201, { success: true, id: data.id });
      }

      return jsonResponse(404, { success: false, error: "Unknown action." });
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
        "deploy",
        "transfer",
        "pullout",
        "return_customer",
        "legacy_movement",
      ]);
    } else if (filter === "repairs") {
      query = query.like("event_type", "repair_%");
    } else if (filter === "sales") {
      query = query.in("event_type", ["sold", "sale_updated"]);
    } else if (filter !== "all") {
      return jsonResponse(400, {
        success: false,
        error: "Invalid history filter.",
      });
    }

    const page = Math.max(1, Number(params.get("page") || 1));
    const offset = (page - 1) * 50;
    const { data, count, error } = await query
      .order("occurred_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + 49);
    if (error) throw mapDbError(error);

    const total = count || 0;
    const events = (data || []).map((e) => ({
      ...e,
      details: e.details || {},
      occurred_at: fmtManila(e.occurred_at),
      recorded_at: fmtManila(e.recorded_at),
    }));

    return jsonResponse(200, {
      success: true,
      asset_tag: unitRow.asset_tag,
      serial_number: unitRow.serial_number,
      events,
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
    const perPage = 50;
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
      return jsonResponse(400, {
        success: false,
        error: "Asset tag is required.",
      });
    }
    const { data, error } = await getClient().rpc("get_public_unit_specs", {
      p_unit_id: pUnitId,
      p_asset_tag: tag,
    });
    if (error) {
      const mapped = mapDbError(error);
      return jsonResponse(mapped.status, {
        success: false,
        error: mapped.error,
      });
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
          return await handleSummary(method);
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
          return await handleMovements(method, options);
        case "sales.php":
          return await handleSales(method, options);
        case "maintenance.php":
          return await handleMaintenance(method, params, options);
        case "parts.php":
          return await handleParts(method, params, options);
        case "history.php":
          return await handleHistory(method, params);
        case "activity_logs.php":
          return await handleActivityLogs(method, params);
        case "users.php":
          return await handleUsers(method, target, options);
        default:
          return jsonResponse(404, {
            success: false,
            error: "Unknown endpoint.",
          });
      }
    } catch (err) {
      if (err && typeof err.status === "number" && err.message) {
        return jsonResponse(err.status, {
          success: false,
          error: err.message,
        });
      }
      const mapped = mapDbError(err);
      return jsonResponse(mapped.status, {
        success: false,
        error: mapped.error,
      });
    }
  };
})();
