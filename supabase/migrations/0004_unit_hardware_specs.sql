-- FuTECH Inventory System: Per-Unit Hardware Specifications
-- Adds optional CPU, RAM, Storage Capacity, OS Version, and Architecture fields to item_units

ALTER TABLE public.item_units
    ADD COLUMN IF NOT EXISTS processor TEXT,
    ADD COLUMN IF NOT EXISTS ram TEXT,
    ADD COLUMN IF NOT EXISTS storage_capacity TEXT,
    ADD COLUMN IF NOT EXISTS os_version TEXT,
    ADD COLUMN IF NOT EXISTS architecture TEXT;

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
        (CASE WHEN p_is_edit THEN 'Updated screen: ' ELSE 'Added screen: ' END) || v_serial
    );

    RETURN jsonb_build_object('id', v_id, 'serial_number', v_serial);
END;
$$;
