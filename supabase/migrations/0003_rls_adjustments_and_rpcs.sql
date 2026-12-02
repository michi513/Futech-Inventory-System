-- FuTECH Inventory System: Role Policy Alignments & Transactional RPCs

-- 1. Align RLS policies with PHP endpoint permissions
ALTER POLICY "operating_systems_insert_admin" ON public.operating_systems
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));
ALTER POLICY "operating_systems_insert_admin" ON public.operating_systems
    RENAME TO "operating_systems_insert_operator";
ALTER POLICY "operating_systems_update_admin" ON public.operating_systems
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff'))
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));
ALTER POLICY "operating_systems_update_admin" ON public.operating_systems
    RENAME TO "operating_systems_update_operator";

ALTER POLICY "categories_insert_admin" ON public.categories
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));
ALTER POLICY "categories_insert_admin" ON public.categories
    RENAME TO "categories_insert_operator";
ALTER POLICY "categories_update_admin" ON public.categories
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff'))
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));
ALTER POLICY "categories_update_admin" ON public.categories
    RENAME TO "categories_update_operator";

ALTER POLICY "features_insert_admin" ON public.features
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));
ALTER POLICY "features_insert_admin" ON public.features
    RENAME TO "features_insert_operator";
ALTER POLICY "features_update_admin" ON public.features
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff'))
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));
ALTER POLICY "features_update_admin" ON public.features
    RENAME TO "features_update_operator";

ALTER POLICY "locations_insert_operator" ON public.locations
    WITH CHECK ((SELECT private.current_user_role()) = 'admin');
ALTER POLICY "locations_insert_operator" ON public.locations
    RENAME TO "locations_insert_admin";
ALTER POLICY "locations_update_operator" ON public.locations
    USING ((SELECT private.current_user_role()) = 'admin')
    WITH CHECK ((SELECT private.current_user_role()) = 'admin');
ALTER POLICY "locations_update_operator" ON public.locations
    RENAME TO "locations_update_admin";

ALTER POLICY "activity_logs_insert_operator" ON public.activity_logs
    WITH CHECK (
        (SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer')
        AND user_id = (SELECT auth.uid())
    );
ALTER POLICY "activity_logs_insert_operator" ON public.activity_logs
    RENAME TO "activity_logs_insert_active";

-- 2. Private helper functions for RPC authorization and profile lookup
CREATE OR REPLACE FUNCTION private.require_active_user()
RETURNS public.profiles
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    v_profile public.profiles%ROWTYPE;
BEGIN
    SELECT * INTO v_profile
    FROM public.profiles
    WHERE id = (SELECT auth.uid())
      AND status = 'active';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Please log in again. Your account or session has changed.'
            USING ERRCODE = '42501';
    END IF;
    RETURN v_profile;
END;
$$;

CREATE OR REPLACE FUNCTION private.require_operator()
RETURNS public.profiles
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    v_profile public.profiles%ROWTYPE;
BEGIN
    v_profile := private.require_active_user();
    IF v_profile.role NOT IN ('admin', 'staff') THEN
        RAISE EXCEPTION 'You do not have permission to do this.'
            USING ERRCODE = '42501';
    END IF;
    RETURN v_profile;
END;
$$;

REVOKE ALL ON FUNCTION private.require_active_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.require_active_user() TO authenticated;
REVOKE ALL ON FUNCTION private.require_operator() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.require_operator() TO authenticated;

-- 3. Serial prefix & sequential unit serial generator
CREATE OR REPLACE FUNCTION public.derive_serial_prefix(
    p_model_name TEXT,
    p_custom_prefix TEXT DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_trimmed TEXT;
    v_words TEXT[];
    v_word TEXT;
    v_prefix TEXT := '';
    v_idx INTEGER;
BEGIN
    IF p_custom_prefix IS NOT NULL AND btrim(p_custom_prefix) <> '' THEN
        v_trimmed := btrim(p_custom_prefix);
        IF v_trimmed !~ '^[A-Za-z0-9]{1,16}$' THEN
            RAISE EXCEPTION 'Serial prefix must contain only letters and numbers (1 to 16 characters).'
                USING ERRCODE = '22023';
        END IF;
        RETURN upper(v_trimmed);
    END IF;

    v_words := regexp_split_to_array(
        regexp_replace(upper(btrim(COALESCE(p_model_name, ''))), '^[^A-Z0-9]+|[^A-Z0-9]+$', '', 'g'),
        '[^A-Z0-9]+'
    );

    IF array_length(v_words, 1) IS NULL OR (array_length(v_words, 1) = 1 AND v_words[1] = '') THEN
        RETURN 'SCR';
    END IF;

    IF array_length(v_words, 1) >= 2 THEN
        FOR v_idx IN 1..LEAST(array_length(v_words, 1), 4) LOOP
            v_word := v_words[v_idx];
            IF v_word <> '' THEN
                v_prefix := v_prefix || substr(v_word, 1, 1);
            END IF;
        END LOOP;
        RETURN COALESCE(NULLIF(v_prefix, ''), 'SCR');
    END IF;

    RETURN COALESCE(NULLIF(substr(v_words[1], 1, 4), ''), 'SCR');
END;
$$;

CREATE OR REPLACE FUNCTION public.next_unit_serial(
    p_model_id BIGINT,
    p_lock BOOLEAN DEFAULT FALSE,
    p_year INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_model RECORD;
    v_prefix TEXT;
    v_year INTEGER;
    v_like TEXT;
    v_regex TEXT;
    v_serial TEXT;
    v_match TEXT[];
    v_seq INTEGER;
    v_max_seq INTEGER := 0;
BEGIN
    PERFORM private.require_active_user();

    IF p_lock THEN
        SELECT id, model_name, serial_prefix
        INTO v_model
        FROM public.item_models
        WHERE id = p_model_id
        FOR UPDATE;
    ELSE
        SELECT id, model_name, serial_prefix
        INTO v_model
        FROM public.item_models
        WHERE id = p_model_id;
    END IF;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'The selected screen type no longer exists.'
            USING ERRCODE = 'P0002';
    END IF;

    v_prefix := public.derive_serial_prefix(v_model.model_name, v_model.serial_prefix);
    v_year := COALESCE(p_year, EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Manila'))::INTEGER);
    v_like := v_prefix || '-' || v_year::TEXT || '-%';
    v_regex := '^' || v_prefix || '-' || v_year::TEXT || '-([0-9]+)$';

    IF p_lock THEN
        FOR v_serial IN
            SELECT serial_number
            FROM public.item_units
            WHERE serial_number LIKE v_like
            FOR UPDATE
        LOOP
            v_match := regexp_match(v_serial, v_regex, 'i');
            IF v_match IS NOT NULL THEN
                v_seq := v_match[1]::INTEGER;
                IF v_seq > v_max_seq THEN
                    v_max_seq := v_seq;
                END IF;
            END IF;
        END LOOP;
    ELSE
        FOR v_serial IN
            SELECT serial_number
            FROM public.item_units
            WHERE serial_number LIKE v_like
        LOOP
            v_match := regexp_match(v_serial, v_regex, 'i');
            IF v_match IS NOT NULL THEN
                v_seq := v_match[1]::INTEGER;
                IF v_seq > v_max_seq THEN
                    v_max_seq := v_seq;
                END IF;
            END IF;
        END LOOP;
    END IF;

    v_seq := v_max_seq + 1;
    v_serial := format('%s-%s-%s', v_prefix, lpad(v_year::TEXT, 4, '0'), lpad(v_seq::TEXT, 4, '0'));

    RETURN jsonb_build_object(
        'serial_number', v_serial,
        'prefix', v_prefix,
        'year', v_year,
        'sequence', v_seq
    );
END;
$$;

-- 4. Create or Update Screen Unit
CREATE OR REPLACE FUNCTION public.save_screen(
    p_input JSONB,
    p_is_edit BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_id BIGINT;
    v_old public.item_units%ROWTYPE;
    v_status TEXT;
    v_condition TEXT;
    v_location_id BIGINT;
    v_model_id BIGINT;
    v_serial TEXT;
    v_asset_tag TEXT;
    v_color TEXT;
    v_purchase_date DATE;
    v_warranty_expiry DATE;
    v_open_repairs INTEGER := 0;
    v_generated JSONB;
    v_has_features BOOLEAN := FALSE;
    v_feature_ids BIGINT[] := ARRAY[]::BIGINT[];
    v_old_features TEXT := 'None';
    v_new_features TEXT := 'None';
    v_changes JSONB := '{}'::JSONB;
    v_from_name TEXT;
    v_to_name TEXT;
    v_raw_val TEXT;
BEGIN
    v_user := private.require_operator();

    IF p_is_edit THEN
        v_id := NULLIF(btrim(p_input->>'id'), '')::BIGINT;
        IF v_id IS NULL OR v_id < 1 THEN
            RAISE EXCEPTION 'Invalid ID.' USING ERRCODE = '22023';
        END IF;

        SELECT * INTO v_old FROM public.item_units WHERE id = v_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Screen not found.' USING ERRCODE = 'P0002';
        END IF;

        SELECT COUNT(*)::INTEGER INTO v_open_repairs
        FROM public.maintenance_logs
        WHERE item_unit_id = v_id AND repair_status <> 'resolved';
    END IF;

    v_status := CASE
        WHEN p_input ? 'status' THEN p_input->>'status'
        WHEN p_is_edit THEN v_old.status
        ELSE 'in_stock'
    END;
    IF v_status NOT IN ('in_stock', 'on_demo', 'deployed', 'under_repair', 'retired', 'sold') THEN
        RAISE EXCEPTION 'Invalid screen status.' USING ERRCODE = '22023';
    END IF;

    IF v_status = 'sold' AND (NOT p_is_edit OR v_old.status <> 'sold') THEN
        RAISE EXCEPTION 'Use Record Sale to add the customer and warranty details.' USING ERRCODE = '22023';
    END IF;
    IF p_is_edit AND v_old.status = 'sold' AND v_status <> 'sold' THEN
        RAISE EXCEPTION 'This screen belongs to a customer and must remain Sold.' USING ERRCODE = '23505';
    END IF;
    IF p_is_edit AND v_open_repairs > 0 AND v_status NOT IN ('under_repair', 'sold') THEN
        RAISE EXCEPTION 'Resolve the open repairs before changing this status.' USING ERRCODE = '23505';
    END IF;
    IF NOT p_is_edit AND v_status = 'under_repair' THEN
        RAISE EXCEPTION 'Add the screen first, then log its repair.' USING ERRCODE = '22023';
    END IF;

    v_raw_val := CASE
        WHEN p_input ? 'current_location_id' THEN NULLIF(btrim(COALESCE(p_input->>'current_location_id', '')), '')
        WHEN p_is_edit THEN v_old.current_location_id::TEXT
        ELSE NULL
    END;
    IF v_raw_val IS NOT NULL THEN
        v_location_id := v_raw_val::BIGINT;
        IF NOT EXISTS (SELECT 1 FROM public.locations WHERE id = v_location_id) THEN
            RAISE EXCEPTION 'The selected location no longer exists.' USING ERRCODE = '22023';
        END IF;
    END IF;

    IF p_is_edit AND v_old.current_location_id IS DISTINCT FROM v_location_id THEN
        RAISE EXCEPTION 'Use Move Screen to record the date, destination and reason.' USING ERRCODE = '23505';
    END IF;

    v_raw_val := CASE
        WHEN p_input ? 'item_model_id' THEN NULLIF(btrim(COALESCE(p_input->>'item_model_id', '')), '')
        WHEN p_is_edit THEN v_old.item_model_id::TEXT
        ELSE NULL
    END;
    IF v_raw_val IS NULL THEN
        RAISE EXCEPTION 'Invalid screen type.' USING ERRCODE = '22023';
    END IF;
    v_model_id := v_raw_val::BIGINT;
    IF NOT EXISTS (SELECT 1 FROM public.item_models WHERE id = v_model_id) THEN
        RAISE EXCEPTION 'The selected screen type no longer exists.' USING ERRCODE = '22023';
    END IF;

    IF NOT p_is_edit THEN
        IF COALESCE((p_input->>'auto_serial')::BOOLEAN, FALSE)
           OR NULLIF(btrim(COALESCE(p_input->>'serial_number', '')), '') IS NULL THEN
            v_generated := public.next_unit_serial(v_model_id, TRUE);
            v_serial := v_generated->>'serial_number';
        ELSE
            v_serial := btrim(p_input->>'serial_number');
        END IF;
    ELSE
        v_serial := CASE
            WHEN p_input ? 'serial_number' THEN btrim(COALESCE(p_input->>'serial_number', ''))
            ELSE v_old.serial_number
        END;
    END IF;

    IF v_serial IS NULL OR v_serial = '' OR char_length(v_serial) > 100 THEN
        RAISE EXCEPTION 'Check serial number (maximum 100 characters).' USING ERRCODE = '22023';
    END IF;

    v_asset_tag := CASE
        WHEN p_input ? 'asset_tag' THEN NULLIF(btrim(COALESCE(p_input->>'asset_tag', '')), '')
        WHEN p_is_edit THEN v_old.asset_tag
        ELSE NULL
    END;
    IF v_asset_tag IS NOT NULL AND char_length(v_asset_tag) > 100 THEN
        RAISE EXCEPTION 'Check asset tag (maximum 100 characters).' USING ERRCODE = '22023';
    END IF;

    v_color := CASE
        WHEN p_input ? 'color' THEN NULLIF(btrim(COALESCE(p_input->>'color', '')), '')
        WHEN p_is_edit THEN v_old.color
        ELSE NULL
    END;
    IF v_color IS NOT NULL AND char_length(v_color) > 50 THEN
        RAISE EXCEPTION 'Check color (maximum 50 characters).' USING ERRCODE = '22023';
    END IF;

    v_condition := CASE
        WHEN p_input ? 'condition_status' THEN p_input->>'condition_status'
        WHEN p_is_edit THEN v_old.condition_status
        ELSE 'new'
    END;
    IF v_condition NOT IN ('new', 'used', 'defective') THEN
        RAISE EXCEPTION 'Invalid condition.' USING ERRCODE = '22023';
    END IF;

    v_raw_val := CASE
        WHEN p_input ? 'purchase_date' THEN NULLIF(btrim(COALESCE(p_input->>'purchase_date', '')), '')
        WHEN p_is_edit THEN v_old.purchase_date::TEXT
        ELSE NULL
    END;
    v_purchase_date := v_raw_val::DATE;

    v_raw_val := CASE
        WHEN p_input ? 'warranty_expiry' THEN NULLIF(btrim(COALESCE(p_input->>'warranty_expiry', '')), '')
        WHEN p_is_edit THEN v_old.warranty_expiry::TEXT
        ELSE NULL
    END;
    v_warranty_expiry := v_raw_val::DATE;
    IF p_is_edit AND v_old.status = 'sold' THEN
        v_warranty_expiry := v_old.warranty_expiry;
    END IF;

    IF p_is_edit THEN
        SELECT COALESCE(string_agg(f.name, ', ' ORDER BY f.name), 'None')
        INTO v_old_features
        FROM public.item_unit_features uf
        JOIN public.features f ON f.id = uf.feature_id
        WHERE uf.item_unit_id = v_id;
    END IF;

    v_has_features := p_input ? 'feature_ids';
    IF v_has_features AND jsonb_typeof(p_input->'feature_ids') = 'array' THEN
        SELECT COALESCE(array_agg(DISTINCT val::BIGINT), ARRAY[]::BIGINT[])
        INTO v_feature_ids
        FROM jsonb_array_elements_text(p_input->'feature_ids') AS val
        WHERE btrim(val) <> '';

        IF array_length(v_feature_ids, 1) IS NOT NULL THEN
            IF (SELECT COUNT(*) FROM public.features WHERE id = ANY(v_feature_ids)) <> array_length(v_feature_ids, 1) THEN
                RAISE EXCEPTION 'One or more selected features no longer exist.' USING ERRCODE = '22023';
            END IF;
        END IF;
    END IF;

    IF p_is_edit THEN
        UPDATE public.item_units SET
            item_model_id = v_model_id,
            serial_number = v_serial,
            asset_tag = v_asset_tag,
            color = v_color,
            condition_status = v_condition,
            status = v_status,
            current_location_id = v_location_id,
            purchase_date = v_purchase_date,
            warranty_expiry = v_warranty_expiry
        WHERE id = v_id;
    ELSE
        INSERT INTO public.item_units (
            item_model_id, serial_number, asset_tag, color,
            condition_status, status, current_location_id, purchase_date, warranty_expiry
        )
        VALUES (
            v_model_id, v_serial, v_asset_tag, v_color,
            v_condition, v_status, v_location_id, v_purchase_date, v_warranty_expiry
        )
        RETURNING id INTO v_id;
    END IF;

    IF v_has_features OR NOT p_is_edit THEN
        DELETE FROM public.item_unit_features WHERE item_unit_id = v_id;
        IF array_length(v_feature_ids, 1) IS NOT NULL THEN
            INSERT INTO public.item_unit_features (item_unit_id, feature_id)
            SELECT v_id, unnest(v_feature_ids);
        END IF;

        SELECT COALESCE(string_agg(name, ', ' ORDER BY name), 'None')
        INTO v_new_features
        FROM public.features
        WHERE id = ANY(v_feature_ids);

        v_changes := v_changes || jsonb_build_object(
            'features', jsonb_build_object('from', v_old_features, 'to', v_new_features)
        );
    END IF;

    IF NOT p_is_edit OR v_model_id IS DISTINCT FROM v_old.item_model_id THEN
        SELECT model_name INTO v_from_name FROM public.item_models WHERE id = v_old.item_model_id;
        SELECT model_name INTO v_to_name FROM public.item_models WHERE id = v_model_id;
        v_changes := v_changes || jsonb_build_object(
            'screen_type', jsonb_build_object('from', COALESCE(v_from_name, CASE WHEN v_old.item_model_id IS NULL THEN NULL ELSE 'Not recorded' END), 'to', COALESCE(v_to_name, 'Not recorded'))
        );
    END IF;
    IF NOT p_is_edit OR v_location_id IS DISTINCT FROM v_old.current_location_id THEN
        SELECT name INTO v_from_name FROM public.locations WHERE id = v_old.current_location_id;
        SELECT name INTO v_to_name FROM public.locations WHERE id = v_location_id;
        v_changes := v_changes || jsonb_build_object(
            'current_location', jsonb_build_object('from', COALESCE(v_from_name, CASE WHEN v_old.current_location_id IS NULL THEN NULL ELSE 'Not recorded' END), 'to', COALESCE(v_to_name, CASE WHEN v_location_id IS NULL THEN NULL ELSE 'Not recorded' END))
        );
    END IF;
    IF NOT p_is_edit OR v_serial IS DISTINCT FROM v_old.serial_number THEN
        v_changes := v_changes || jsonb_build_object('serial_number', jsonb_build_object('from', v_old.serial_number, 'to', v_serial));
    END IF;
    IF NOT p_is_edit OR v_asset_tag IS DISTINCT FROM v_old.asset_tag THEN
        v_changes := v_changes || jsonb_build_object('asset_tag', jsonb_build_object('from', v_old.asset_tag, 'to', v_asset_tag));
    END IF;
    IF NOT p_is_edit OR v_color IS DISTINCT FROM v_old.color THEN
        v_changes := v_changes || jsonb_build_object('color', jsonb_build_object('from', v_old.color, 'to', v_color));
    END IF;
    IF NOT p_is_edit OR v_condition IS DISTINCT FROM v_old.condition_status THEN
        v_changes := v_changes || jsonb_build_object('condition_status', jsonb_build_object('from', v_old.condition_status, 'to', v_condition));
    END IF;
    IF NOT p_is_edit OR v_status IS DISTINCT FROM v_old.status THEN
        v_changes := v_changes || jsonb_build_object('status', jsonb_build_object('from', v_old.status, 'to', v_status));
    END IF;
    IF NOT p_is_edit OR v_purchase_date IS DISTINCT FROM v_old.purchase_date THEN
        v_changes := v_changes || jsonb_build_object('purchase_date', jsonb_build_object('from', v_old.purchase_date, 'to', v_purchase_date));
    END IF;
    IF NOT p_is_edit OR v_warranty_expiry IS DISTINCT FROM v_old.warranty_expiry THEN
        v_changes := v_changes || jsonb_build_object('warranty_expiry', jsonb_build_object('from', v_old.warranty_expiry, 'to', v_warranty_expiry));
    END IF;

    INSERT INTO public.screen_events (
        item_unit_id, event_type, summary, details, occurred_at, performed_by, performed_by_name
    ) VALUES (
        v_id,
        CASE WHEN p_is_edit THEN 'screen_updated' ELSE 'screen_added' END,
        CASE WHEN p_is_edit THEN 'Screen details updated' ELSE 'Screen added' END,
        jsonb_build_object('changes', v_changes),
        now(),
        v_user.id,
        v_user.name
    );

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (
        v_user.id,
        CASE WHEN p_is_edit THEN 'update' ELSE 'create' END,
        'item_units',
        v_id,
        (CASE WHEN p_is_edit THEN 'Updated screen: ' ELSE 'Added screen: ' END) || v_serial
    );

    RETURN jsonb_build_object('id', v_id, 'serial_number', v_serial);
END;
$$;

-- 5. Record Screen Movement
CREATE OR REPLACE FUNCTION public.record_screen_movement(p_input JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_unit_id BIGINT;
    v_type TEXT;
    v_when_raw TEXT;
    v_when TIMESTAMPTZ;
    v_handler TEXT;
    v_notes TEXT;
    v_condition TEXT;
    v_key TEXT;
    v_unit public.item_units%ROWTYPE;
    v_prev public.deployment_logs%ROWTYPE;
    v_to public.locations%ROWTYPE;
    v_from_name TEXT;
    v_last TIMESTAMPTZ;
    v_sold BOOLEAN;
    v_install_loc BIGINT;
    v_status TEXT;
    v_open_repairs INTEGER;
    v_expected_loc BIGINT;
BEGIN
    v_user := private.require_operator();

    v_unit_id := NULLIF(btrim(COALESCE(p_input->>'item_unit_id', '')), '')::BIGINT;
    IF v_unit_id IS NULL OR v_unit_id < 1 THEN
        RAISE EXCEPTION 'Invalid screen.' USING ERRCODE = '22023';
    END IF;

    v_type := COALESCE(p_input->>'movement_type', '');
    IF v_type NOT IN ('demo_out', 'deploy', 'transfer', 'pullout', 'return_customer') THEN
        RAISE EXCEPTION 'Invalid movement.' USING ERRCODE = '22023';
    END IF;

    v_when_raw := replace(btrim(COALESCE(p_input->>'moved_at', '')), 'T', ' ');
    IF char_length(v_when_raw) = 16 THEN
        v_when_raw := v_when_raw || ':00';
    END IF;
    IF v_when_raw !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$' THEN
        RAISE EXCEPTION 'Use a valid movement time that is not in the future.' USING ERRCODE = '22023';
    END IF;
    v_when := (v_when_raw::TIMESTAMP AT TIME ZONE 'Asia/Manila');
    IF v_when > now() + INTERVAL '5 minutes' THEN
        RAISE EXCEPTION 'Use a valid movement time that is not in the future.' USING ERRCODE = '22023';
    END IF;

    v_handler := btrim(COALESCE(p_input->>'handled_by', ''));
    IF v_handler = '' OR char_length(v_handler) > 150 THEN
        RAISE EXCEPTION 'Check person handling the screen (maximum 150 characters).' USING ERRCODE = '22023';
    END IF;

    v_notes := NULLIF(btrim(COALESCE(p_input->>'notes', '')), '');
    IF v_notes IS NOT NULL AND char_length(v_notes) > 5000 THEN
        RAISE EXCEPTION 'Check notes (maximum 5000 characters).' USING ERRCODE = '22023';
    END IF;

    v_condition := COALESCE(NULLIF(p_input->>'condition_status', ''), 'used');
    IF v_condition NOT IN ('new', 'used', 'defective') THEN
        RAISE EXCEPTION 'Invalid condition.' USING ERRCODE = '22023';
    END IF;

    v_key := btrim(COALESCE(p_input->>'request_key', ''));
    IF v_key !~ '^[A-Za-z0-9_-]{16,64}$' THEN
        RAISE EXCEPTION 'Invalid movement request.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_unit FROM public.item_units WHERE id = v_unit_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Screen not found.' USING ERRCODE = 'P0002';
    END IF;

    SELECT * INTO v_prev FROM public.deployment_logs WHERE request_key = v_key;
    IF FOUND THEN
        IF v_prev.item_unit_id <> v_unit_id
           OR v_prev.movement_type <> v_type
           OR COALESCE(v_prev.to_location_id, 0) <> COALESCE(NULLIF(btrim(COALESCE(p_input->>'to_location_id', '')), '')::BIGINT, 0)
           OR v_prev.moved_at <> v_when
           OR v_prev.handled_by <> v_handler
           OR v_prev.notes IS DISTINCT FROM v_notes
           OR v_prev.condition_on_move IS DISTINCT FROM v_condition
           OR v_prev.moved_by IS DISTINCT FROM v_user.id THEN
            RAISE EXCEPTION 'This request was already used for a different movement.' USING ERRCODE = '23505';
        END IF;
        RETURN jsonb_build_object('replayed', true);
    END IF;

    IF p_input ? 'expected_location_id' THEN
        v_expected_loc := NULLIF(btrim(COALESCE(p_input->>'expected_location_id', '')), '')::BIGINT;
        IF v_unit.current_location_id IS DISTINCT FROM v_expected_loc THEN
            RAISE EXCEPTION 'The screen location changed. Refresh and try again.' USING ERRCODE = '23505';
        END IF;
    END IF;

    SELECT * INTO v_to
    FROM public.locations
    WHERE id = NULLIF(btrim(COALESCE(p_input->>'to_location_id', '')), '')::BIGINT;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The selected location no longer exists.' USING ERRCODE = '22023';
    END IF;

    IF v_unit.current_location_id IS NOT DISTINCT FROM v_to.id THEN
        RAISE EXCEPTION 'Choose a destination different from the current location.' USING ERRCODE = '22023';
    END IF;

    SELECT MAX(moved_at) INTO v_last FROM public.deployment_logs WHERE item_unit_id = v_unit_id;
    IF v_last IS NOT NULL AND v_when < v_last THEN
        RAISE EXCEPTION 'This movement is earlier than the latest recorded movement. Use the current movement time.' USING ERRCODE = '23505';
    END IF;

    IF v_unit.status = 'retired' THEN
        RAISE EXCEPTION 'Change the screen from Retired before recording another movement.' USING ERRCODE = '23505';
    END IF;

    v_sold := (v_unit.status = 'sold');
    IF v_sold AND v_type IN ('demo_out', 'deploy') THEN
        RAISE EXCEPTION 'Sold screens belong to the customer. Use Transfer, Pull Out, or Return to Customer.' USING ERRCODE = '23505';
    END IF;
    IF NOT v_sold AND v_type = 'return_customer' THEN
        RAISE EXCEPTION 'Return to Customer is for sold screens.' USING ERRCODE = '22023';
    END IF;

    IF v_type = 'return_customer' THEN
        SELECT installation_location_id INTO v_install_loc
        FROM public.screen_sales WHERE item_unit_id = v_unit_id;
        IF v_install_loc IS DISTINCT FROM v_to.id THEN
            RAISE EXCEPTION 'Return to the saved customer installation location. Update Sale Details first if it changed.' USING ERRCODE = '22023';
        END IF;
    END IF;

    IF v_sold THEN
        v_status := 'sold';
    ELSE
        v_status := COALESCE(p_input->>'status_after', '');
        IF v_type = 'demo_out' THEN
            v_status := 'on_demo';
        ELSIF v_type = 'deploy' THEN
            v_status := 'deployed';
        END IF;
        IF v_status NOT IN ('in_stock', 'on_demo', 'deployed', 'under_repair') THEN
            RAISE EXCEPTION 'Invalid status after movement.' USING ERRCODE = '22023';
        END IF;
        SELECT COUNT(*)::INTEGER INTO v_open_repairs
        FROM public.maintenance_logs WHERE item_unit_id = v_unit_id AND repair_status <> 'resolved';
        IF v_open_repairs > 0 THEN
            v_status := 'under_repair';
        END IF;
    END IF;

    IF v_unit.current_location_id IS NOT NULL THEN
        SELECT name INTO v_from_name FROM public.locations WHERE id = v_unit.current_location_id;
    END IF;

    INSERT INTO public.deployment_logs (
        item_unit_id, from_location_id, to_location_id, moved_by, notes,
        movement_type, moved_at, handled_by, condition_on_move,
        from_status, to_status, from_location_name, to_location_name, request_key
    ) VALUES (
        v_unit_id, v_unit.current_location_id, v_to.id, v_user.id, v_notes,
        v_type, v_when, v_handler, v_condition,
        v_unit.status, v_status, v_from_name, v_to.name, v_key
    );

    UPDATE public.item_units
    SET current_location_id = v_to.id, status = v_status, condition_status = v_condition
    WHERE id = v_unit_id;

    INSERT INTO public.screen_events (
        item_unit_id, event_type, summary, details, occurred_at, performed_by, performed_by_name
    ) VALUES (
        v_unit_id,
        v_type,
        initcap(replace(v_type, '_', ' ')),
        jsonb_build_object(
            'from', COALESCE(v_from_name, 'Not recorded'),
            'to', v_to.name,
            'handled_by', v_handler,
            'condition', v_condition,
            'notes', v_notes,
            'from_status', v_unit.status,
            'to_status', v_status
        ),
        v_when,
        v_user.id,
        v_user.name
    );

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (v_user.id, 'update', 'item_units', v_unit_id, format('Screen %s: %s to %s', v_unit.serial_number, v_type, v_to.name));

    RETURN jsonb_build_object('replayed', false);
END;
$$;

-- 6. Record or Update Screen Sale
CREATE OR REPLACE FUNCTION public.save_screen_sale(
    p_input JSONB,
    p_is_edit BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_unit_id BIGINT;
    v_unit public.item_units%ROWTYPE;
    v_existing public.screen_sales%ROWTYPE;
    v_has_existing BOOLEAN := FALSE;
    v_open_repairs INTEGER;
    v_customer_name TEXT;
    v_contact_person TEXT;
    v_contact_number TEXT;
    v_sale_date DATE;
    v_loc_id BIGINT;
    v_loc_name TEXT;
    v_warranty_start DATE;
    v_warranty_end DATE;
    v_warranty_notes TEXT;
    v_notes TEXT;
    v_details JSONB;
BEGIN
    v_user := private.require_operator();

    v_unit_id := NULLIF(btrim(COALESCE(p_input->>'item_unit_id', '')), '')::BIGINT;
    IF v_unit_id IS NULL OR v_unit_id < 1 THEN
        RAISE EXCEPTION 'Invalid screen.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_unit FROM public.item_units WHERE id = v_unit_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Screen not found.' USING ERRCODE = 'P0002';
    END IF;

    SELECT * INTO v_existing FROM public.screen_sales WHERE item_unit_id = v_unit_id FOR UPDATE;
    v_has_existing := FOUND;

    IF p_is_edit AND NOT v_has_existing THEN
        RAISE EXCEPTION 'Sale not found.' USING ERRCODE = 'P0002';
    END IF;
    IF NOT p_is_edit AND v_has_existing THEN
        RAISE EXCEPTION 'This screen is already recorded as Sold. Edit Sale Details instead.' USING ERRCODE = '23505';
    END IF;
    IF NOT p_is_edit AND v_unit.status = 'retired' THEN
        RAISE EXCEPTION 'Review the retired screen before recording a sale.' USING ERRCODE = '23505';
    END IF;

    SELECT COUNT(*)::INTEGER INTO v_open_repairs
    FROM public.maintenance_logs WHERE item_unit_id = v_unit_id AND repair_status <> 'resolved';
    IF NOT p_is_edit AND v_open_repairs > 0 THEN
        RAISE EXCEPTION 'Resolve open repairs before selling this screen.' USING ERRCODE = '23505';
    END IF;

    v_customer_name := btrim(COALESCE(CASE WHEN p_input ? 'customer_name' THEN p_input->>'customer_name' ELSE v_existing.customer_name END, ''));
    v_contact_person := btrim(COALESCE(CASE WHEN p_input ? 'contact_person' THEN p_input->>'contact_person' ELSE v_existing.contact_person END, ''));
    v_contact_number := btrim(COALESCE(CASE WHEN p_input ? 'contact_number' THEN p_input->>'contact_number' ELSE v_existing.contact_number END, ''));
    IF v_customer_name = '' OR char_length(v_customer_name) > 150 THEN
        RAISE EXCEPTION 'Check customer name (maximum 150 characters).' USING ERRCODE = '22023';
    END IF;
    IF v_contact_person = '' OR char_length(v_contact_person) > 150 THEN
        RAISE EXCEPTION 'Check contact person (maximum 150 characters).' USING ERRCODE = '22023';
    END IF;
    IF v_contact_number = '' OR char_length(v_contact_number) > 50 THEN
        RAISE EXCEPTION 'Check contact number (maximum 50 characters).' USING ERRCODE = '22023';
    END IF;

    v_sale_date := NULLIF(btrim(COALESCE(CASE WHEN p_input ? 'sale_date' THEN p_input->>'sale_date' ELSE v_existing.sale_date::TEXT END, '')), '')::DATE;
    IF v_sale_date IS NULL OR v_sale_date > (now() AT TIME ZONE 'Asia/Manila')::DATE THEN
        RAISE EXCEPTION 'Enter a sale date that is not in the future.' USING ERRCODE = '22023';
    END IF;

    v_loc_id := NULLIF(btrim(COALESCE(CASE WHEN p_input ? 'installation_location_id' THEN p_input->>'installation_location_id' ELSE v_existing.installation_location_id::TEXT END, '')), '')::BIGINT;
    SELECT name INTO v_loc_name FROM public.locations WHERE id = v_loc_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The selected installation location no longer exists.' USING ERRCODE = '22023';
    END IF;

    v_warranty_start := NULLIF(btrim(COALESCE(CASE WHEN p_input ? 'warranty_start' THEN p_input->>'warranty_start' ELSE v_existing.warranty_start::TEXT END, '')), '')::DATE;
    v_warranty_end := NULLIF(btrim(COALESCE(CASE WHEN p_input ? 'warranty_end' THEN p_input->>'warranty_end' ELSE v_existing.warranty_end::TEXT END, '')), '')::DATE;
    IF v_warranty_end IS NOT NULL AND v_warranty_start IS NULL THEN
        RAISE EXCEPTION 'Enter the warranty start date.' USING ERRCODE = '22023';
    END IF;
    IF v_warranty_start IS NOT NULL AND v_warranty_end IS NOT NULL AND v_warranty_end < v_warranty_start THEN
        RAISE EXCEPTION 'Warranty expiry must be on or after its start date.' USING ERRCODE = '22023';
    END IF;

    v_warranty_notes := NULLIF(btrim(COALESCE(CASE WHEN p_input ? 'warranty_notes' THEN p_input->>'warranty_notes' ELSE v_existing.warranty_notes END, '')), '');
    v_notes := NULLIF(btrim(COALESCE(CASE WHEN p_input ? 'notes' THEN p_input->>'notes' ELSE v_existing.notes END, '')), '');

    IF p_is_edit THEN
        UPDATE public.screen_sales SET
            customer_name = v_customer_name,
            contact_person = v_contact_person,
            contact_number = v_contact_number,
            sale_date = v_sale_date,
            installation_location_id = v_loc_id,
            warranty_start = v_warranty_start,
            warranty_end = v_warranty_end,
            warranty_notes = v_warranty_notes,
            notes = v_notes
        WHERE item_unit_id = v_unit_id;
    ELSE
        INSERT INTO public.screen_sales (
            item_unit_id, customer_name, contact_person, contact_number, sale_date,
            installation_location_id, warranty_start, warranty_end, warranty_notes, notes, recorded_by
        ) VALUES (
            v_unit_id, v_customer_name, v_contact_person, v_contact_number, v_sale_date,
            v_loc_id, v_warranty_start, v_warranty_end, v_warranty_notes, v_notes, v_user.id
        );
    END IF;

    UPDATE public.item_units SET status = 'sold', warranty_expiry = v_warranty_end WHERE id = v_unit_id;

    v_details := jsonb_build_object(
        'customer_name', v_customer_name,
        'contact_person', v_contact_person,
        'contact_number', v_contact_number,
        'sale_date', v_sale_date,
        'installation_location_id', v_loc_id,
        'installation_location', v_loc_name,
        'warranty_start', v_warranty_start,
        'warranty_end', v_warranty_end,
        'warranty_notes', v_warranty_notes,
        'notes', v_notes
    );

    INSERT INTO public.screen_events (
        item_unit_id, event_type, summary, details, occurred_at, performed_by, performed_by_name
    ) VALUES (
        v_unit_id,
        CASE WHEN p_is_edit THEN 'sale_updated' ELSE 'sold' END,
        CASE WHEN p_is_edit THEN 'Sale details updated' ELSE 'Screen sold' END,
        v_details,
        CASE WHEN p_is_edit THEN now() ELSE (v_sale_date::TIMESTAMP AT TIME ZONE 'Asia/Manila') END,
        v_user.id,
        v_user.name
    );

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (
        v_user.id,
        CASE WHEN p_is_edit THEN 'update' ELSE 'create' END,
        'screen_sales',
        v_unit_id,
        (CASE WHEN p_is_edit THEN 'Updated sale for ' ELSE 'Sold screen ' END) || v_unit.serial_number
    );

    RETURN jsonb_build_object('item_unit_id', v_unit_id);
END;
$$;

-- 7. Report or Update Repair Record
CREATE OR REPLACE FUNCTION public.save_repair_record(
    p_input JSONB,
    p_is_edit BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_id BIGINT;
    v_unit_id BIGINT;
    v_unit public.item_units%ROWTYPE;
    v_existing public.maintenance_logs%ROWTYPE;
    v_client_name TEXT;
    v_contact_person TEXT;
    v_contact_number TEXT;
    v_color TEXT;
    v_warranty_status TEXT;
    v_defective_part TEXT;
    v_issue TEXT;
    v_repair_status TEXT;
    v_technician TEXT;
    v_resolution_notes TEXT;
    v_remarks TEXT;
    v_reported_date DATE;
    v_reported_at TIMESTAMPTZ;
    v_resolved_at TIMESTAMPTZ;
    v_just_resolved BOOLEAN;
    v_return_status TEXT;
    v_repair_mode TEXT;
    v_repair_loc_id BIGINT;
    v_loc public.locations%ROWTYPE;
    v_remaining INTEGER;
    v_unit_status TEXT;
    v_event_type TEXT;
    v_details JSONB;
BEGIN
    v_user := private.require_operator();

    IF p_is_edit THEN
        v_id := NULLIF(btrim(COALESCE(p_input->>'id', '')), '')::BIGINT;
        IF v_id IS NULL OR v_id < 1 THEN
            RAISE EXCEPTION 'Invalid repair ID.' USING ERRCODE = '22023';
        END IF;
        SELECT item_unit_id INTO v_unit_id FROM public.maintenance_logs WHERE id = v_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Repair not found.' USING ERRCODE = 'P0002';
        END IF;
    ELSE
        v_unit_id := NULLIF(btrim(COALESCE(p_input->>'item_unit_id', '')), '')::BIGINT;
        IF v_unit_id IS NULL OR v_unit_id < 1 THEN
            RAISE EXCEPTION 'Invalid screen.' USING ERRCODE = '22023';
        END IF;
    END IF;

    SELECT * INTO v_unit FROM public.item_units WHERE id = v_unit_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Screen not found.' USING ERRCODE = 'P0002';
    END IF;

    IF NOT p_is_edit AND v_unit.status = 'retired' THEN
        RAISE EXCEPTION 'Restore the retired screen to active use before logging a repair.' USING ERRCODE = '23505';
    END IF;

    IF p_is_edit THEN
        SELECT * INTO v_existing FROM public.maintenance_logs WHERE id = v_id FOR UPDATE;
        IF p_input ? 'item_unit_id' AND NULLIF(btrim(COALESCE(p_input->>'item_unit_id', '')), '')::BIGINT <> v_unit_id THEN
            RAISE EXCEPTION 'An existing repair stays linked to its original screen. Create a separate repair for another screen.' USING ERRCODE = '22023';
        END IF;
    END IF;

    v_client_name := NULLIF(btrim(COALESCE(CASE WHEN p_input ? 'client_name' THEN p_input->>'client_name' ELSE v_existing.client_name END, '')), '');
    v_contact_person := NULLIF(btrim(COALESCE(CASE WHEN p_input ? 'contact_person' THEN p_input->>'contact_person' ELSE v_existing.contact_person END, '')), '');
    v_contact_number := NULLIF(btrim(COALESCE(CASE WHEN p_input ? 'contact_number' THEN p_input->>'contact_number' ELSE v_existing.contact_number END, '')), '');
    v_color := NULLIF(btrim(COALESCE(CASE WHEN p_input ? 'color' THEN p_input->>'color' ELSE v_existing.color END, '')), '');
    v_defective_part := NULLIF(btrim(COALESCE(CASE WHEN p_input ? 'defective_part' THEN p_input->>'defective_part' ELSE v_existing.defective_part END, '')), '');
    v_technician := NULLIF(btrim(COALESCE(CASE WHEN p_input ? 'technician' THEN p_input->>'technician' ELSE v_existing.technician END, '')), '');
    v_resolution_notes := NULLIF(btrim(COALESCE(CASE WHEN p_input ? 'resolution_notes' THEN p_input->>'resolution_notes' ELSE v_existing.resolution_notes END, '')), '');
    v_remarks := NULLIF(btrim(COALESCE(CASE WHEN p_input ? 'remarks' THEN p_input->>'remarks' ELSE v_existing.remarks END, '')), '');

    v_issue := btrim(COALESCE(CASE WHEN p_input ? 'issue_description' THEN p_input->>'issue_description' ELSE v_existing.issue_description END, ''));
    IF v_issue = '' OR char_length(v_issue) > 5000 THEN
        RAISE EXCEPTION 'Check issue description (maximum 5000 characters).' USING ERRCODE = '22023';
    END IF;

    v_warranty_status := COALESCE(NULLIF(CASE WHEN p_input ? 'warranty_status' THEN p_input->>'warranty_status' ELSE v_existing.warranty_status END, ''), 'unknown');
    IF v_warranty_status NOT IN ('active', 'expired', 'unknown') THEN
        RAISE EXCEPTION 'Invalid warranty status.' USING ERRCODE = '22023';
    END IF;

    v_repair_status := COALESCE(NULLIF(CASE WHEN p_input ? 'repair_status' THEN p_input->>'repair_status' ELSE v_existing.repair_status END, ''), 'pending');
    IF v_repair_status NOT IN ('pending', 'in_progress', 'resolved') THEN
        RAISE EXCEPTION 'Invalid repair status.' USING ERRCODE = '22023';
    END IF;

    v_reported_date := COALESCE(
        NULLIF(btrim(COALESCE(p_input->>'date_reported', '')), '')::DATE,
        CASE WHEN p_is_edit THEN (v_existing.reported_at AT TIME ZONE 'Asia/Manila')::DATE ELSE (now() AT TIME ZONE 'Asia/Manila')::DATE END
    );
    IF p_is_edit THEN
        v_reported_at := ((v_reported_date::TEXT || ' ' || to_char(v_existing.reported_at AT TIME ZONE 'Asia/Manila', 'HH24:MI:SS'))::TIMESTAMP AT TIME ZONE 'Asia/Manila');
    ELSE
        v_reported_at := ((v_reported_date::TEXT || ' ' || to_char(now() AT TIME ZONE 'Asia/Manila', 'HH24:MI:SS'))::TIMESTAMP AT TIME ZONE 'Asia/Manila');
    END IF;

    v_just_resolved := (v_repair_status = 'resolved') AND (NOT p_is_edit OR v_existing.repair_status <> 'resolved');

    IF v_unit.status = 'sold' AND v_just_resolved THEN
        v_return_status := 'sold';
    ELSIF v_just_resolved THEN
        v_return_status := COALESCE(p_input->>'return_status', '');
        IF v_return_status NOT IN ('in_stock', 'on_demo', 'deployed', 'sold') THEN
            RAISE EXCEPTION 'Invalid status after repair.' USING ERRCODE = '22023';
        END IF;
        IF v_return_status = 'sold' THEN
            RAISE EXCEPTION 'Use Record Sale to mark a screen Sold.' USING ERRCODE = '22023';
        END IF;
    ELSIF v_repair_status <> 'resolved' THEN
        v_return_status := NULL;
    ELSE
        v_return_status := v_existing.return_status;
    END IF;

    IF v_repair_status <> 'resolved' THEN
        v_resolved_at := NULL;
    ELSIF v_just_resolved THEN
        v_resolved_at := now();
    ELSE
        v_resolved_at := v_existing.resolved_at;
    END IF;

    v_repair_mode := COALESCE(NULLIF(p_input->>'repair_mode', ''), v_existing.repair_mode, 'warehouse');
    IF v_repair_mode NOT IN ('warehouse', 'on_site') THEN
        RAISE EXCEPTION 'Invalid repair location type.' USING ERRCODE = '22023';
    END IF;

    v_repair_loc_id := COALESCE(
        NULLIF(btrim(COALESCE(p_input->>'repair_location_id', '')), '')::BIGINT,
        v_existing.repair_location_id
    );
    IF v_repair_loc_id IS NULL THEN
        RAISE EXCEPTION 'Choose where this repair will be performed.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_loc FROM public.locations WHERE id = v_repair_loc_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The selected location no longer exists.' USING ERRCODE = '22023';
    END IF;

    IF v_repair_mode = 'warehouse' AND v_loc.type <> 'warehouse' THEN
        RAISE EXCEPTION 'Choose a Warehouse location for warehouse repairs.' USING ERRCODE = '22023';
    END IF;
    IF v_repair_mode = 'on_site' AND v_loc.type = 'warehouse' THEN
        RAISE EXCEPTION 'Choose the customer/site location for on-site repairs.' USING ERRCODE = '22023';
    END IF;
    IF v_repair_status <> 'pending' AND v_unit.current_location_id IS DISTINCT FROM v_loc.id THEN
        RAISE EXCEPTION 'Record the screen movement to this repair location before starting or completing the repair.' USING ERRCODE = '23505';
    END IF;
    IF v_repair_status = 'resolved' AND v_resolution_notes IS NULL THEN
        RAISE EXCEPTION 'Describe the work done before resolving this repair.' USING ERRCODE = '22023';
    END IF;

    IF p_is_edit THEN
        UPDATE public.maintenance_logs SET
            client_name = v_client_name,
            contact_person = v_contact_person,
            contact_number = v_contact_number,
            color = v_color,
            warranty_status = v_warranty_status,
            defective_part = v_defective_part,
            issue_description = v_issue,
            repair_status = v_repair_status,
            technician = v_technician,
            resolution_notes = v_resolution_notes,
            remarks = v_remarks,
            reported_at = v_reported_at,
            resolved_at = v_resolved_at,
            return_status = v_return_status,
            repair_mode = v_repair_mode,
            repair_location_id = v_loc.id
        WHERE id = v_id;
    ELSE
        INSERT INTO public.maintenance_logs (
            item_unit_id, reported_by, client_name, contact_person, contact_number, color,
            warranty_status, defective_part, issue_description, repair_status, technician,
            resolution_notes, remarks, reported_at, resolved_at, return_status, repair_mode, repair_location_id
        ) VALUES (
            v_unit_id, v_user.id, v_client_name, v_contact_person, v_contact_number, v_color,
            v_warranty_status, v_defective_part, v_issue, v_repair_status, v_technician,
            v_resolution_notes, v_remarks, v_reported_at, v_resolved_at, v_return_status, v_repair_mode, v_loc.id
        )
        RETURNING id INTO v_id;
    END IF;

    SELECT COUNT(*)::INTEGER INTO v_remaining
    FROM public.maintenance_logs WHERE item_unit_id = v_unit_id AND repair_status <> 'resolved';

    v_unit_status := v_unit.status;
    IF v_unit.status = 'sold' THEN
        v_unit_status := 'sold';
    ELSIF v_remaining > 0 THEN
        v_unit_status := 'under_repair';
    ELSIF v_just_resolved THEN
        v_unit_status := v_return_status;
    END IF;

    IF v_unit.status IS DISTINCT FROM v_unit_status THEN
        UPDATE public.item_units SET status = v_unit_status WHERE id = v_unit_id;
        INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
        VALUES (
            v_user.id, 'status_change', 'item_units', v_unit_id,
            format('Screen %s: %s to %s. Repair #%s updated.', v_unit.serial_number, v_unit.status, v_unit_status, v_id)
        );
    END IF;

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (
        v_user.id,
        CASE WHEN p_is_edit THEN 'update' ELSE 'create' END,
        'maintenance_logs',
        v_id,
        format('Repair #%s for %s: %s to %s', v_id, v_unit.serial_number, COALESCE(v_existing.repair_status, 'new'), v_repair_status)
    );

    v_event_type := CASE
        WHEN NOT p_is_edit THEN 'repair_reported'
        WHEN v_just_resolved THEN 'repair_resolved'
        WHEN v_existing.repair_status = 'resolved' AND v_repair_status <> 'resolved' THEN 'repair_reopened'
        ELSE 'repair_updated'
    END;

    v_details := jsonb_build_object(
        'repair_id', v_id,
        'issue', v_issue,
        'status', v_repair_status,
        'technician', v_technician,
        'repair_mode', v_repair_mode,
        'repair_location', v_loc.name,
        'work_done', v_resolution_notes,
        'remarks', v_remarks,
        'reported_at', to_char(v_reported_at AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS'),
        'resolved_at', CASE WHEN v_resolved_at IS NULL THEN NULL ELSE to_char(v_resolved_at AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') END
    );

    INSERT INTO public.screen_events (
        item_unit_id, event_type, summary, details, occurred_at, performed_by, performed_by_name
    ) VALUES (
        v_unit_id,
        v_event_type,
        initcap(replace(v_event_type, '_', ' ')) || ' #' || v_id,
        v_details,
        CASE
            WHEN NOT p_is_edit THEN v_reported_at
            WHEN v_just_resolved THEN v_resolved_at
            ELSE now()
        END,
        v_user.id,
        v_user.name
    );

    IF NOT p_is_edit AND v_just_resolved THEN
        INSERT INTO public.screen_events (
            item_unit_id, event_type, summary, details, occurred_at, performed_by, performed_by_name
        ) VALUES (
            v_unit_id, 'repair_resolved', 'Repair resolved #' || v_id, v_details, now(), v_user.id, v_user.name
        );
    END IF;

    RETURN jsonb_build_object('id', v_id, 'unit_status', v_unit_status, 'open_repairs', v_remaining);
END;
$$;

-- 8. Parts Creation, Update & Stock Movements
CREATE OR REPLACE FUNCTION public.create_part(p_input JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_name TEXT;
    v_notes TEXT;
    v_location_id BIGINT;
    v_qty INTEGER;
    v_id BIGINT;
BEGIN
    v_user := private.require_operator();

    v_name := btrim(COALESCE(p_input->>'part_name', ''));
    IF v_name = '' OR char_length(v_name) > 150 THEN
        RAISE EXCEPTION 'Part name is required and must fit within 150 characters.' USING ERRCODE = '22023';
    END IF;

    v_notes := NULLIF(btrim(COALESCE(p_input->>'notes', '')), '');
    IF v_notes IS NOT NULL AND char_length(v_notes) > 5000 THEN
        RAISE EXCEPTION 'Notes must fit within 5000 characters.' USING ERRCODE = '22023';
    END IF;

    v_location_id := NULLIF(btrim(COALESCE(p_input->>'location_id', '')), '')::BIGINT;
    IF v_location_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.locations WHERE id = v_location_id) THEN
        RAISE EXCEPTION 'The selected location no longer exists.' USING ERRCODE = '22023';
    END IF;

    v_qty := COALESCE(NULLIF(btrim(COALESCE(p_input->>'initial_quantity', '')), '')::INTEGER, 0);
    IF v_qty < 0 THEN
        RAISE EXCEPTION 'Opening quantity is outside the allowed range.' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.parts (part_name, location_id, quantity, notes)
    VALUES (v_name, v_location_id, v_qty, v_notes)
    RETURNING id INTO v_id;

    IF v_qty > 0 THEN
        INSERT INTO public.part_stock_movements (
            part_id, movement_type, quantity, balance_before, balance_after, reason, performed_by, performed_by_name
        ) VALUES (
            v_id, 'opening', v_qty, 0, v_qty, 'Opening stock', v_user.id, v_user.name
        );
    END IF;

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (v_user.id, 'create', 'parts', v_id, format('Added part: %s, opening stock: %s', v_name, v_qty));

    RETURN jsonb_build_object('id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.update_part(p_input JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_id BIGINT;
    v_name TEXT;
    v_notes TEXT;
    v_location_id BIGINT;
    v_part public.parts%ROWTYPE;
BEGIN
    v_user := private.require_operator();

    v_id := NULLIF(btrim(COALESCE(p_input->>'id', '')), '')::BIGINT;
    IF v_id IS NULL OR v_id < 1 THEN
        RAISE EXCEPTION 'Part ID must be a whole number.' USING ERRCODE = '22023';
    END IF;

    v_name := btrim(COALESCE(p_input->>'part_name', ''));
    IF v_name = '' OR char_length(v_name) > 150 THEN
        RAISE EXCEPTION 'Part name is required and must fit within 150 characters.' USING ERRCODE = '22023';
    END IF;

    v_notes := NULLIF(btrim(COALESCE(p_input->>'notes', '')), '');
    v_location_id := NULLIF(btrim(COALESCE(p_input->>'location_id', '')), '')::BIGINT;
    IF v_location_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.locations WHERE id = v_location_id) THEN
        RAISE EXCEPTION 'The selected location no longer exists.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_part FROM public.parts WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Part not found.' USING ERRCODE = 'P0002';
    END IF;

    IF v_part.location_id IS DISTINCT FROM v_location_id AND v_part.quantity > 0 THEN
        RAISE EXCEPTION 'Issue the remaining stock before changing location, then receive it at the new location.' USING ERRCODE = '23505';
    END IF;

    UPDATE public.parts
    SET part_name = v_name, location_id = v_location_id, notes = v_notes
    WHERE id = v_id;

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (v_user.id, 'update', 'parts', v_id, 'Updated part: ' || v_name);

    RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.move_part_stock(p_input JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_id BIGINT;
    v_type TEXT;
    v_qty INTEGER;
    v_reason TEXT;
    v_key TEXT;
    v_part public.parts%ROWTYPE;
    v_prev public.part_stock_movements%ROWTYPE;
    v_before INTEGER;
    v_after INTEGER;
    v_movement_id BIGINT;
BEGIN
    v_user := private.require_operator();

    v_id := NULLIF(btrim(COALESCE(p_input->>'part_id', '')), '')::BIGINT;
    IF v_id IS NULL OR v_id < 1 THEN
        RAISE EXCEPTION 'Part ID must be a whole number.' USING ERRCODE = '22023';
    END IF;

    v_type := COALESCE(p_input->>'movement_type', '');
    IF v_type NOT IN ('in', 'out') THEN
        RAISE EXCEPTION 'Choose Stock In or Stock Out.' USING ERRCODE = '22023';
    END IF;

    v_qty := NULLIF(btrim(COALESCE(p_input->>'quantity', '')), '')::INTEGER;
    IF v_qty IS NULL OR v_qty < 1 THEN
        RAISE EXCEPTION 'Quantity must be a whole number.' USING ERRCODE = '22023';
    END IF;

    v_reason := btrim(COALESCE(p_input->>'reason', ''));
    IF v_reason = '' OR char_length(v_reason) > 255 THEN
        RAISE EXCEPTION 'Reason is required and must fit within 255 characters.' USING ERRCODE = '22023';
    END IF;

    v_key := btrim(COALESCE(p_input->>'request_key', ''));
    IF v_key !~ '^[A-Za-z0-9_-]{16,64}$' THEN
        RAISE EXCEPTION 'Invalid stock request key.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_part FROM public.parts WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Part not found.' USING ERRCODE = 'P0002';
    END IF;

    SELECT * INTO v_prev FROM public.part_stock_movements WHERE request_key = v_key;
    IF FOUND THEN
        IF v_prev.part_id <> v_id
           OR v_prev.movement_type <> v_type
           OR v_prev.quantity <> v_qty
           OR v_prev.reason <> v_reason
           OR v_prev.performed_by IS DISTINCT FROM v_user.id THEN
            RAISE EXCEPTION 'This stock request was already used. Refresh the list and open a new stock action.' USING ERRCODE = '23505';
        END IF;
        RETURN jsonb_build_object('replayed', true, 'quantity', v_part.quantity);
    END IF;

    v_before := v_part.quantity;
    IF v_type = 'out' AND v_qty > v_before THEN
        RAISE EXCEPTION 'Only % pieces are available. Refresh stock and try again.', v_before USING ERRCODE = '23505';
    END IF;

    v_after := CASE WHEN v_type = 'in' THEN v_before + v_qty ELSE v_before - v_qty END;
    UPDATE public.parts SET quantity = v_after WHERE id = v_id;

    INSERT INTO public.part_stock_movements (
        part_id, movement_type, quantity, balance_before, balance_after,
        reason, performed_by, performed_by_name, request_key
    ) VALUES (
        v_id, v_type, v_qty, v_before, v_after,
        v_reason, v_user.id, v_user.name, v_key
    )
    RETURNING id INTO v_movement_id;

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (
        v_user.id, 'update', 'parts', v_id,
        format('Stock %s: %s, %s pieces (%s to %s). Reason: %s', v_type, v_part.part_name, v_qty, v_before, v_after, v_reason)
    );

    RETURN jsonb_build_object('movement_id', v_movement_id, 'quantity', v_after, 'replayed', false);
END;
$$;
