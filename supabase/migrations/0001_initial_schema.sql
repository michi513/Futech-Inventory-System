-- FuTECH Inventory System: Initial PostgreSQL Schema
-- Converted from database/fresh_install.sql for Supabase PostgreSQL

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;

CREATE TABLE public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin', 'staff', 'viewer')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.operating_systems (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
);

CREATE TABLE public.categories (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
);

CREATE TABLE public.features (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
);

CREATE TABLE public.locations (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'warehouse' CHECK (type IN ('warehouse', 'branch', 'client_site', 'other')),
    address TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.item_models (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    model_name TEXT NOT NULL,
    serial_prefix TEXT,
    os_id BIGINT REFERENCES public.operating_systems(id) ON DELETE SET NULL,
    category_id BIGINT REFERENCES public.categories(id) ON DELETE SET NULL,
    screen_size TEXT,
    screen_displays TEXT NOT NULL DEFAULT 'single' CHECK (screen_displays IN ('single', 'dual')),
    touch_capability TEXT NOT NULL DEFAULT 'non_touch' CHECK (touch_capability IN ('touch', 'non_touch')),
    orientation TEXT NOT NULL DEFAULT 'landscape' CHECK (orientation IN ('landscape', 'portrait', 'both')),
    indoor_outdoor TEXT NOT NULL DEFAULT 'indoor' CHECK (indoor_outdoor IN ('indoor', 'outdoor', 'both')),
    reorder_level INTEGER NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.item_units (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    item_model_id BIGINT NOT NULL REFERENCES public.item_models(id) ON DELETE CASCADE,
    serial_number TEXT NOT NULL UNIQUE,
    asset_tag TEXT UNIQUE,
    condition_status TEXT NOT NULL DEFAULT 'new' CHECK (condition_status IN ('new', 'used', 'defective')),
    color TEXT,
    status TEXT NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock', 'on_demo', 'deployed', 'under_repair', 'retired', 'sold')),
    current_location_id BIGINT REFERENCES public.locations(id) ON DELETE SET NULL,
    purchase_date DATE,
    warranty_expiry DATE,
    archived_at TIMESTAMPTZ,
    archive_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.item_unit_features (
    item_unit_id BIGINT NOT NULL REFERENCES public.item_units(id) ON DELETE CASCADE,
    feature_id BIGINT NOT NULL REFERENCES public.features(id) ON DELETE RESTRICT,
    PRIMARY KEY (item_unit_id, feature_id)
);

CREATE TABLE public.deployment_logs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    item_unit_id BIGINT NOT NULL REFERENCES public.item_units(id) ON DELETE CASCADE,
    from_location_id BIGINT REFERENCES public.locations(id) ON DELETE SET NULL,
    to_location_id BIGINT REFERENCES public.locations(id) ON DELETE SET NULL,
    moved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    moved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    notes TEXT,
    movement_type TEXT NOT NULL DEFAULT 'legacy_movement',
    handled_by TEXT,
    condition_on_move TEXT,
    from_status TEXT,
    to_status TEXT,
    from_location_name TEXT,
    to_location_name TEXT,
    request_key TEXT UNIQUE
);

CREATE TABLE public.maintenance_logs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    item_unit_id BIGINT NOT NULL REFERENCES public.item_units(id) ON DELETE CASCADE,
    client_name TEXT,
    contact_person TEXT,
    contact_number TEXT,
    color TEXT,
    warranty_status TEXT NOT NULL DEFAULT 'unknown' CHECK (warranty_status IN ('active', 'expired', 'unknown')),
    defective_part TEXT,
    reported_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    issue_description TEXT NOT NULL,
    repair_status TEXT NOT NULL DEFAULT 'pending' CHECK (repair_status IN ('pending', 'in_progress', 'resolved')),
    technician TEXT,
    reported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ,
    resolution_notes TEXT,
    remarks TEXT,
    return_status TEXT CHECK (return_status IN ('in_stock', 'on_demo', 'deployed', 'sold')),
    repair_mode TEXT CHECK (repair_mode IN ('warehouse', 'on_site')),
    repair_location_id BIGINT REFERENCES public.locations(id) ON DELETE SET NULL
);

CREATE TABLE public.screen_sales (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    item_unit_id BIGINT NOT NULL UNIQUE REFERENCES public.item_units(id) ON DELETE RESTRICT,
    customer_name TEXT NOT NULL,
    contact_person TEXT NOT NULL,
    contact_number TEXT NOT NULL,
    sale_date DATE NOT NULL,
    installation_location_id BIGINT NOT NULL REFERENCES public.locations(id) ON DELETE RESTRICT,
    warranty_start DATE,
    warranty_end DATE,
    warranty_notes TEXT,
    notes TEXT,
    recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.screen_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    item_unit_id BIGINT NOT NULL REFERENCES public.item_units(id) ON DELETE RESTRICT,
    event_type TEXT NOT NULL,
    summary TEXT NOT NULL,
    details JSONB,
    occurred_at TIMESTAMPTZ NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    performed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    performed_by_name TEXT,
    legacy_key TEXT UNIQUE
);

CREATE TABLE public.parts (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    part_name TEXT NOT NULL,
    location_id BIGINT REFERENCES public.locations(id) ON DELETE RESTRICT,
    location_key BIGINT GENERATED ALWAYS AS (COALESCE(location_id, 0)) STORED,
    quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_parts_name_location UNIQUE (part_name, location_key)
);

CREATE TABLE public.part_stock_movements (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    part_id BIGINT NOT NULL REFERENCES public.parts(id) ON DELETE RESTRICT,
    movement_type TEXT NOT NULL CHECK (movement_type IN ('opening', 'in', 'out')),
    quantity INTEGER NOT NULL CHECK (quantity >= 0),
    balance_before INTEGER NOT NULL CHECK (balance_before >= 0),
    balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
    reason TEXT NOT NULL,
    performed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    performed_by_name TEXT NOT NULL,
    request_key TEXT UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.activity_logs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    action_type TEXT NOT NULL CHECK (action_type IN ('create', 'update', 'delete', 'status_change', 'login', 'logout')),
    target_table TEXT NOT NULL,
    target_id BIGINT,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes on foreign keys and high-frequency filters
CREATE INDEX idx_item_models_os ON public.item_models (os_id);
CREATE INDEX idx_item_models_category ON public.item_models (category_id);

CREATE INDEX idx_item_units_status ON public.item_units (status);
CREATE INDEX idx_item_units_model ON public.item_units (item_model_id);
CREATE INDEX idx_item_units_location ON public.item_units (current_location_id);

CREATE INDEX idx_unit_features_feature ON public.item_unit_features (feature_id);

CREATE INDEX idx_deployment_unit ON public.deployment_logs (item_unit_id);
CREATE INDEX idx_deployment_from_loc ON public.deployment_logs (from_location_id);
CREATE INDEX idx_deployment_to_loc ON public.deployment_logs (to_location_id);
CREATE INDEX idx_deployment_moved_by ON public.deployment_logs (moved_by);

CREATE INDEX idx_maintenance_unit ON public.maintenance_logs (item_unit_id);
CREATE INDEX idx_maintenance_reported_by ON public.maintenance_logs (reported_by);
CREATE INDEX idx_maintenance_status ON public.maintenance_logs (repair_status);
CREATE INDEX idx_maintenance_repair_loc ON public.maintenance_logs (repair_location_id);

CREATE INDEX idx_sales_install_loc ON public.screen_sales (installation_location_id);
CREATE INDEX idx_sales_recorded_by ON public.screen_sales (recorded_by);

CREATE INDEX idx_screen_events_history ON public.screen_events (item_unit_id, occurred_at, id);
CREATE INDEX idx_screen_events_performed_by ON public.screen_events (performed_by);

CREATE INDEX idx_parts_location ON public.parts (location_id);

CREATE INDEX idx_part_movements_history ON public.part_stock_movements (part_id, id);
CREATE INDEX idx_part_movements_user ON public.part_stock_movements (performed_by);

CREATE INDEX idx_activity_user ON public.activity_logs (user_id);
CREATE INDEX idx_activity_target ON public.activity_logs (target_table, target_id);

-- Automatic updated_at triggers
CREATE TRIGGER trg_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_item_models_updated_at
    BEFORE UPDATE ON public.item_models
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_item_units_updated_at
    BEFORE UPDATE ON public.item_units
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_screen_sales_updated_at
    BEFORE UPDATE ON public.screen_sales
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_parts_updated_at
    BEFORE UPDATE ON public.parts
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Default lookup seeds
INSERT INTO public.operating_systems (name) VALUES ('Android'), ('Windows')
ON CONFLICT (name) DO NOTHING;

INSERT INTO public.categories (name) VALUES ('LCD Display'), ('LED Wall')
ON CONFLICT (name) DO NOTHING;

INSERT INTO public.features (name) VALUES ('Battery Backup'), ('SIM Module')
ON CONFLICT (name) DO NOTHING;
