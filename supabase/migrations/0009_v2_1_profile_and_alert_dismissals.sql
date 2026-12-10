-- v2.1: Self-service profile name update + per-user dismissed workspace alerts

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS dismissed_alerts JSONB NOT NULL DEFAULT '{}'::JSONB;

CREATE OR REPLACE FUNCTION public.update_my_profile(p_name TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_name TEXT;
BEGIN
    v_user := private.require_active_user();
    v_name := btrim(COALESCE(p_name, ''));

    IF v_name = '' OR char_length(v_name) > 100 THEN
        RAISE EXCEPTION 'Full name must be between 1 and 100 characters.' USING ERRCODE = '22023';
    END IF;

    UPDATE public.profiles
       SET name = v_name,
           updated_at = now()
     WHERE id = v_user.id;

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (
        v_user.id,
        'update',
        'users',
        NULL,
        format('Updated own profile name to "%s"', v_name)
    );

    RETURN jsonb_build_object(
        'id', v_user.id,
        'name', v_name
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.dismiss_workspace_alerts(p_dismissals JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_next JSONB;
BEGIN
    v_user := private.require_active_user();

    IF p_dismissals IS NULL OR jsonb_typeof(p_dismissals) <> 'object' THEN
        RAISE EXCEPTION 'Invalid dismissals payload.' USING ERRCODE = '22023';
    END IF;

    UPDATE public.profiles
       SET dismissed_alerts = COALESCE(dismissed_alerts, '{}'::JSONB) || p_dismissals,
           updated_at = now()
     WHERE id = v_user.id
    RETURNING dismissed_alerts INTO v_next;

    RETURN COALESCE(v_next, '{}'::JSONB);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_workspace_alerts()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_today DATE := (now() AT TIME ZONE 'Asia/Manila')::DATE;
    v_repairs JSONB;
    v_rentals JSONB;
    v_low_models INTEGER;
    v_low_parts INTEGER;
    v_signatures JSONB;
BEGIN
    v_user := private.require_active_user();

    SELECT jsonb_build_object(
        'open_total', COUNT(*)::INTEGER,
        'waiting_quotation', COUNT(*) FILTER (WHERE r.repair_status = 'waiting_quotation')::INTEGER,
        'waiting_parts', COUNT(*) FILTER (WHERE r.repair_status = 'waiting_parts')::INTEGER,
        'in_progress', COUNT(*) FILTER (WHERE r.repair_status = 'in_progress')::INTEGER,
        'aging_open', COUNT(*) FILTER (WHERE (r.reported_at AT TIME ZONE 'Asia/Manila')::DATE <= v_today - 7)::INTEGER,
        'unassigned', COUNT(*) FILTER (WHERE NULLIF(btrim(COALESCE(r.technician, '')), '') IS NULL)::INTEGER,
        'needs_move', COUNT(*) FILTER (WHERE u.current_location_id IS DISTINCT FROM r.repair_location_id)::INTEGER
    ) INTO v_repairs
    FROM public.maintenance_logs r
    JOIN public.item_units u ON u.id = r.item_unit_id
    WHERE r.repair_status <> 'resolved';

    SELECT jsonb_build_object(
        'active_total', COUNT(*)::INTEGER,
        'overdue', COUNT(*) FILTER (WHERE expected_return_date < v_today)::INTEGER,
        'due_soon', COUNT(*) FILTER (WHERE expected_return_date BETWEEN v_today AND v_today + 3)::INTEGER
    ) INTO v_rentals
    FROM public.screen_rentals
    WHERE rental_status = 'active';

    SELECT COUNT(*)::INTEGER INTO v_low_models
    FROM (
        SELECT m.id
        FROM public.item_models m
        LEFT JOIN public.item_units u ON u.item_model_id = m.id
        GROUP BY m.id
        HAVING m.reorder_level > 0 AND COUNT(u.id) FILTER (WHERE u.status = 'in_stock') <= m.reorder_level
    ) x;

    SELECT COUNT(*)::INTEGER INTO v_low_parts
    FROM public.parts WHERE reorder_level > 0 AND quantity <= reorder_level;

    v_signatures := jsonb_build_object(
        'waiting_quotation', COALESCE((
            SELECT string_agg(id::TEXT, ',' ORDER BY id)
            FROM public.maintenance_logs
            WHERE repair_status = 'waiting_quotation'
        ), ''),
        'waiting_parts', COALESCE((
            SELECT string_agg(id::TEXT, ',' ORDER BY id)
            FROM public.maintenance_logs
            WHERE repair_status = 'waiting_parts'
        ), ''),
        'in_progress', COALESCE((
            SELECT string_agg(id::TEXT, ',' ORDER BY id)
            FROM public.maintenance_logs
            WHERE repair_status = 'in_progress'
        ), ''),
        'aging', COALESCE((
            SELECT string_agg(id::TEXT, ',' ORDER BY id)
            FROM public.maintenance_logs
            WHERE repair_status <> 'resolved'
              AND (reported_at AT TIME ZONE 'Asia/Manila')::DATE <= v_today - 7
        ), ''),
        'unassigned', COALESCE((
            SELECT string_agg(id::TEXT, ',' ORDER BY id)
            FROM public.maintenance_logs
            WHERE repair_status <> 'resolved'
              AND NULLIF(btrim(COALESCE(technician, '')), '') IS NULL
        ), ''),
        'needs_move', COALESCE((
            SELECT string_agg(
                r.id::TEXT || ':' || COALESCE(u.current_location_id::TEXT, '0') || ':' || COALESCE(r.repair_location_id::TEXT, '0'),
                ',' ORDER BY r.id
            )
            FROM public.maintenance_logs r
            JOIN public.item_units u ON u.id = r.item_unit_id
            WHERE r.repair_status <> 'resolved'
              AND u.current_location_id IS DISTINCT FROM r.repair_location_id
        ), ''),
        'overdue_rentals', COALESCE((
            SELECT string_agg(id::TEXT || ':' || expected_return_date::TEXT, ',' ORDER BY id)
            FROM public.screen_rentals
            WHERE rental_status = 'active' AND expected_return_date < v_today
        ), ''),
        'due_soon_rentals', COALESCE((
            SELECT string_agg(id::TEXT || ':' || expected_return_date::TEXT, ',' ORDER BY id)
            FROM public.screen_rentals
            WHERE rental_status = 'active' AND expected_return_date BETWEEN v_today AND v_today + 3
        ), ''),
        'low_stock_models', COALESCE((
            SELECT string_agg(t.id::TEXT || ':' || t.cnt::TEXT, ',' ORDER BY t.id)
            FROM (
                SELECT m.id, COUNT(u.id) FILTER (WHERE u.status = 'in_stock') AS cnt
                FROM public.item_models m
                LEFT JOIN public.item_units u ON u.item_model_id = m.id
                GROUP BY m.id
                HAVING m.reorder_level > 0 AND COUNT(u.id) FILTER (WHERE u.status = 'in_stock') <= m.reorder_level
            ) t
        ), ''),
        'low_stock_parts', COALESCE((
            SELECT string_agg(id::TEXT || ':' || quantity::TEXT, ',' ORDER BY id)
            FROM public.parts
            WHERE reorder_level > 0 AND quantity <= reorder_level
        ), '')
    );

    RETURN jsonb_build_object(
        'repairs', v_repairs,
        'rentals', v_rentals,
        'low_stock_models', v_low_models,
        'low_stock_parts', v_low_parts,
        'signatures', v_signatures,
        'dismissed', COALESCE(v_user.dismissed_alerts, '{}'::JSONB)
    );
END;
$$;
