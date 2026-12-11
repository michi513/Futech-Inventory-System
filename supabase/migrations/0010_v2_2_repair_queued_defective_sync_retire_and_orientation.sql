-- v2.2: Queued for Repair default, Defective <-> Under Repair auto-sync (+ 9 existing units),
-- Convertible ('both') normalization, Retire/Restore screen RPCs, and unit attachment support.

-- 1. Constraints & Defaults
ALTER TABLE public.maintenance_logs
    DROP CONSTRAINT IF EXISTS maintenance_logs_repair_status_check,
    ADD CONSTRAINT maintenance_logs_repair_status_check CHECK (
        repair_status IN ('queued', 'waiting_quotation', 'waiting_parts', 'in_progress', 'resolved')
    );

ALTER TABLE public.maintenance_logs
    ALTER COLUMN repair_status SET DEFAULT 'queued';

ALTER TABLE public.entity_attachments
    DROP CONSTRAINT IF EXISTS entity_attachments_entity_type_check,
    ADD CONSTRAINT entity_attachments_entity_type_check CHECK (
        entity_type IN ('unit', 'repair', 'rental', 'sale', 'movement')
    );

-- 2. Shared Helper: Auto-sync Defective unit into Under Repair + Queued repair ticket
CREATE OR REPLACE FUNCTION private.ensure_defective_repair(
    p_unit_id BIGINT,
    p_user_id UUID,
    p_user_name TEXT,
    p_issue_note TEXT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_unit public.item_units%ROWTYPE;
    v_open_id BIGINT;
    v_loc_id BIGINT;
    v_loc_type TEXT;
    v_loc_name TEXT;
    v_mode TEXT;
    v_issue TEXT;
    v_sale RECORD;
    v_repair_id BIGINT;
BEGIN
    SELECT * INTO v_unit FROM public.item_units WHERE id = p_unit_id FOR UPDATE;
    IF NOT FOUND OR v_unit.condition_status <> 'defective' OR v_unit.status = 'retired' THEN
        RETURN NULL;
    END IF;

    IF v_unit.status NOT IN ('sold', 'on_rental', 'under_repair') THEN
        UPDATE public.item_units
           SET status = 'under_repair',
               updated_at = now()
         WHERE id = p_unit_id;
        v_unit.status := 'under_repair';
    END IF;

    SELECT id INTO v_open_id
    FROM public.maintenance_logs
    WHERE item_unit_id = p_unit_id AND repair_status <> 'resolved'
    ORDER BY id DESC
    LIMIT 1;

    IF v_open_id IS NOT NULL THEN
        RETURN v_open_id;
    END IF;

    v_loc_id := v_unit.current_location_id;
    IF v_loc_id IS NULL THEN
        SELECT id INTO v_loc_id
        FROM public.locations
        ORDER BY CASE WHEN type = 'warehouse' THEN 0 ELSE 1 END, id ASC
        LIMIT 1;
    END IF;

    SELECT type, name INTO v_loc_type, v_loc_name
    FROM public.locations
    WHERE id = v_loc_id;

    v_mode := CASE WHEN COALESCE(v_loc_type, 'warehouse') = 'warehouse' THEN 'warehouse' ELSE 'on_site' END;
    v_issue := COALESCE(NULLIF(btrim(COALESCE(p_issue_note, '')), ''), 'Marked Defective — queued for inspection');

    SELECT customer_name, contact_person, contact_number
    INTO v_sale
    FROM public.screen_sales
    WHERE item_unit_id = p_unit_id
    LIMIT 1;

    INSERT INTO public.maintenance_logs (
        item_unit_id, reported_by, client_name, contact_person, contact_number, color,
        warranty_status, issue_description, repair_status, reported_at,
        repair_mode, repair_location_id
    ) VALUES (
        p_unit_id, p_user_id, v_sale.customer_name, v_sale.contact_person, v_sale.contact_number, v_unit.color,
        'unknown', v_issue, 'queued', now(),
        v_mode, v_loc_id
    )
    RETURNING id INTO v_repair_id;

    INSERT INTO public.screen_events (
        item_unit_id, event_type, summary, details, occurred_at, performed_by, performed_by_name
    ) VALUES (
        p_unit_id,
        'repair_reported',
        'Queued for repair (marked Defective) #' || v_repair_id,
        jsonb_build_object(
            'repair_id', v_repair_id,
            'issue', v_issue,
            'repair_mode', v_mode,
            'repair_location', COALESCE(v_loc_name, 'Not recorded'),
            'condition', 'defective',
            'to_status', v_unit.status
        ),
        now(),
        p_user_id,
        p_user_name
    );

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (
        p_user_id,
        'create',
        'maintenance_logs',
        v_repair_id,
        format('Auto-queued Repair #%s for Defective screen %s', v_repair_id, COALESCE(v_unit.asset_tag, v_unit.serial_number, '#' || p_unit_id))
    );

    RETURN v_repair_id;
END;
$$;

-- 3. Normalize 'convertible' -> 'both' in save_item_model
CREATE OR REPLACE FUNCTION public.save_item_model(
    p_input JSONB,
    p_is_edit BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_id BIGINT;
    v_old public.item_models%ROWTYPE;
    v_name TEXT;
    v_prefix TEXT;
    v_os_id BIGINT;
    v_cat_id BIGINT;
    v_size TEXT;
    v_displays TEXT;
    v_touch TEXT;
    v_orientation TEXT;
    v_io TEXT;
    v_reorder INTEGER;
    v_notes TEXT;
    v_def_proc TEXT;
    v_def_ram TEXT;
    v_def_storage TEXT;
    v_def_os_ver TEXT;
    v_def_arch TEXT;
BEGIN
    v_user := private.require_operator();

    IF p_is_edit THEN
        v_id := NULLIF(btrim(COALESCE(p_input->>'id', '')), '')::BIGINT;
        IF v_id IS NULL OR v_id < 1 THEN
            RAISE EXCEPTION 'Invalid screen type ID.' USING ERRCODE = '22023';
        END IF;
        SELECT * INTO v_old FROM public.item_models WHERE id = v_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Screen type not found.' USING ERRCODE = 'P0002';
        END IF;
    END IF;

    v_name := btrim(COALESCE(p_input->>'model_name', ''));
    IF v_name = '' OR char_length(v_name) > 150 THEN
        RAISE EXCEPTION 'Screen type name is required (maximum 150 characters).' USING ERRCODE = '22023';
    END IF;

    v_prefix := NULLIF(upper(btrim(COALESCE(p_input->>'serial_prefix', ''))), '');
    IF v_prefix IS NOT NULL AND v_prefix !~ '^[A-Z0-9]{1,16}$' THEN
        RAISE EXCEPTION 'Asset tag prefix must contain only letters and numbers (1 to 16 characters).' USING ERRCODE = '22023';
    END IF;

    v_os_id := NULLIF(btrim(COALESCE(p_input->>'os_id', '')), '')::BIGINT;
    IF v_os_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.operating_systems WHERE id = v_os_id) THEN
        RAISE EXCEPTION 'The selected operating system no longer exists.' USING ERRCODE = '22023';
    END IF;

    v_cat_id := NULLIF(btrim(COALESCE(p_input->>'category_id', '')), '')::BIGINT;
    IF v_cat_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.categories WHERE id = v_cat_id) THEN
        RAISE EXCEPTION 'The selected category no longer exists.' USING ERRCODE = '22023';
    END IF;

    v_size := NULLIF(btrim(COALESCE(p_input->>'screen_size', '')), '');
    IF v_size IS NOT NULL AND char_length(v_size) > 50 THEN
        RAISE EXCEPTION 'Screen size must fit within 50 characters.' USING ERRCODE = '22023';
    END IF;

    v_displays := COALESCE(NULLIF(p_input->>'screen_displays', ''), 'single');
    IF v_displays NOT IN ('single', 'dual') THEN
        RAISE EXCEPTION 'Invalid display count.' USING ERRCODE = '22023';
    END IF;

    v_touch := COALESCE(NULLIF(p_input->>'touch_capability', ''), 'non_touch');
    IF v_touch NOT IN ('touch', 'non_touch') THEN
        RAISE EXCEPTION 'Invalid touch capability.' USING ERRCODE = '22023';
    END IF;

    v_orientation := COALESCE(NULLIF(lower(btrim(COALESCE(p_input->>'orientation', ''))), ''), 'landscape');
    IF v_orientation = 'convertible' THEN
        v_orientation := 'both';
    END IF;
    IF v_orientation NOT IN ('landscape', 'portrait', 'both') THEN
        RAISE EXCEPTION 'Invalid orientation.' USING ERRCODE = '22023';
    END IF;

    v_io := COALESCE(NULLIF(lower(btrim(COALESCE(p_input->>'indoor_outdoor', ''))), ''), 'indoor');
    IF v_io NOT IN ('indoor', 'outdoor', 'both') THEN
        RAISE EXCEPTION 'Invalid environment option.' USING ERRCODE = '22023';
    END IF;

    v_reorder := COALESCE(NULLIF(btrim(COALESCE(p_input->>'reorder_level', '')), '')::INTEGER, 0);
    IF v_reorder < 0 THEN
        RAISE EXCEPTION 'Reorder level cannot be negative.' USING ERRCODE = '22023';
    END IF;

    v_notes := NULLIF(btrim(COALESCE(p_input->>'notes', '')), '');
    v_def_proc := NULLIF(btrim(COALESCE(p_input->>'default_processor', '')), '');
    v_def_ram := NULLIF(btrim(COALESCE(p_input->>'default_ram', '')), '');
    v_def_storage := NULLIF(btrim(COALESCE(p_input->>'default_storage_capacity', '')), '');
    v_def_os_ver := NULLIF(btrim(COALESCE(p_input->>'default_os_version', '')), '');
    v_def_arch := NULLIF(btrim(COALESCE(p_input->>'default_architecture', '')), '');

    IF p_is_edit THEN
        UPDATE public.item_models SET
            model_name = v_name,
            serial_prefix = v_prefix,
            os_id = v_os_id,
            category_id = v_cat_id,
            screen_size = v_size,
            screen_displays = v_displays,
            touch_capability = v_touch,
            orientation = v_orientation,
            indoor_outdoor = v_io,
            reorder_level = v_reorder,
            notes = v_notes,
            default_processor = v_def_proc,
            default_ram = v_def_ram,
            default_storage_capacity = v_def_storage,
            default_os_version = v_def_os_ver,
            default_architecture = v_def_arch
        WHERE id = v_id;
    ELSE
        INSERT INTO public.item_models (
            model_name, serial_prefix, os_id, category_id, screen_size,
            screen_displays, touch_capability, orientation, indoor_outdoor,
            reorder_level, notes, default_processor, default_ram,
            default_storage_capacity, default_os_version, default_architecture
        ) VALUES (
            v_name, v_prefix, v_os_id, v_cat_id, v_size,
            v_displays, v_touch, v_orientation, v_io,
            v_reorder, v_notes, v_def_proc, v_def_ram,
            v_def_storage, v_def_os_ver, v_def_arch
        )
        RETURNING id INTO v_id;
    END IF;

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (
        v_user.id,
        CASE WHEN p_is_edit THEN 'update' ELSE 'create' END,
        'item_models',
        v_id,
        (CASE WHEN p_is_edit THEN 'Updated screen type: ' ELSE 'Added screen type: ' END) || v_name
    );

    RETURN jsonb_build_object(
        'id', v_id,
        'resolved_prefix', public.derive_serial_prefix(v_name, v_prefix)
    );
END;
$$;

-- 4. Update save_screen & save_screen_batch for Defective <-> Under Repair & Retired lifecycle protection
CREATE OR REPLACE FUNCTION public.save_screen(
    p_input JSONB,
    p_is_edit BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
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
    v_active_rentals INTEGER := 0;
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
        v_id := NULLIF(btrim(COALESCE(p_input->>'id', '')), '')::BIGINT;
        IF v_id IS NULL OR v_id < 1 THEN
            RAISE EXCEPTION 'Invalid ID.' USING ERRCODE = '22023';
        END IF;

        SELECT * INTO v_old FROM public.item_units WHERE id = v_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Screen not found.' USING ERRCODE = 'P0002';
        END IF;
        IF v_old.status = 'retired' THEN
            RAISE EXCEPTION 'Restore this retired screen before editing its details.' USING ERRCODE = '23505';
        END IF;

        SELECT COUNT(*)::INTEGER INTO v_open_repairs
        FROM public.maintenance_logs
        WHERE item_unit_id = v_id AND repair_status <> 'resolved';

        SELECT COUNT(*)::INTEGER INTO v_active_rentals
        FROM public.screen_rentals
        WHERE item_unit_id = v_id AND rental_status = 'active';
    END IF;

    v_condition := CASE
        WHEN p_input ? 'condition_status' THEN p_input->>'condition_status'
        WHEN p_is_edit THEN v_old.condition_status
        ELSE 'new'
    END;
    IF v_condition NOT IN ('new', 'used', 'defective') THEN
        RAISE EXCEPTION 'Invalid condition.' USING ERRCODE = '22023';
    END IF;

    IF p_is_edit AND v_open_repairs > 0 AND v_condition <> 'defective' THEN
        RAISE EXCEPTION 'Resolve open repairs before changing Condition from Defective.' USING ERRCODE = '23505';
    END IF;

    v_status := CASE
        WHEN p_input ? 'status' THEN p_input->>'status'
        WHEN p_is_edit THEN v_old.status
        ELSE 'in_stock'
    END;
    IF v_status NOT IN ('in_stock', 'on_demo', 'on_rental', 'deployed', 'under_repair', 'retired', 'sold') THEN
        RAISE EXCEPTION 'Invalid screen status.' USING ERRCODE = '22023';
    END IF;

    IF v_status = 'retired' THEN
        RAISE EXCEPTION 'Use Retire Screen to record the retirement reason.' USING ERRCODE = '22023';
    END IF;
    IF v_status = 'sold' AND (NOT p_is_edit OR v_old.status <> 'sold') THEN
        RAISE EXCEPTION 'Use Record Sale to add customer and warranty details.' USING ERRCODE = '22023';
    END IF;
    IF p_is_edit AND v_old.status = 'sold' AND v_status <> 'sold' THEN
        RAISE EXCEPTION 'This screen belongs to a customer and must remain Sold.' USING ERRCODE = '23505';
    END IF;
    IF v_status = 'on_rental' AND (NOT p_is_edit OR v_old.status <> 'on_rental') THEN
        RAISE EXCEPTION 'Use Rentals -> Start Rental to place a screen on rental.' USING ERRCODE = '22023';
    END IF;
    IF p_is_edit AND v_active_rentals > 0 AND v_status NOT IN ('on_rental', 'under_repair', 'sold') THEN
        RAISE EXCEPTION 'Return the active rental before changing this screen status.' USING ERRCODE = '23505';
    END IF;
    IF p_is_edit AND v_open_repairs > 0 AND v_status NOT IN ('under_repair', 'sold') THEN
        RAISE EXCEPTION 'Resolve open repairs before changing this status.' USING ERRCODE = '23505';
    END IF;
    IF NOT p_is_edit AND v_status = 'under_repair' AND v_condition <> 'defective' THEN
        RAISE EXCEPTION 'Add the screen as Defective or add it first and log its repair.' USING ERRCODE = '22023';
    END IF;

    IF v_condition = 'defective' AND v_status NOT IN ('sold', 'on_rental') THEN
        v_status := 'under_repair';
    END IF;
    IF v_status = 'under_repair' THEN
        v_condition := 'defective';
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
    v_processor := CASE
        WHEN p_input ? 'processor' THEN NULLIF(btrim(COALESCE(p_input->>'processor', '')), '')
        WHEN p_is_edit THEN v_old.processor
        ELSE NULL
    END;
    v_ram := CASE
        WHEN p_input ? 'ram' THEN NULLIF(btrim(COALESCE(p_input->>'ram', '')), '')
        WHEN p_is_edit THEN v_old.ram
        ELSE NULL
    END;
    v_storage_capacity := CASE
        WHEN p_input ? 'storage_capacity' THEN NULLIF(btrim(COALESCE(p_input->>'storage_capacity', '')), '')
        WHEN p_is_edit THEN v_old.storage_capacity
        ELSE NULL
    END;
    v_os_version := CASE
        WHEN p_input ? 'os_version' THEN NULLIF(btrim(COALESCE(p_input->>'os_version', '')), '')
        WHEN p_is_edit THEN v_old.os_version
        ELSE NULL
    END;
    v_architecture := CASE
        WHEN p_input ? 'architecture' THEN NULLIF(btrim(COALESCE(p_input->>'architecture', '')), '')
        WHEN p_is_edit THEN v_old.architecture
        ELSE NULL
    END;

    v_purchase_date := NULLIF(btrim(COALESCE(
        CASE WHEN p_input ? 'purchase_date' THEN p_input->>'purchase_date'
             WHEN p_is_edit THEN v_old.purchase_date::TEXT
             ELSE NULL END, '')), '')::DATE;
    v_warranty_expiry := NULLIF(btrim(COALESCE(
        CASE WHEN p_input ? 'warranty_expiry' THEN p_input->>'warranty_expiry'
             WHEN p_is_edit THEN v_old.warranty_expiry::TEXT
             ELSE NULL END, '')), '')::DATE;

    IF v_purchase_date IS NOT NULL AND v_warranty_expiry IS NOT NULL THEN
        IF v_warranty_expiry < v_purchase_date THEN
            RAISE EXCEPTION 'Warranty expiry cannot be earlier than the purchase date.' USING ERRCODE = '22023';
        END IF;
        IF (NOT p_is_edit OR v_purchase_date IS DISTINCT FROM v_old.purchase_date OR v_warranty_expiry IS DISTINCT FROM v_old.warranty_expiry)
           AND v_warranty_expiry = v_purchase_date THEN
            RAISE EXCEPTION 'Supplier warranty expiry must be after the received/purchase date (leave blank if no warranty).' USING ERRCODE = '22023';
        END IF;
    END IF;

    IF p_is_edit THEN
        SELECT COALESCE(string_agg(f.name, ', ' ORDER BY f.name), 'None')
        INTO v_old_features
        FROM public.item_unit_features uf
        JOIN public.features f ON f.id = uf.feature_id
        WHERE uf.item_unit_id = v_id AND uf.is_enabled = TRUE;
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
        ) VALUES (
            v_model_id, v_serial, v_asset_tag, v_color,
            v_processor, v_ram, v_storage_capacity, v_os_version, v_architecture,
            v_condition, v_status, v_location_id, v_purchase_date, v_warranty_expiry
        )
        RETURNING id INTO v_id;
    END IF;

    IF v_has_features OR NOT p_is_edit THEN
        UPDATE public.item_unit_features SET is_enabled = FALSE WHERE item_unit_id = v_id;
        IF array_length(v_feature_ids, 1) IS NOT NULL THEN
            INSERT INTO public.item_unit_features (item_unit_id, feature_id, is_enabled)
            SELECT v_id, unnest(v_feature_ids), TRUE
            ON CONFLICT (item_unit_id, feature_id) DO UPDATE SET is_enabled = TRUE;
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

    IF NOT p_is_edit AND v_location_id IS NOT NULL THEN
        INSERT INTO public.deployment_logs (
            item_unit_id, from_location_id, to_location_id, moved_by, notes,
            movement_type, moved_at, handled_by, condition_on_move,
            from_status, to_status, from_location_name, to_location_name, request_key
        ) VALUES (
            v_id, NULL, v_location_id, v_user.id, 'Initial unit intake',
            'intake', now(), v_user.name, v_condition,
            NULL, v_status, 'New Intake', COALESCE(v_to_name, 'Not recorded'),
            'intake-' || v_id::TEXT || '-' || replace(gen_random_uuid()::TEXT, '-', '')
        );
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

    IF v_condition = 'defective' THEN
        PERFORM private.ensure_defective_repair(v_id, v_user.id, v_user.name, p_input->>'defect_notes');
    END IF;

    RETURN jsonb_build_object('id', v_id, 'asset_tag', v_asset_tag, 'serial_number', v_serial);
END;
$$;

CREATE OR REPLACE FUNCTION public.save_screen_batch(p_input JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_qty INTEGER;
    v_model_id BIGINT;
    v_location_id BIGINT;
    v_loc_name TEXT;
    v_model_name TEXT;
    v_status TEXT;
    v_condition TEXT;
    v_color TEXT;
    v_processor TEXT;
    v_ram TEXT;
    v_storage_capacity TEXT;
    v_os_version TEXT;
    v_architecture TEXT;
    v_purchase_date DATE;
    v_warranty_expiry DATE;
    v_feature_ids BIGINT[] := ARRAY[]::BIGINT[];
    v_serials TEXT[] := ARRAY[]::TEXT[];
    v_idx INTEGER;
    v_serial TEXT;
    v_tag TEXT;
    v_uid BIGINT;
    v_ids BIGINT[] := ARRAY[]::BIGINT[];
    v_tags TEXT[] := ARRAY[]::TEXT[];
BEGIN
    v_user := private.require_operator();

    v_qty := COALESCE(NULLIF(btrim(COALESCE(p_input->>'quantity', '')), '')::INTEGER, 1);
    IF v_qty < 1 OR v_qty > 50 THEN
        RAISE EXCEPTION 'Batch quantity must be between 1 and 50.' USING ERRCODE = '22023';
    END IF;

    v_model_id := NULLIF(btrim(COALESCE(p_input->>'item_model_id', '')), '')::BIGINT;
    SELECT model_name INTO v_model_name FROM public.item_models WHERE id = v_model_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The selected screen type no longer exists.' USING ERRCODE = '22023';
    END IF;

    v_location_id := NULLIF(btrim(COALESCE(p_input->>'current_location_id', '')), '')::BIGINT;
    IF v_location_id IS NULL THEN
        RAISE EXCEPTION 'Current location is required.' USING ERRCODE = '22023';
    END IF;
    SELECT name INTO v_loc_name FROM public.locations WHERE id = v_location_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The selected location no longer exists.' USING ERRCODE = '22023';
    END IF;

    v_condition := COALESCE(NULLIF(p_input->>'condition_status', ''), 'new');
    IF v_condition NOT IN ('new', 'used', 'defective') THEN
        RAISE EXCEPTION 'Invalid condition.' USING ERRCODE = '22023';
    END IF;

    v_status := COALESCE(NULLIF(p_input->>'status', ''), 'in_stock');
    IF v_status NOT IN ('in_stock', 'on_demo', 'deployed', 'under_repair') THEN
        RAISE EXCEPTION 'Batch intake only supports In Stock, On Demo, Deployed, or Under Repair (Defective).' USING ERRCODE = '22023';
    END IF;
    IF v_condition = 'defective' THEN
        v_status := 'under_repair';
    ELSIF v_status = 'under_repair' THEN
        v_condition := 'defective';
    END IF;

    v_color := NULLIF(btrim(COALESCE(p_input->>'color', '')), '');
    v_processor := NULLIF(btrim(COALESCE(p_input->>'processor', '')), '');
    v_ram := NULLIF(btrim(COALESCE(p_input->>'ram', '')), '');
    v_storage_capacity := NULLIF(btrim(COALESCE(p_input->>'storage_capacity', '')), '');
    v_os_version := NULLIF(btrim(COALESCE(p_input->>'os_version', '')), '');
    v_architecture := NULLIF(btrim(COALESCE(p_input->>'architecture', '')), '');

    v_purchase_date := NULLIF(btrim(COALESCE(p_input->>'purchase_date', '')), '')::DATE;
    v_warranty_expiry := NULLIF(btrim(COALESCE(p_input->>'warranty_expiry', '')), '')::DATE;
    IF v_purchase_date IS NOT NULL AND v_warranty_expiry IS NOT NULL AND v_warranty_expiry <= v_purchase_date THEN
        RAISE EXCEPTION 'Supplier warranty expiry must be after the purchase date.' USING ERRCODE = '22023';
    END IF;

    IF p_input ? 'feature_ids' AND jsonb_typeof(p_input->'feature_ids') = 'array' THEN
        SELECT COALESCE(array_agg(DISTINCT val::BIGINT), ARRAY[]::BIGINT[])
        INTO v_feature_ids
        FROM jsonb_array_elements_text(p_input->'feature_ids') AS val
        WHERE btrim(val) <> '';
    END IF;

    IF p_input ? 'serial_numbers' AND jsonb_typeof(p_input->'serial_numbers') = 'array' THEN
        SELECT COALESCE(array_agg(NULLIF(btrim(val), '')), ARRAY[]::TEXT[])
        INTO v_serials
        FROM jsonb_array_elements_text(p_input->'serial_numbers') AS val;
        IF array_length(v_serials, 1) > v_qty THEN
            RAISE EXCEPTION 'You entered more serial numbers than the batch quantity (%).', v_qty USING ERRCODE = '22023';
        END IF;
    END IF;

    FOR v_idx IN 1..v_qty LOOP
        v_tag := (public.next_unit_asset_tag(v_model_id, TRUE))->>'asset_tag';
        v_serial := CASE WHEN v_idx <= COALESCE(array_length(v_serials, 1), 0) THEN v_serials[v_idx] ELSE NULL END;

        INSERT INTO public.item_units (
            item_model_id, serial_number, asset_tag, color,
            processor, ram, storage_capacity, os_version, architecture,
            condition_status, status, current_location_id, purchase_date, warranty_expiry
        ) VALUES (
            v_model_id, v_serial, v_tag, v_color,
            v_processor, v_ram, v_storage_capacity, v_os_version, v_architecture,
            v_condition, v_status, v_location_id, v_purchase_date, v_warranty_expiry
        )
        RETURNING id INTO v_uid;

        IF array_length(v_feature_ids, 1) IS NOT NULL THEN
            INSERT INTO public.item_unit_features (item_unit_id, feature_id, is_enabled)
            SELECT v_uid, unnest(v_feature_ids), TRUE
            ON CONFLICT (item_unit_id, feature_id) DO UPDATE SET is_enabled = TRUE;
        END IF;

        INSERT INTO public.deployment_logs (
            item_unit_id, from_location_id, to_location_id, moved_by, notes,
            movement_type, moved_at, handled_by, condition_on_move,
            from_status, to_status, from_location_name, to_location_name, request_key
        ) VALUES (
            v_uid, NULL, v_location_id, v_user.id, 'Batch intake',
            'intake', now(), v_user.name, v_condition,
            NULL, v_status, 'New Intake', v_loc_name,
            'batch-intake-' || v_uid::TEXT || '-' || replace(gen_random_uuid()::TEXT, '-', '')
        );

        INSERT INTO public.screen_events (
            item_unit_id, event_type, summary, details, occurred_at, performed_by, performed_by_name
        ) VALUES (
            v_uid, 'screen_added', 'Screen added (Batch intake)',
            jsonb_build_object('asset_tag', v_tag, 'serial_number', v_serial, 'screen_type', v_model_name, 'current_location', v_loc_name),
            now(), v_user.id, v_user.name
        );

        IF v_condition = 'defective' THEN
            PERFORM private.ensure_defective_repair(v_uid, v_user.id, v_user.name, p_input->>'defect_notes');
        END IF;

        v_ids := array_append(v_ids, v_uid);
        v_tags := array_append(v_tags, v_tag);
    END LOOP;

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (
        v_user.id, 'create', 'item_units', v_ids[1],
        format('Batch added %s screens (%s): %s to %s', v_qty, v_model_name, v_tags[1], v_tags[v_qty])
    );

    RETURN jsonb_build_object(
        'count', v_qty,
        'unit_ids', to_jsonb(v_ids),
        'asset_tags', to_jsonb(v_tags)
    );
END;
$$;

-- 5. Movements & Rental Returns: keep open repair / defective sync consistent
CREATE OR REPLACE FUNCTION public.record_screen_movement(p_input JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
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
    v_model_name TEXT;
    v_last TIMESTAMPTZ;
    v_sold BOOLEAN;
    v_active_rental BOOLEAN;
    v_install_loc BIGINT;
    v_status TEXT;
    v_open_repairs INTEGER;
    v_expected_loc BIGINT;
    v_mov_id BIGINT;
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
        RETURN jsonb_build_object('replayed', true, 'movement_id', v_prev.id);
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
        RAISE EXCEPTION 'Restore this screen from Retired before recording another movement.' USING ERRCODE = '23505';
    END IF;

    SELECT EXISTS (SELECT 1 FROM public.screen_rentals WHERE item_unit_id = v_unit_id AND rental_status = 'active')
    INTO v_active_rental;

    IF v_active_rental AND v_type IN ('demo_out', 'deploy', 'pullout') THEN
        RAISE EXCEPTION 'This screen has an active rental. Use Rentals -> Return Screen to bring it back, or Transfer to move it on-site.'
            USING ERRCODE = '23505';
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

    SELECT COUNT(*)::INTEGER INTO v_open_repairs
    FROM public.maintenance_logs WHERE item_unit_id = v_unit_id AND repair_status <> 'resolved';

    IF v_open_repairs > 0 THEN
        v_condition := 'defective';
    END IF;

    IF v_sold THEN
        v_status := 'sold';
    ELSIF v_open_repairs > 0 OR v_condition = 'defective' THEN
        v_status := CASE WHEN v_active_rental THEN 'on_rental' ELSE 'under_repair' END;
    ELSIF v_active_rental THEN
        v_status := 'on_rental';
    ELSE
        v_status := COALESCE(p_input->>'status_after', '');
        IF v_type = 'demo_out' THEN
            v_status := 'on_demo';
        ELSIF v_type = 'deploy' THEN
            v_status := 'deployed';
        END IF;
        IF v_status NOT IN ('in_stock', 'on_demo', 'on_rental', 'deployed', 'under_repair') THEN
            RAISE EXCEPTION 'Invalid status after movement.' USING ERRCODE = '22023';
        END IF;
        IF v_status = 'under_repair' THEN
            v_condition := 'defective';
        END IF;
    END IF;

    IF v_unit.current_location_id IS NOT NULL THEN
        SELECT name INTO v_from_name FROM public.locations WHERE id = v_unit.current_location_id;
    END IF;
    SELECT COALESCE(model_name || COALESCE(' ' || NULLIF(screen_size, ''), ''), 'Screen') INTO v_model_name
    FROM public.item_models WHERE id = v_unit.item_model_id;

    INSERT INTO public.deployment_logs (
        item_unit_id, from_location_id, to_location_id, moved_by, notes,
        movement_type, moved_at, handled_by, condition_on_move,
        from_status, to_status, from_location_name, to_location_name, request_key
    ) VALUES (
        v_unit_id, v_unit.current_location_id, v_to.id, v_user.id, v_notes,
        v_type, v_when, v_handler, v_condition,
        v_unit.status, v_status, v_from_name, v_to.name, v_key
    )
    RETURNING id INTO v_mov_id;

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
        v_user.id, 'update', 'item_units', v_unit_id,
        format('Screen %s: %s to %s', COALESCE(v_unit.asset_tag, v_unit.serial_number, '#' || v_unit.id), v_type, v_to.name)
    );

    IF v_condition = 'defective' THEN
        PERFORM private.ensure_defective_repair(
            v_unit_id,
            v_user.id,
            v_user.name,
            COALESCE(NULLIF(btrim(COALESCE(p_input->>'defect_notes', '')), ''), v_notes)
        );
    END IF;

    RETURN jsonb_build_object(
        'replayed', false,
        'movement_id', v_mov_id,
        'receipt', jsonb_build_object(
            'movement_id', v_mov_id,
            'movement_type', v_type,
            'moved_at', to_char(v_when AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH24:MI'),
            'from_location_name', COALESCE(v_from_name, 'Not recorded'),
            'to_location_name', v_to.name,
            'to_address', v_to.address,
            'handled_by', v_handler,
            'notes', v_notes,
            'recorded_by', v_user.name,
            'units', jsonb_build_array(jsonb_build_object(
                'id', v_unit.id,
                'asset_tag', v_unit.asset_tag,
                'serial_number', v_unit.serial_number,
                'model_name', v_model_name,
                'condition_status', v_condition,
                'status', v_status
            ))
        )
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.bulk_move_screens(p_input JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_unit_ids BIGINT[];
    v_type TEXT;
    v_when_raw TEXT;
    v_when TIMESTAMPTZ;
    v_handler TEXT;
    v_notes TEXT;
    v_req_condition TEXT;
    v_condition TEXT;
    v_to public.locations%ROWTYPE;
    v_req_key TEXT;
    v_status_req TEXT;
    v_uid BIGINT;
    v_unit public.item_units%ROWTYPE;
    v_from_name TEXT;
    v_model_name TEXT;
    v_status TEXT;
    v_open_repairs INTEGER;
    v_active_rental BOOLEAN;
    v_last TIMESTAMPTZ;
    v_mov_id BIGINT;
    v_receipt_units JSONB := '[]'::JSONB;
    v_moved_count INTEGER := 0;
BEGIN
    v_user := private.require_operator();

    IF jsonb_typeof(p_input->'unit_ids') <> 'array' THEN
        RAISE EXCEPTION 'Select at least one screen.' USING ERRCODE = '22023';
    END IF;

    SELECT COALESCE(array_agg(DISTINCT val::BIGINT ORDER BY val::BIGINT), ARRAY[]::BIGINT[])
    INTO v_unit_ids
    FROM jsonb_array_elements_text(p_input->'unit_ids') AS val
    WHERE btrim(val) <> '';

    IF array_length(v_unit_ids, 1) IS NULL OR array_length(v_unit_ids, 1) > 50 THEN
        RAISE EXCEPTION 'Select between 1 and 50 screens for bulk movement.' USING ERRCODE = '22023';
    END IF;

    v_type := COALESCE(p_input->>'movement_type', '');
    IF v_type NOT IN ('demo_out', 'deploy', 'transfer', 'pullout') THEN
        RAISE EXCEPTION 'Bulk move supports Send for Demo, Deploy, Transfer, or Pull Out.' USING ERRCODE = '22023';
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
        RAISE EXCEPTION 'Check person handling the screens (maximum 150 characters).' USING ERRCODE = '22023';
    END IF;

    v_notes := NULLIF(btrim(COALESCE(p_input->>'notes', '')), '');
    v_req_condition := NULLIF(btrim(COALESCE(p_input->>'condition_status', '')), '');
    IF v_req_condition IS NOT NULL AND v_req_condition NOT IN ('new', 'used', 'defective') THEN
        RAISE EXCEPTION 'Invalid condition.' USING ERRCODE = '22023';
    END IF;

    v_req_key := btrim(COALESCE(p_input->>'request_key', ''));
    IF v_req_key !~ '^[A-Za-z0-9_-]{16,48}$' THEN
        RAISE EXCEPTION 'Invalid bulk movement request key.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_to
    FROM public.locations
    WHERE id = NULLIF(btrim(COALESCE(p_input->>'to_location_id', '')), '')::BIGINT;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The selected destination location no longer exists.' USING ERRCODE = '22023';
    END IF;

    v_status_req := COALESCE(p_input->>'status_after', 'in_stock');

    FOREACH v_uid IN ARRAY v_unit_ids LOOP
        SELECT * INTO v_unit FROM public.item_units WHERE id = v_uid FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'One of the selected screens no longer exists.' USING ERRCODE = 'P0002';
        END IF;

        IF v_unit.current_location_id IS NOT DISTINCT FROM v_to.id THEN
            RAISE EXCEPTION 'Screen % is already at %.', COALESCE(v_unit.asset_tag, '#' || v_uid), v_to.name USING ERRCODE = '22023';
        END IF;
        IF v_unit.status = 'retired' THEN
            RAISE EXCEPTION 'Screen % is Retired and cannot be bulk-moved.', COALESCE(v_unit.asset_tag, '#' || v_uid) USING ERRCODE = '23505';
        END IF;
        IF v_unit.status = 'sold' AND v_type IN ('demo_out', 'deploy') THEN
            RAISE EXCEPTION 'Sold screen % cannot use Demo Out or Deploy.', COALESCE(v_unit.asset_tag, '#' || v_uid) USING ERRCODE = '23505';
        END IF;

        SELECT EXISTS (SELECT 1 FROM public.screen_rentals WHERE item_unit_id = v_uid AND rental_status = 'active')
        INTO v_active_rental;
        IF v_active_rental AND v_type IN ('demo_out', 'deploy', 'pullout') THEN
            RAISE EXCEPTION 'Screen % has an active rental; return it via Rentals instead.', COALESCE(v_unit.asset_tag, '#' || v_uid) USING ERRCODE = '23505';
        END IF;

        SELECT MAX(moved_at) INTO v_last FROM public.deployment_logs WHERE item_unit_id = v_uid;
        IF v_last IS NOT NULL AND v_when < v_last THEN
            RAISE EXCEPTION 'Movement time is earlier than existing history for %.', COALESCE(v_unit.asset_tag, '#' || v_uid) USING ERRCODE = '23505';
        END IF;

        SELECT COUNT(*)::INTEGER INTO v_open_repairs
        FROM public.maintenance_logs WHERE item_unit_id = v_uid AND repair_status <> 'resolved';

        v_condition := COALESCE(v_req_condition, v_unit.condition_status, 'used');
        IF v_open_repairs > 0 THEN
            v_condition := 'defective';
        END IF;

        IF v_unit.status = 'sold' THEN
            v_status := 'sold';
        ELSIF v_open_repairs > 0 OR v_condition = 'defective' THEN
            v_status := CASE WHEN v_active_rental THEN 'on_rental' ELSE 'under_repair' END;
        ELSIF v_active_rental THEN
            v_status := 'on_rental';
        ELSIF v_type = 'demo_out' THEN
            v_status := 'on_demo';
        ELSIF v_type = 'deploy' THEN
            v_status := 'deployed';
        ELSE
            v_status := v_status_req;
            IF v_status NOT IN ('in_stock', 'on_demo', 'deployed', 'under_repair') THEN
                RAISE EXCEPTION 'Invalid status after movement.' USING ERRCODE = '22023';
            END IF;
            IF v_status = 'under_repair' THEN
                v_condition := 'defective';
            END IF;
        END IF;

        v_from_name := NULL;
        IF v_unit.current_location_id IS NOT NULL THEN
            SELECT name INTO v_from_name FROM public.locations WHERE id = v_unit.current_location_id;
        END IF;
        SELECT COALESCE(model_name || COALESCE(' ' || NULLIF(screen_size, ''), ''), 'Screen') INTO v_model_name
        FROM public.item_models WHERE id = v_unit.item_model_id;

        INSERT INTO public.deployment_logs (
            item_unit_id, from_location_id, to_location_id, moved_by, notes,
            movement_type, moved_at, handled_by, condition_on_move,
            from_status, to_status, from_location_name, to_location_name, request_key
        ) VALUES (
            v_uid, v_unit.current_location_id, v_to.id, v_user.id, v_notes,
            v_type, v_when, v_handler, v_condition,
            v_unit.status, v_status, v_from_name, v_to.name,
            left(v_req_key || '-' || v_uid::TEXT, 64)
        )
        RETURNING id INTO v_mov_id;

        UPDATE public.item_units
        SET current_location_id = v_to.id, status = v_status, condition_status = v_condition
        WHERE id = v_uid;

        INSERT INTO public.screen_events (
            item_unit_id, event_type, summary, details, occurred_at, performed_by, performed_by_name
        ) VALUES (
            v_uid, v_type, initcap(replace(v_type, '_', ' ')) || ' (Bulk)',
            jsonb_build_object(
                'from', COALESCE(v_from_name, 'Not recorded'),
                'to', v_to.name,
                'handled_by', v_handler,
                'condition', v_condition,
                'notes', v_notes,
                'from_status', v_unit.status,
                'to_status', v_status
            ),
            v_when, v_user.id, v_user.name
        );

        IF v_condition = 'defective' THEN
            PERFORM private.ensure_defective_repair(
                v_uid,
                v_user.id,
                v_user.name,
                COALESCE(NULLIF(btrim(COALESCE(p_input->>'defect_notes', '')), ''), v_notes)
            );
        END IF;

        v_moved_count := v_moved_count + 1;
        v_receipt_units := v_receipt_units || jsonb_build_array(jsonb_build_object(
            'id', v_unit.id,
            'asset_tag', v_unit.asset_tag,
            'serial_number', v_unit.serial_number,
            'model_name', v_model_name,
            'from_location_name', COALESCE(v_from_name, 'Not recorded'),
            'condition_status', v_condition,
            'status', v_status
        ));
    END LOOP;

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (
        v_user.id, 'update', 'item_units', v_unit_ids[1],
        format('Bulk moved %s screens (%s) to %s', v_moved_count, v_type, v_to.name)
    );

    RETURN jsonb_build_object(
        'count', v_moved_count,
        'receipt', jsonb_build_object(
            'movement_id', v_mov_id,
            'movement_type', v_type,
            'moved_at', to_char(v_when AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH24:MI'),
            'from_location_name', 'Multiple / Listed per item',
            'to_location_name', v_to.name,
            'to_address', v_to.address,
            'handled_by', v_handler,
            'notes', v_notes,
            'recorded_by', v_user.name,
            'units', v_receipt_units
        )
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.return_screen_rental(p_input JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_id BIGINT;
    v_rental public.screen_rentals%ROWTYPE;
    v_unit public.item_units%ROWTYPE;
    v_loc public.locations%ROWTYPE;
    v_from_name TEXT;
    v_model_name TEXT;
    v_handler TEXT;
    v_condition TEXT;
    v_notes TEXT;
    v_open_repairs INTEGER;
    v_next_status TEXT;
    v_mov_id BIGINT;
BEGIN
    v_user := private.require_operator();
    v_id := NULLIF(btrim(COALESCE(p_input->>'id', '')), '')::BIGINT;
    SELECT * INTO v_rental FROM public.screen_rentals WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Rental record not found.' USING ERRCODE = 'P0002';
    END IF;
    IF v_rental.rental_status <> 'active' THEN
        RAISE EXCEPTION 'This rental has already been returned.' USING ERRCODE = '23505';
    END IF;

    SELECT * INTO v_unit FROM public.item_units WHERE id = v_rental.item_unit_id FOR UPDATE;
    SELECT * INTO v_loc FROM public.locations WHERE id = NULLIF(btrim(COALESCE(p_input->>'return_location_id', '')), '')::BIGINT;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Select a valid return warehouse or location.' USING ERRCODE = '22023';
    END IF;

    v_handler := btrim(COALESCE(NULLIF(p_input->>'handled_by', ''), v_user.name));
    v_condition := COALESCE(NULLIF(p_input->>'condition_status', ''), v_unit.condition_status, 'used');
    IF v_condition NOT IN ('new', 'used', 'defective') THEN
        RAISE EXCEPTION 'Invalid condition.' USING ERRCODE = '22023';
    END IF;
    v_notes := NULLIF(btrim(COALESCE(p_input->>'notes', '')), '');

    SELECT COUNT(*)::INTEGER INTO v_open_repairs
    FROM public.maintenance_logs WHERE item_unit_id = v_unit.id AND repair_status <> 'resolved';

    IF v_open_repairs > 0 THEN
        v_condition := 'defective';
    END IF;

    v_next_status := CASE
        WHEN v_unit.status = 'sold' THEN 'sold'
        WHEN v_open_repairs > 0 OR v_condition = 'defective' THEN 'under_repair'
        ELSE 'in_stock'
    END;

    IF v_unit.current_location_id IS NOT NULL THEN
        SELECT name INTO v_from_name FROM public.locations WHERE id = v_unit.current_location_id;
    END IF;
    SELECT COALESCE(model_name || COALESCE(' ' || NULLIF(screen_size, ''), ''), 'Screen') INTO v_model_name
    FROM public.item_models WHERE id = v_unit.item_model_id;

    UPDATE public.screen_rentals
    SET rental_status = 'returned',
        returned_at = now(),
        notes = COALESCE(v_notes, notes)
    WHERE id = v_id;

    IF v_unit.current_location_id IS DISTINCT FROM v_loc.id THEN
        INSERT INTO public.deployment_logs (
            item_unit_id, from_location_id, to_location_id, moved_by, notes,
            movement_type, moved_at, handled_by, condition_on_move,
            from_status, to_status, from_location_name, to_location_name, request_key
        ) VALUES (
            v_unit.id, v_unit.current_location_id, v_loc.id, v_user.id,
            COALESCE('Rental return from ' || v_rental.client_name || COALESCE(' · ' || v_notes, ''), 'Rental return'),
            'rental_return', now(), v_handler, v_condition,
            v_unit.status, v_next_status, COALESCE(v_from_name, 'Not recorded'), v_loc.name,
            'rental-ret-' || v_id::TEXT || '-' || replace(gen_random_uuid()::TEXT, '-', '')
        )
        RETURNING id INTO v_mov_id;
    END IF;

    UPDATE public.item_units
    SET status = v_next_status, current_location_id = v_loc.id, condition_status = v_condition
    WHERE id = v_unit.id;

    INSERT INTO public.screen_events (
        item_unit_id, event_type, summary, details, occurred_at, performed_by, performed_by_name
    ) VALUES (
        v_unit.id, 'rental_returned', 'Returned from rental (' || v_rental.client_name || ')',
        jsonb_build_object(
            'from', COALESCE(v_from_name, 'Not recorded'),
            'to', v_loc.name,
            'handled_by', v_handler,
            'condition', v_condition,
            'to_status', v_next_status,
            'notes', v_notes
        ),
        now(), v_user.id, v_user.name
    );

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (
        v_user.id, 'update', 'screen_rentals', v_id,
        format('Returned rental #%s (%s) from %s to %s', v_id, COALESCE(v_unit.asset_tag, '#' || v_unit.id), v_rental.client_name, v_loc.name)
    );

    IF v_condition = 'defective' THEN
        PERFORM private.ensure_defective_repair(
            v_unit.id,
            v_user.id,
            v_user.name,
            COALESCE(NULLIF(btrim(COALESCE(p_input->>'defect_notes', '')), ''), v_notes)
        );
    END IF;

    RETURN jsonb_build_object(
        'id', v_id,
        'receipt', jsonb_build_object(
            'movement_id', COALESCE(v_mov_id, v_id),
            'movement_type', 'rental_return',
            'moved_at', to_char(now() AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH24:MI'),
            'from_location_name', COALESCE(v_from_name, 'Client Site'),
            'to_location_name', v_loc.name,
            'to_address', v_loc.address,
            'handled_by', v_handler,
            'notes', v_notes,
            'recorded_by', v_user.name,
            'units', jsonb_build_array(jsonb_build_object(
                'id', v_unit.id,
                'asset_tag', v_unit.asset_tag,
                'serial_number', v_unit.serial_number,
                'model_name', v_model_name,
                'condition_status', v_condition,
                'status', v_next_status
            ))
        )
    );
END;
$$;

-- 6. Repair Workflow RPC: default 'queued' + auto-sync Condition = Defective / Used
CREATE OR REPLACE FUNCTION public.save_repair_record(
    p_input JSONB,
    p_is_edit BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_id BIGINT;
    v_unit_id BIGINT;
    v_unit public.item_units%ROWTYPE;
    v_existing public.maintenance_logs%ROWTYPE;
    v_prev_status TEXT;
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
    v_next_condition TEXT;
    v_event_type TEXT;
    v_details JSONB;
    v_part_delta RECORD;
    v_part public.parts%ROWTYPE;
    v_before INTEGER;
    v_after INTEGER;
    v_part_summary TEXT;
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
        v_prev_status := v_existing.repair_status;
        IF p_input ? 'item_unit_id' AND NULLIF(btrim(COALESCE(p_input->>'item_unit_id', '')), '')::BIGINT <> v_unit_id THEN
            RAISE EXCEPTION 'An existing repair stays linked to its original screen.' USING ERRCODE = '22023';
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

    v_repair_status := COALESCE(NULLIF(CASE WHEN p_input ? 'repair_status' THEN p_input->>'repair_status' ELSE v_existing.repair_status END, ''), 'queued');
    IF v_repair_status NOT IN ('queued', 'waiting_quotation', 'waiting_parts', 'in_progress', 'resolved') THEN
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
        v_return_status := COALESCE(NULLIF(p_input->>'return_status', ''), 'in_stock');
        IF v_return_status NOT IN ('in_stock', 'on_demo', 'on_rental', 'deployed', 'sold') THEN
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

    IF v_repair_mode = 'warehouse' AND v_loc.type NOT IN ('warehouse', 'branch') THEN
        RAISE EXCEPTION 'Choose a Warehouse or Branch location for warehouse repairs.' USING ERRCODE = '22023';
    END IF;
    IF v_repair_mode = 'on_site' AND v_loc.type = 'warehouse' THEN
        RAISE EXCEPTION 'Choose the customer/site location for on-site repairs.' USING ERRCODE = '22023';
    END IF;

    IF v_repair_status IN ('in_progress', 'resolved') AND v_unit.current_location_id IS DISTINCT FROM v_loc.id THEN
        RAISE EXCEPTION 'Move the screen to the repair location before marking this repair In Progress or Resolved.'
            USING ERRCODE = '23505';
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

    IF p_input ? 'parts_used' AND jsonb_typeof(p_input->'parts_used') = 'array' THEN
        FOR v_part_delta IN
            WITH desired AS (
                SELECT (x->>'part_id')::BIGINT AS part_id, SUM((x->>'quantity')::INTEGER)::INTEGER AS qty
                FROM jsonb_array_elements(p_input->'parts_used') AS x
                WHERE NULLIF(btrim(COALESCE(x->>'part_id', '')), '') IS NOT NULL
                  AND COALESCE(NULLIF(btrim(COALESCE(x->>'quantity', '')), '')::INTEGER, 0) > 0
                GROUP BY (x->>'part_id')::BIGINT
            ),
            current_rows AS (
                SELECT part_id, quantity AS qty FROM public.repair_parts WHERE repair_id = v_id AND quantity > 0
            ),
            merged AS (
                SELECT
                    COALESCE(d.part_id, c.part_id) AS part_id,
                    COALESCE(c.qty, 0) AS old_qty,
                    COALESCE(d.qty, 0) AS new_qty
                FROM desired d
                FULL OUTER JOIN current_rows c ON c.part_id = d.part_id
            )
            SELECT part_id, old_qty, new_qty, (new_qty - old_qty) AS delta
            FROM merged
            WHERE new_qty <> old_qty
            ORDER BY part_id
        LOOP
            SELECT * INTO v_part FROM public.parts WHERE id = v_part_delta.part_id FOR UPDATE;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'One of the selected spare parts no longer exists.' USING ERRCODE = '22023';
            END IF;

            v_before := v_part.quantity;
            IF v_part_delta.delta > 0 THEN
                IF v_before < v_part_delta.delta THEN
                    RAISE EXCEPTION 'Not enough % in stock (% available, % needed).',
                        v_part.part_name, v_before, v_part_delta.delta USING ERRCODE = '23505';
                END IF;
                v_after := v_before - v_part_delta.delta;
                UPDATE public.parts SET quantity = v_after WHERE id = v_part.id;
                INSERT INTO public.part_stock_movements (
                    part_id, movement_type, quantity, balance_before, balance_after,
                    reason, performed_by, performed_by_name, request_key, repair_id
                ) VALUES (
                    v_part.id, 'out', v_part_delta.delta, v_before, v_after,
                    format('Assigned to Repair #%s (%s)', v_id, COALESCE(v_unit.asset_tag, '#' || v_unit.id)),
                    v_user.id, v_user.name,
                    'repair-out-' || v_id::TEXT || '-' || v_part.id::TEXT || '-' || replace(gen_random_uuid()::TEXT, '-', ''),
                    v_id
                );
            ELSE
                v_after := v_before + abs(v_part_delta.delta);
                UPDATE public.parts SET quantity = v_after WHERE id = v_part.id;
                INSERT INTO public.part_stock_movements (
                    part_id, movement_type, quantity, balance_before, balance_after,
                    reason, performed_by, performed_by_name, request_key, repair_id
                ) VALUES (
                    v_part.id, 'in', abs(v_part_delta.delta), v_before, v_after,
                    format('Returned from Repair #%s (%s)', v_id, COALESCE(v_unit.asset_tag, '#' || v_unit.id)),
                    v_user.id, v_user.name,
                    'repair-in-' || v_id::TEXT || '-' || v_part.id::TEXT || '-' || replace(gen_random_uuid()::TEXT, '-', ''),
                    v_id
                );
            END IF;
        END LOOP;

        UPDATE public.repair_parts SET quantity = 0 WHERE repair_id = v_id;
        INSERT INTO public.repair_parts (repair_id, part_id, quantity, created_by)
        SELECT
            v_id,
            (x->>'part_id')::BIGINT,
            SUM((x->>'quantity')::INTEGER)::INTEGER,
            v_user.id
        FROM jsonb_array_elements(p_input->'parts_used') AS x
        WHERE NULLIF(btrim(COALESCE(x->>'part_id', '')), '') IS NOT NULL
          AND COALESCE(NULLIF(btrim(COALESCE(x->>'quantity', '')), '')::INTEGER, 0) > 0
        GROUP BY (x->>'part_id')::BIGINT
        ON CONFLICT (repair_id, part_id) DO UPDATE SET quantity = EXCLUDED.quantity;
    END IF;

    SELECT string_agg(p.part_name || ' ×' || rp.quantity::TEXT, ', ' ORDER BY p.part_name)
    INTO v_part_summary
    FROM public.repair_parts rp
    JOIN public.parts p ON p.id = rp.part_id
    WHERE rp.repair_id = v_id AND rp.quantity > 0;

    SELECT COUNT(*)::INTEGER INTO v_remaining
    FROM public.maintenance_logs WHERE item_unit_id = v_unit_id AND repair_status <> 'resolved';

    v_unit_status := v_unit.status;
    v_next_condition := v_unit.condition_status;

    IF v_remaining > 0 THEN
        v_next_condition := 'defective';
        IF v_unit.status NOT IN ('sold', 'on_rental', 'retired') THEN
            v_unit_status := 'under_repair';
        END IF;
    ELSIF v_just_resolved THEN
        IF v_unit.status = 'sold' THEN
            v_unit_status := 'sold';
        ELSE
            v_unit_status := v_return_status;
        END IF;
        IF v_next_condition = 'defective' THEN
            v_next_condition := 'used';
        END IF;
    END IF;

    IF v_unit.status IS DISTINCT FROM v_unit_status OR v_unit.condition_status IS DISTINCT FROM v_next_condition THEN
        UPDATE public.item_units
           SET status = v_unit_status,
               condition_status = v_next_condition
         WHERE id = v_unit_id;

        IF v_unit.status IS DISTINCT FROM v_unit_status THEN
            INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
            VALUES (
                v_user.id, 'status_change', 'item_units', v_unit_id,
                format('Screen %s: %s to %s. Repair #%s updated.',
                    COALESCE(v_unit.asset_tag, v_unit.serial_number, '#' || v_unit.id),
                    v_unit.status, v_unit_status, v_id)
            );
        END IF;
    END IF;

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (
        v_user.id,
        CASE WHEN p_is_edit THEN 'update' ELSE 'create' END,
        'maintenance_logs',
        v_id,
        format('Repair #%s for %s: %s to %s',
            v_id,
            COALESCE(v_unit.asset_tag, v_unit.serial_number, '#' || v_unit.id),
            COALESCE(v_existing.repair_status, 'new'),
            v_repair_status)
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
        'parts_used', v_part_summary,
        'work_done', v_resolution_notes,
        'remarks', v_remarks,
        'condition', v_next_condition,
        'to_status', v_unit_status,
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
        'item_unit_id', v_unit_id,
        'asset_tag', v_unit.asset_tag,
        'unit_status', v_unit_status,
        'condition_status', v_next_condition,
        'open_repairs', v_remaining,
        'previous_status', v_prev_status,
        'new_status', v_repair_status,
        'is_new', NOT p_is_edit,
        'status_changed', (NOT p_is_edit) OR (v_prev_status IS DISTINCT FROM v_repair_status)
    );
END;
$$;

-- 7. Retire & Restore Retired Screen RPCs (Admin-only)
CREATE OR REPLACE FUNCTION public.retire_screen(p_input JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_unit_id BIGINT;
    v_unit public.item_units%ROWTYPE;
    v_reason TEXT;
    v_notes TEXT;
    v_full_reason TEXT;
    v_closed_repairs INTEGER := 0;
BEGIN
    v_user := private.require_admin();

    v_unit_id := NULLIF(btrim(COALESCE(p_input->>'id', '')), '')::BIGINT;
    IF v_unit_id IS NULL OR v_unit_id < 1 THEN
        RAISE EXCEPTION 'Invalid screen ID.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_unit FROM public.item_units WHERE id = v_unit_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Screen not found.' USING ERRCODE = 'P0002';
    END IF;

    IF v_unit.status = 'retired' THEN
        RAISE EXCEPTION 'This screen is already Retired.' USING ERRCODE = '23505';
    END IF;
    IF v_unit.status = 'sold' THEN
        RAISE EXCEPTION 'Sold customer screens cannot be retired.' USING ERRCODE = '23505';
    END IF;
    IF EXISTS (SELECT 1 FROM public.screen_rentals WHERE item_unit_id = v_unit_id AND rental_status = 'active') THEN
        RAISE EXCEPTION 'Return the active rental before retiring this screen.' USING ERRCODE = '23505';
    END IF;

    v_reason := btrim(COALESCE(p_input->>'reason', ''));
    v_notes := NULLIF(btrim(COALESCE(p_input->>'notes', '')), '');
    IF v_reason = '' OR char_length(v_reason) > 250 THEN
        RAISE EXCEPTION 'A retirement reason is required (maximum 250 characters).' USING ERRCODE = '22023';
    END IF;

    v_full_reason := CASE WHEN v_notes IS NOT NULL THEN v_reason || ' — ' || v_notes ELSE v_reason END;

    WITH closed AS (
        UPDATE public.maintenance_logs
           SET repair_status = 'resolved',
               resolved_at = now(),
               resolution_notes = CASE
                   WHEN NULLIF(btrim(COALESCE(resolution_notes, '')), '') IS NOT NULL
                   THEN resolution_notes || E'\nClosed — screen retired: ' || v_full_reason
                   ELSE 'Closed — screen retired: ' || v_full_reason
               END
         WHERE item_unit_id = v_unit_id
           AND repair_status <> 'resolved'
        RETURNING id
    )
    SELECT COUNT(*)::INTEGER INTO v_closed_repairs FROM closed;

    UPDATE public.item_units
       SET status = 'retired',
           archived_at = now(),
           archive_reason = v_full_reason,
           updated_at = now()
     WHERE id = v_unit_id;

    INSERT INTO public.screen_events (
        item_unit_id, event_type, summary, details, occurred_at, performed_by, performed_by_name
    ) VALUES (
        v_unit_id,
        'screen_retired',
        'Screen retired',
        jsonb_build_object(
            'from_status', v_unit.status,
            'to_status', 'retired',
            'notes', v_full_reason
        ),
        now(),
        v_user.id,
        v_user.name
    );

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (
        v_user.id,
        'status_change',
        'item_units',
        v_unit_id,
        format('Retired screen %s (Reason: %s)', COALESCE(v_unit.asset_tag, v_unit.serial_number, '#' || v_unit_id), v_full_reason)
    );

    RETURN jsonb_build_object(
        'id', v_unit_id,
        'asset_tag', v_unit.asset_tag,
        'status', 'retired',
        'closed_repairs', v_closed_repairs
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_retired_screen(p_input JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_unit_id BIGINT;
    v_unit public.item_units%ROWTYPE;
    v_condition TEXT;
    v_notes TEXT;
    v_next_status TEXT;
BEGIN
    v_user := private.require_admin();

    v_unit_id := NULLIF(btrim(COALESCE(p_input->>'id', '')), '')::BIGINT;
    IF v_unit_id IS NULL OR v_unit_id < 1 THEN
        RAISE EXCEPTION 'Invalid screen ID.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_unit FROM public.item_units WHERE id = v_unit_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Screen not found.' USING ERRCODE = 'P0002';
    END IF;
    IF v_unit.status <> 'retired' THEN
        RAISE EXCEPTION 'Only Retired screens can be restored.' USING ERRCODE = '23505';
    END IF;

    v_condition := COALESCE(NULLIF(p_input->>'condition_status', ''), 'used');
    IF v_condition NOT IN ('new', 'used', 'defective') THEN
        RAISE EXCEPTION 'Invalid condition.' USING ERRCODE = '22023';
    END IF;
    v_notes := NULLIF(btrim(COALESCE(p_input->>'notes', '')), '');

    v_next_status := CASE WHEN v_condition = 'defective' THEN 'under_repair' ELSE 'in_stock' END;

    UPDATE public.item_units
       SET status = v_next_status,
           condition_status = v_condition,
           archived_at = NULL,
           archive_reason = NULL,
           updated_at = now()
     WHERE id = v_unit_id;

    INSERT INTO public.screen_events (
        item_unit_id, event_type, summary, details, occurred_at, performed_by, performed_by_name
    ) VALUES (
        v_unit_id,
        'screen_restored',
        'Screen restored from Retired',
        jsonb_build_object(
            'from_status', 'retired',
            'to_status', v_next_status,
            'condition', v_condition,
            'notes', v_notes
        ),
        now(),
        v_user.id,
        v_user.name
    );

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (
        v_user.id,
        'status_change',
        'item_units',
        v_unit_id,
        format('Restored retired screen %s to %s (%s)', COALESCE(v_unit.asset_tag, v_unit.serial_number, '#' || v_unit_id), v_next_status, v_condition)
    );

    IF v_condition = 'defective' THEN
        PERFORM private.ensure_defective_repair(v_unit_id, v_user.id, v_user.name, v_notes);
    END IF;

    RETURN jsonb_build_object(
        'id', v_unit_id,
        'asset_tag', v_unit.asset_tag,
        'status', v_next_status,
        'condition_status', v_condition
    );
END;
$$;

-- 8. Allow 'unit' attachments on Screen Record -> Files
CREATE OR REPLACE FUNCTION public.register_attachment(p_input JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user public.profiles%ROWTYPE;
    v_type TEXT;
    v_entity_id BIGINT;
    v_path TEXT;
    v_name TEXT;
    v_mime TEXT;
    v_size INTEGER;
    v_id BIGINT;
BEGIN
    v_user := private.require_operator();

    v_type := COALESCE(p_input->>'entity_type', '');
    IF v_type NOT IN ('unit', 'repair', 'rental', 'sale', 'movement') THEN
        RAISE EXCEPTION 'Invalid attachment entity type.' USING ERRCODE = '22023';
    END IF;

    v_entity_id := NULLIF(btrim(COALESCE(p_input->>'entity_id', '')), '')::BIGINT;
    IF v_entity_id IS NULL OR v_entity_id < 1 THEN
        RAISE EXCEPTION 'Invalid record ID.' USING ERRCODE = '22023';
    END IF;

    v_path := btrim(COALESCE(p_input->>'storage_path', ''));
    v_name := btrim(COALESCE(p_input->>'file_name', ''));
    v_mime := COALESCE(p_input->>'mime_type', '');
    v_size := COALESCE(NULLIF(btrim(COALESCE(p_input->>'size_bytes', '')), '')::INTEGER, 0);

    IF v_path = '' OR v_name = '' OR char_length(v_name) > 255 THEN
        RAISE EXCEPTION 'Invalid file name or storage path.' USING ERRCODE = '22023';
    END IF;
    IF v_mime NOT IN ('image/webp', 'image/jpeg', 'image/png', 'application/pdf') THEN
        RAISE EXCEPTION 'Only WebP, JPEG, PNG images or PDFs are supported.' USING ERRCODE = '22023';
    END IF;
    IF v_size < 1 OR v_size > 5242880 THEN
        RAISE EXCEPTION 'File size must be at most 5 MB.' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.entity_attachments (entity_type, entity_id, storage_path, file_name, mime_type, size_bytes, uploaded_by)
    VALUES (v_type, v_entity_id, v_path, v_name, v_mime, v_size, v_user.id)
    RETURNING id INTO v_id;

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (v_user.id, 'create', 'entity_attachments', v_id, format('Uploaded %s attachment for %s #%s: %s', v_mime, v_type, v_entity_id, v_name));

    RETURN jsonb_build_object('id', v_id);
END;
$$;

-- 9. Workspace Alerts RPC: include 'queued' repairs + preserve dismissal signatures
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
        'queued', COUNT(*) FILTER (WHERE r.repair_status = 'queued')::INTEGER,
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
        'queued', COALESCE((
            SELECT string_agg(id::TEXT, ',' ORDER BY id)
            FROM public.maintenance_logs
            WHERE repair_status = 'queued'
        ), ''),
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

-- 10. One-time sync of the 9 existing live Under Repair / Defective units
UPDATE public.item_units
   SET condition_status = 'defective',
       updated_at = now()
 WHERE status = 'under_repair'
   AND condition_status <> 'defective';

DO $$
DECLARE
    v_rec public.item_units%ROWTYPE;
    v_loc_id BIGINT;
    v_loc_type TEXT;
    v_loc_name TEXT;
    v_mode TEXT;
    v_admin_id UUID;
    v_admin_name TEXT;
    v_repair_id BIGINT;
BEGIN
    SELECT id, name INTO v_admin_id, v_admin_name
    FROM public.profiles
    WHERE status = 'active'
    ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END, created_at ASC
    LIMIT 1;

    FOR v_rec IN
        SELECT * FROM public.item_units
        WHERE condition_status = 'defective'
          AND status NOT IN ('under_repair', 'retired', 'sold', 'on_rental')
        ORDER BY id ASC
    LOOP
        UPDATE public.item_units
           SET status = 'under_repair',
               updated_at = now()
         WHERE id = v_rec.id;

        IF NOT EXISTS (
            SELECT 1 FROM public.maintenance_logs
            WHERE item_unit_id = v_rec.id AND repair_status <> 'resolved'
        ) THEN
            v_loc_id := COALESCE(
                v_rec.current_location_id,
                (SELECT id FROM public.locations ORDER BY CASE WHEN type = 'warehouse' THEN 0 ELSE 1 END, id ASC LIMIT 1)
            );
            SELECT type, name INTO v_loc_type, v_loc_name FROM public.locations WHERE id = v_loc_id;
            v_mode := CASE WHEN COALESCE(v_loc_type, 'warehouse') = 'warehouse' THEN 'warehouse' ELSE 'on_site' END;

            INSERT INTO public.maintenance_logs (
                item_unit_id, reported_by, color, warranty_status, issue_description,
                repair_status, reported_at, repair_mode, repair_location_id
            ) VALUES (
                v_rec.id, v_admin_id, v_rec.color, 'unknown', 'Marked Defective — queued for inspection',
                'queued', now(), v_mode, v_loc_id
            )
            RETURNING id INTO v_repair_id;

            INSERT INTO public.screen_events (
                item_unit_id, event_type, summary, details, occurred_at, performed_by, performed_by_name
            ) VALUES (
                v_rec.id,
                'repair_reported',
                'Queued for repair (marked Defective) #' || v_repair_id,
                jsonb_build_object(
                    'repair_id', v_repair_id,
                    'issue', 'Marked Defective — queued for inspection',
                    'repair_mode', v_mode,
                    'repair_location', COALESCE(v_loc_name, 'Not recorded'),
                    'condition', 'defective',
                    'to_status', 'under_repair'
                ),
                now(),
                v_admin_id,
                COALESCE(v_admin_name, 'System')
            );
        END IF;
    END LOOP;
END;
$$;
