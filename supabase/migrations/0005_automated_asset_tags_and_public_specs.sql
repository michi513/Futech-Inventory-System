-- FuTECH Inventory System: Automated Asset Tags, Optional Serial Numbers, & Public QR Specs

-- 1. Schema & Existing Unit Data Migration
ALTER TABLE public.item_units
    ALTER COLUMN serial_number DROP NOT NULL;

UPDATE public.item_units
SET asset_tag = btrim(serial_number),
    serial_number = NULL
WHERE (asset_tag IS NULL OR btrim(asset_tag) = '')
  AND serial_number IS NOT NULL
  AND btrim(serial_number) <> '';

UPDATE public.item_units
SET serial_number = NULL
WHERE serial_number IS NOT NULL AND btrim(serial_number) = '';

ALTER TABLE public.item_units
    ALTER COLUMN asset_tag SET NOT NULL;

ALTER TABLE public.item_units
    DROP CONSTRAINT IF EXISTS chk_item_units_asset_tag_nonempty,
    ADD CONSTRAINT chk_item_units_asset_tag_nonempty CHECK (btrim(asset_tag) <> ''),
    DROP CONSTRAINT IF EXISTS chk_item_units_serial_nonempty,
    ADD CONSTRAINT chk_item_units_serial_nonempty CHECK (serial_number IS NULL OR btrim(serial_number) <> '');

-- 2. Sequential Asset Tag Generator
CREATE OR REPLACE FUNCTION public.next_unit_asset_tag(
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
    v_tag TEXT;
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
        -- Lock all models sharing this prefix so concurrent inserts across variants never collide.
        PERFORM 1
        FROM public.item_models
        WHERE public.derive_serial_prefix(model_name, serial_prefix) = v_prefix
        FOR UPDATE;

        FOR v_tag IN
            SELECT asset_tag
            FROM public.item_units
            WHERE asset_tag LIKE v_like
            FOR UPDATE
        LOOP
            v_match := regexp_match(v_tag, v_regex, 'i');
            IF v_match IS NOT NULL THEN
                v_seq := v_match[1]::INTEGER;
                IF v_seq > v_max_seq THEN
                    v_max_seq := v_seq;
                END IF;
            END IF;
        END LOOP;
    ELSE
        FOR v_tag IN
            SELECT asset_tag
            FROM public.item_units
            WHERE asset_tag LIKE v_like
        LOOP
            v_match := regexp_match(v_tag, v_regex, 'i');
            IF v_match IS NOT NULL THEN
                v_seq := v_match[1]::INTEGER;
                IF v_seq > v_max_seq THEN
                    v_max_seq := v_seq;
                END IF;
            END IF;
        END LOOP;
    END IF;

    v_seq := v_max_seq + 1;
    v_tag := format('%s-%s-%s', v_prefix, lpad(v_year::TEXT, 4, '0'), lpad(v_seq::TEXT, 4, '0'));

    RETURN jsonb_build_object(
        'asset_tag', v_tag,
        'prefix', v_prefix,
        'year', v_year,
        'sequence', v_seq
    );
END;
$$;

-- 3. Create or Update Screen Unit (Automated Read-Only Asset Tag + Optional Serial Number + Hardware Specs)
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
    v_processor TEXT;
    v_ram TEXT;
    v_storage_capacity TEXT;
    v_os_version TEXT;
    v_architecture TEXT;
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
        v_generated := public.next_unit_asset_tag(v_model_id, TRUE);
        v_asset_tag := v_generated->>'asset_tag';
    ELSE
        v_asset_tag := v_old.asset_tag;
    END IF;

    IF v_asset_tag IS NULL OR btrim(v_asset_tag) = '' OR char_length(v_asset_tag) > 100 THEN
        RAISE EXCEPTION 'Check asset tag (maximum 100 characters).' USING ERRCODE = '22023';
    END IF;

    v_serial := CASE
        WHEN p_input ? 'serial_number' THEN NULLIF(btrim(COALESCE(p_input->>'serial_number', '')), '')
        WHEN p_is_edit THEN v_old.serial_number
        ELSE NULL
    END;
    IF v_serial IS NOT NULL AND char_length(v_serial) > 100 THEN
        RAISE EXCEPTION 'Check serial number (maximum 100 characters).' USING ERRCODE = '22023';
    END IF;

    v_color := CASE
        WHEN p_input ? 'color' THEN NULLIF(btrim(COALESCE(p_input->>'color', '')), '')
        WHEN p_is_edit THEN v_old.color
        ELSE NULL
    END;
    IF v_color IS NOT NULL AND char_length(v_color) > 50 THEN
        RAISE EXCEPTION 'Check color (maximum 50 characters).' USING ERRCODE = '22023';
    END IF;

    v_processor := CASE
        WHEN p_input ? 'processor' THEN NULLIF(btrim(COALESCE(p_input->>'processor', '')), '')
        WHEN p_is_edit THEN v_old.processor
        ELSE NULL
    END;
    IF v_processor IS NOT NULL AND char_length(v_processor) > 150 THEN
        RAISE EXCEPTION 'Check processor / CPU (maximum 150 characters).' USING ERRCODE = '22023';
    END IF;

    v_ram := CASE
        WHEN p_input ? 'ram' THEN NULLIF(btrim(COALESCE(p_input->>'ram', '')), '')
        WHEN p_is_edit THEN v_old.ram
        ELSE NULL
    END;
    IF v_ram IS NOT NULL AND char_length(v_ram) > 50 THEN
        RAISE EXCEPTION 'Check RAM (maximum 50 characters).' USING ERRCODE = '22023';
    END IF;

    v_storage_capacity := CASE
        WHEN p_input ? 'storage_capacity' THEN NULLIF(btrim(COALESCE(p_input->>'storage_capacity', '')), '')
        WHEN p_is_edit THEN v_old.storage_capacity
        ELSE NULL
    END;
    IF v_storage_capacity IS NOT NULL AND char_length(v_storage_capacity) > 50 THEN
        RAISE EXCEPTION 'Check storage capacity (maximum 50 characters).' USING ERRCODE = '22023';
    END IF;

    v_os_version := CASE
        WHEN p_input ? 'os_version' THEN NULLIF(btrim(COALESCE(p_input->>'os_version', '')), '')
        WHEN p_is_edit THEN v_old.os_version
        ELSE NULL
    END;
    IF v_os_version IS NOT NULL AND char_length(v_os_version) > 100 THEN
        RAISE EXCEPTION 'Check OS version (maximum 100 characters).' USING ERRCODE = '22023';
    END IF;

    v_architecture := CASE
        WHEN p_input ? 'architecture' THEN NULLIF(btrim(COALESCE(p_input->>'architecture', '')), '')
        WHEN p_is_edit THEN v_old.architecture
        ELSE NULL
    END;
    IF v_architecture IS NOT NULL AND char_length(v_architecture) > 50 THEN
        RAISE EXCEPTION 'Check architecture (maximum 50 characters).' USING ERRCODE = '22023';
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
            processor = v_processor,
            ram = v_ram,
            storage_capacity = v_storage_capacity,
            os_version = v_os_version,
            architecture = v_architecture,
            condition_status = v_condition,
            status = v_status,
            current_location_id = v_location_id,
            purchase_date = v_purchase_date,
            warranty_expiry = v_warranty_expiry
        WHERE id = v_id;
    ELSE
        INSERT INTO public.item_units (
            item_model_id, serial_number, asset_tag, color,
            processor, ram, storage_capacity, os_version, architecture,
            condition_status, status, current_location_id, purchase_date, warranty_expiry
        )
        VALUES (
            v_model_id, v_serial, v_asset_tag, v_color,
            v_processor, v_ram, v_storage_capacity, v_os_version, v_architecture,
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
        SELECT CASE WHEN screen_size IS NOT NULL AND btrim(screen_size) <> '' THEN model_name || ' (' || btrim(screen_size) || ')' ELSE model_name END
        INTO v_from_name FROM public.item_models WHERE id = v_old.item_model_id;
        SELECT CASE WHEN screen_size IS NOT NULL AND btrim(screen_size) <> '' THEN model_name || ' (' || btrim(screen_size) || ')' ELSE model_name END
        INTO v_to_name FROM public.item_models WHERE id = v_model_id;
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
    IF NOT p_is_edit OR v_asset_tag IS DISTINCT FROM v_old.asset_tag THEN
        v_changes := v_changes || jsonb_build_object('asset_tag', jsonb_build_object('from', v_old.asset_tag, 'to', v_asset_tag));
    END IF;
    IF NOT p_is_edit OR v_serial IS DISTINCT FROM v_old.serial_number THEN
        v_changes := v_changes || jsonb_build_object('serial_number', jsonb_build_object('from', v_old.serial_number, 'to', v_serial));
    END IF;
    IF NOT p_is_edit OR v_color IS DISTINCT FROM v_old.color THEN
        v_changes := v_changes || jsonb_build_object('color', jsonb_build_object('from', v_old.color, 'to', v_color));
    END IF;
    IF NOT p_is_edit OR v_processor IS DISTINCT FROM v_old.processor THEN
        v_changes := v_changes || jsonb_build_object('processor', jsonb_build_object('from', v_old.processor, 'to', v_processor));
    END IF;
    IF NOT p_is_edit OR v_ram IS DISTINCT FROM v_old.ram THEN
        v_changes := v_changes || jsonb_build_object('ram', jsonb_build_object('from', v_old.ram, 'to', v_ram));
    END IF;
    IF NOT p_is_edit OR v_storage_capacity IS DISTINCT FROM v_old.storage_capacity THEN
        v_changes := v_changes || jsonb_build_object('storage_capacity', jsonb_build_object('from', v_old.storage_capacity, 'to', v_storage_capacity));
    END IF;
    IF NOT p_is_edit OR v_os_version IS DISTINCT FROM v_old.os_version THEN
        v_changes := v_changes || jsonb_build_object('os_version', jsonb_build_object('from', v_old.os_version, 'to', v_os_version));
    END IF;
    IF NOT p_is_edit OR v_architecture IS DISTINCT FROM v_old.architecture THEN
        v_changes := v_changes || jsonb_build_object('architecture', jsonb_build_object('from', v_old.architecture, 'to', v_architecture));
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
        (CASE WHEN p_is_edit THEN 'Updated screen: ' ELSE 'Added screen: ' END)
            || v_asset_tag
            || COALESCE(' (S/N: ' || v_serial || ')', '')
    );

    RETURN jsonb_build_object('id', v_id, 'asset_tag', v_asset_tag, 'serial_number', v_serial);
END;
$$;

-- 4. Update Movement, Sale, and Repair RPCs to safely use asset_tag when serial_number is NULL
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
    VALUES (
        v_user.id,
        'update',
        'item_units',
        v_unit_id,
        format('Screen %s: %s to %s', COALESCE(v_unit.asset_tag, v_unit.serial_number, '#' || v_unit.id::TEXT), v_type, v_to.name)
    );

    RETURN jsonb_build_object('replayed', false);
END;
$$;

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
        (CASE WHEN p_is_edit THEN 'Updated sale for ' ELSE 'Sold screen ' END)
            || COALESCE(v_unit.asset_tag, v_unit.serial_number, '#' || v_unit.id::TEXT)
    );

    RETURN jsonb_build_object('item_unit_id', v_unit_id);
END;
$$;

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
    v_unit_label TEXT;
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
    v_unit_label := COALESCE(v_unit.asset_tag, v_unit.serial_number, '#' || v_unit.id::TEXT);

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
            format('Screen %s: %s to %s. Repair #%s updated.', v_unit_label, v_unit.status, v_unit_status, v_id)
        );
    END IF;

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (
        v_user.id,
        CASE WHEN p_is_edit THEN 'update' ELSE 'create' END,
        'maintenance_logs',
        v_id,
        format('Repair #%s for %s: %s to %s', v_id, v_unit_label, COALESCE(v_existing.repair_status, 'new'), v_repair_status)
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

    RETURN jsonb_build_object(
        'id', v_id,
        'unit_status', v_unit_status,
        'open_repairs', v_remaining
    );
END;
$$;

-- 5. Scoped Public QR Specifications RPC (Unauthenticated Read-Only Specs + Basic Status)
CREATE OR REPLACE FUNCTION public.get_public_unit_specs(
    p_unit_id BIGINT DEFAULT NULL,
    p_asset_tag TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_tag TEXT;
    v_row RECORD;
    v_features JSONB := '[]'::JSONB;
BEGIN
    v_tag := NULLIF(btrim(COALESCE(p_asset_tag, '')), '');
    IF v_tag IS NULL THEN
        RAISE EXCEPTION 'Asset tag is required.' USING ERRCODE = '22023';
    END IF;

    SELECT
        u.id,
        u.asset_tag,
        u.serial_number,
        u.color,
        u.condition_status,
        u.status,
        u.processor,
        u.ram,
        u.storage_capacity,
        u.os_version,
        u.architecture,
        u.updated_at,
        l.name AS location_name,
        m.model_name,
        m.screen_size,
        m.screen_displays,
        m.touch_capability,
        m.orientation,
        m.indoor_outdoor,
        o.name AS os_name,
        c.name AS category_name
    INTO v_row
    FROM public.item_units u
    JOIN public.item_models m ON m.id = u.item_model_id
    LEFT JOIN public.operating_systems o ON o.id = m.os_id
    LEFT JOIN public.categories c ON c.id = m.category_id
    LEFT JOIN public.locations l ON l.id = u.current_location_id
    WHERE upper(u.asset_tag) = upper(v_tag)
      AND (p_unit_id IS NULL OR u.id = p_unit_id)
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Screen not found.' USING ERRCODE = 'P0002';
    END IF;

    SELECT COALESCE(jsonb_agg(f.name ORDER BY f.name), '[]'::JSONB)
    INTO v_features
    FROM public.item_unit_features uf
    JOIN public.features f ON f.id = uf.feature_id
    WHERE uf.item_unit_id = v_row.id;

    RETURN jsonb_build_object(
        'id', v_row.id,
        'asset_tag', v_row.asset_tag,
        'serial_number', v_row.serial_number,
        'color', v_row.color,
        'condition_status', v_row.condition_status,
        'status', v_row.status,
        'location_name', v_row.location_name,
        'model_name', v_row.model_name,
        'category_name', v_row.category_name,
        'screen_size', v_row.screen_size,
        'screen_displays', v_row.screen_displays,
        'touch_capability', v_row.touch_capability,
        'orientation', v_row.orientation,
        'indoor_outdoor', v_row.indoor_outdoor,
        'os_name', v_row.os_name,
        'os_version', v_row.os_version,
        'processor', v_row.processor,
        'architecture', v_row.architecture,
        'ram', v_row.ram,
        'storage_capacity', v_row.storage_capacity,
        'features', v_features,
        'updated_at', to_char(v_row.updated_at AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS')
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_unit_specs(BIGINT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_unit_specs(BIGINT, TEXT) TO anon, authenticated;
