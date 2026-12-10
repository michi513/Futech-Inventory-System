-- FuTECH Inventory System v2: Schema Upgrades, Integrity Constraints, Rentals, Repair Parts, Attachments & Audit Triggers
-- Non-destructive migration: leaves all existing unit, model, location, and movement rows untouched.

-- 1. Profile & Master-Data Columns
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.item_models
    ADD COLUMN IF NOT EXISTS default_processor TEXT,
    ADD COLUMN IF NOT EXISTS default_ram TEXT,
    ADD COLUMN IF NOT EXISTS default_storage_capacity TEXT,
    ADD COLUMN IF NOT EXISTS default_os_version TEXT,
    ADD COLUMN IF NOT EXISTS default_architecture TEXT;

ALTER TABLE public.parts
    ADD COLUMN IF NOT EXISTS reorder_level INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.parts
    DROP CONSTRAINT IF EXISTS parts_reorder_level_check,
    ADD CONSTRAINT parts_reorder_level_check CHECK (reorder_level >= 0);

-- 2. item_units constraints & RESTRICT foreign key (keep legacy unused columns rather than dropping)
COMMENT ON COLUMN public.item_units.archived_at IS 'Deprecated unused legacy column';
COMMENT ON COLUMN public.item_units.archive_reason IS 'Deprecated unused legacy column';

ALTER TABLE public.item_units
    DROP CONSTRAINT IF EXISTS item_units_status_check,
    ADD CONSTRAINT item_units_status_check CHECK (
        status IN ('in_stock', 'on_demo', 'on_rental', 'deployed', 'under_repair', 'retired', 'sold')
    );

ALTER TABLE public.item_units
    DROP CONSTRAINT IF EXISTS item_units_warranty_after_purchase_check,
    ADD CONSTRAINT item_units_warranty_after_purchase_check CHECK (
        warranty_expiry IS NULL OR purchase_date IS NULL OR warranty_expiry >= purchase_date
    );

ALTER TABLE public.item_units
    DROP CONSTRAINT IF EXISTS item_units_item_model_id_fkey,
    ADD CONSTRAINT item_units_item_model_id_fkey
        FOREIGN KEY (item_model_id) REFERENCES public.item_models(id) ON DELETE RESTRICT;

-- 3. deployment_logs & maintenance_logs RESTRICT foreign keys & 4-stage repair workflow
ALTER TABLE public.deployment_logs
    DROP CONSTRAINT IF EXISTS deployment_logs_item_unit_id_fkey,
    ADD CONSTRAINT deployment_logs_item_unit_id_fkey
        FOREIGN KEY (item_unit_id) REFERENCES public.item_units(id) ON DELETE RESTRICT;

ALTER TABLE public.maintenance_logs
    DROP CONSTRAINT IF EXISTS maintenance_logs_item_unit_id_fkey,
    ADD CONSTRAINT maintenance_logs_item_unit_id_fkey
        FOREIGN KEY (item_unit_id) REFERENCES public.item_units(id) ON DELETE RESTRICT;

ALTER TABLE public.maintenance_logs
    DROP CONSTRAINT IF EXISTS maintenance_logs_repair_status_check,
    ADD CONSTRAINT maintenance_logs_repair_status_check CHECK (
        repair_status IN ('waiting_quotation', 'waiting_parts', 'in_progress', 'resolved')
    ),
    DROP CONSTRAINT IF EXISTS maintenance_logs_return_status_check,
    ADD CONSTRAINT maintenance_logs_return_status_check CHECK (
        return_status IS NULL OR return_status IN ('in_stock', 'on_demo', 'on_rental', 'deployed', 'sold')
    );

ALTER TABLE public.maintenance_logs
    ALTER COLUMN repair_status SET DEFAULT 'waiting_quotation';

ALTER TABLE public.part_stock_movements
    ADD COLUMN IF NOT EXISTS repair_id BIGINT REFERENCES public.maintenance_logs(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_part_movements_repair
    ON public.part_stock_movements (repair_id)
    WHERE repair_id IS NOT NULL;

-- 4. New Tables: screen_rentals, repair_parts, entity_attachments
CREATE TABLE IF NOT EXISTS public.screen_rentals (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    item_unit_id BIGINT NOT NULL REFERENCES public.item_units(id) ON DELETE RESTRICT,
    client_name TEXT NOT NULL,
    site_location_id BIGINT NOT NULL REFERENCES public.locations(id) ON DELETE RESTRICT,
    contact_person TEXT,
    contact_number TEXT,
    start_date DATE NOT NULL,
    expected_return_date DATE NOT NULL,
    returned_at TIMESTAMPTZ,
    contract_ref TEXT,
    rental_status TEXT NOT NULL DEFAULT 'active' CHECK (rental_status IN ('active', 'returned')),
    notes TEXT,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT screen_rentals_dates_check CHECK (expected_return_date >= start_date)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_screen_rentals_one_active_per_unit
    ON public.screen_rentals (item_unit_id)
    WHERE rental_status = 'active';

CREATE INDEX IF NOT EXISTS idx_screen_rentals_status_due
    ON public.screen_rentals (rental_status, expected_return_date);

CREATE INDEX IF NOT EXISTS idx_screen_rentals_site
    ON public.screen_rentals (site_location_id);

CREATE TRIGGER trg_screen_rentals_updated_at
    BEFORE UPDATE ON public.screen_rentals
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.repair_parts (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    repair_id BIGINT NOT NULL REFERENCES public.maintenance_logs(id) ON DELETE RESTRICT,
    part_id BIGINT NOT NULL REFERENCES public.parts(id) ON DELETE RESTRICT,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_repair_parts_repair_part UNIQUE (repair_id, part_id)
);

CREATE INDEX IF NOT EXISTS idx_repair_parts_part_id
    ON public.repair_parts (part_id);

CREATE TABLE IF NOT EXISTS public.entity_attachments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    entity_type TEXT NOT NULL CHECK (entity_type IN ('repair', 'rental', 'sale', 'movement')),
    entity_id BIGINT NOT NULL,
    storage_path TEXT NOT NULL UNIQUE,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL CHECK (mime_type IN ('image/webp', 'image/jpeg', 'image/png', 'application/pdf')),
    size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
    uploaded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_entity_attachments_lookup
    ON public.entity_attachments (entity_type, entity_id, created_at DESC);

ALTER TABLE public.screen_rentals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repair_parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.entity_attachments ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.screen_rentals, public.repair_parts, public.entity_attachments TO authenticated;

CREATE POLICY "screen_rentals_select_active"
    ON public.screen_rentals FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer'));

CREATE POLICY "repair_parts_select_active"
    ON public.repair_parts FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer'));

CREATE POLICY "entity_attachments_select_active"
    ON public.entity_attachments FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer'));

-- 5. Case-Insensitive Uniqueness Indexes
CREATE UNIQUE INDEX IF NOT EXISTS uq_locations_name_ci
    ON public.locations (lower(btrim(name)));

CREATE UNIQUE INDEX IF NOT EXISTS uq_os_name_ci
    ON public.operating_systems (lower(btrim(name)));

CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_name_ci
    ON public.categories (lower(btrim(name)));

CREATE UNIQUE INDEX IF NOT EXISTS uq_features_name_ci
    ON public.features (lower(btrim(name)));

CREATE UNIQUE INDEX IF NOT EXISTS uq_item_units_serial_ci
    ON public.item_units (lower(btrim(serial_number)))
    WHERE serial_number IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_item_units_asset_tag_ci
    ON public.item_units (lower(btrim(asset_tag)))
    WHERE asset_tag IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_parts_name_loc_ci
    ON public.parts (lower(btrim(part_name)), lower(btrim(location_key::TEXT)));

CREATE UNIQUE INDEX IF NOT EXISTS uq_item_models_composite_ci
    ON public.item_models (
        lower(btrim(model_name)),
        lower(btrim(COALESCE(screen_size, ''))),
        screen_displays,
        touch_capability,
        orientation,
        indoor_outdoor,
        COALESCE(os_id, 0),
        COALESCE(category_id, 0)
    );

CREATE INDEX IF NOT EXISTS idx_maintenance_unit_status
    ON public.maintenance_logs (item_unit_id, repair_status);

-- 6. Automatic Audit Trigger for Locations & Lookup Tables
CREATE OR REPLACE FUNCTION private.audit_catalog_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID;
    v_action TEXT;
    v_target_id BIGINT;
    v_label TEXT;
    v_desc TEXT;
BEGIN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL THEN
        RETURN COALESCE(NEW, OLD);
    END IF;

    IF TG_OP = 'INSERT' THEN
        v_action := 'create';
        v_target_id := NEW.id;
        v_label := NEW.name;
        v_desc := format('Created %s: %s', replace(TG_TABLE_NAME, '_', ' '), v_label);
    ELSIF TG_OP = 'UPDATE' THEN
        v_action := 'update';
        v_target_id := NEW.id;
        v_label := NEW.name;
        IF OLD.name IS DISTINCT FROM NEW.name THEN
            v_desc := format('Updated %s: %s -> %s', replace(TG_TABLE_NAME, '_', ' '), OLD.name, NEW.name);
        ELSE
            v_desc := format('Updated %s: %s', replace(TG_TABLE_NAME, '_', ' '), v_label);
        END IF;
    ELSE
        v_action := 'delete';
        v_target_id := OLD.id;
        v_label := OLD.name;
        v_desc := format('Deleted %s: %s', replace(TG_TABLE_NAME, '_', ' '), v_label);
    END IF;

    INSERT INTO public.activity_logs (user_id, action_type, target_table, target_id, description)
    VALUES (v_uid, v_action, TG_TABLE_NAME, v_target_id, v_desc);

    RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER trg_audit_locations
    AFTER INSERT OR UPDATE OR DELETE ON public.locations
    FOR EACH ROW EXECUTE FUNCTION private.audit_catalog_change();

CREATE TRIGGER trg_audit_operating_systems
    AFTER INSERT OR UPDATE OR DELETE ON public.operating_systems
    FOR EACH ROW EXECUTE FUNCTION private.audit_catalog_change();

CREATE TRIGGER trg_audit_categories
    AFTER INSERT OR UPDATE OR DELETE ON public.categories
    FOR EACH ROW EXECUTE FUNCTION private.audit_catalog_change();

CREATE TRIGGER trg_audit_features
    AFTER INSERT OR UPDATE OR DELETE ON public.features
    FOR EACH ROW EXECUTE FUNCTION private.audit_catalog_change();

-- 7. Private Supabase Storage Bucket for Photos & PDFs
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'inventory-attachments',
    'inventory-attachments',
    FALSE,
    5242880,
    ARRAY['image/webp', 'image/jpeg', 'image/png', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE POLICY "inventory_attachments_select_active"
    ON storage.objects FOR SELECT
    TO authenticated
    USING (
        bucket_id = 'inventory-attachments'
        AND (SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer')
    );

CREATE POLICY "inventory_attachments_insert_operator"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'inventory-attachments'
        AND (SELECT private.current_user_role()) IN ('admin', 'staff')
    );

CREATE POLICY "inventory_attachments_delete_operator"
    ON storage.objects FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'inventory-attachments'
        AND (SELECT private.current_user_role()) IN ('admin', 'staff')
    );
