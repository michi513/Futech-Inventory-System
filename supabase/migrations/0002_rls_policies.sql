-- FuTECH Inventory System: Row Level Security (RLS) & Role Helpers

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;

CREATE OR REPLACE FUNCTION private.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT role
    FROM public.profiles
    WHERE id = (SELECT auth.uid())
      AND status = 'active';
$$;

REVOKE ALL ON FUNCTION private.current_user_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.current_user_role() TO authenticated;

-- Enable RLS on all public tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operating_systems ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.features ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.item_models ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.item_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.item_unit_features ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deployment_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.maintenance_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.screen_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.screen_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.part_stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;

-- profiles
CREATE POLICY "profiles_select_self_or_admin"
    ON public.profiles FOR SELECT
    TO authenticated
    USING ((SELECT auth.uid()) = id OR (SELECT private.current_user_role()) = 'admin');

CREATE POLICY "profiles_insert_admin"
    ON public.profiles FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "profiles_update_admin"
    ON public.profiles FOR UPDATE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin')
    WITH CHECK ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "profiles_delete_admin"
    ON public.profiles FOR DELETE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin');

-- activity_logs
CREATE POLICY "activity_logs_select_admin"
    ON public.activity_logs FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "activity_logs_insert_operator"
    ON public.activity_logs FOR INSERT
    TO authenticated
    WITH CHECK (
        (SELECT private.current_user_role()) IN ('admin', 'staff')
        AND user_id = (SELECT auth.uid())
    );

-- Lookup tables (operating_systems, categories, features): all active users read, admin writes
CREATE POLICY "operating_systems_select_active"
    ON public.operating_systems FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer'));

CREATE POLICY "operating_systems_insert_admin"
    ON public.operating_systems FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "operating_systems_update_admin"
    ON public.operating_systems FOR UPDATE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin')
    WITH CHECK ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "operating_systems_delete_admin"
    ON public.operating_systems FOR DELETE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "categories_select_active"
    ON public.categories FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer'));

CREATE POLICY "categories_insert_admin"
    ON public.categories FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "categories_update_admin"
    ON public.categories FOR UPDATE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin')
    WITH CHECK ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "categories_delete_admin"
    ON public.categories FOR DELETE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "features_select_active"
    ON public.features FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer'));

CREATE POLICY "features_insert_admin"
    ON public.features FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "features_update_admin"
    ON public.features FOR UPDATE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin')
    WITH CHECK ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "features_delete_admin"
    ON public.features FOR DELETE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin');

-- Operational tables: all active users read; admin & staff insert/update; admin deletes
CREATE POLICY "locations_select_active"
    ON public.locations FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer'));

CREATE POLICY "locations_insert_operator"
    ON public.locations FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "locations_update_operator"
    ON public.locations FOR UPDATE
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff'))
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "locations_delete_admin"
    ON public.locations FOR DELETE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "item_models_select_active"
    ON public.item_models FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer'));

CREATE POLICY "item_models_insert_operator"
    ON public.item_models FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "item_models_update_operator"
    ON public.item_models FOR UPDATE
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff'))
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "item_models_delete_admin"
    ON public.item_models FOR DELETE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "item_units_select_active"
    ON public.item_units FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer'));

CREATE POLICY "item_units_insert_operator"
    ON public.item_units FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "item_units_update_operator"
    ON public.item_units FOR UPDATE
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff'))
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "item_units_delete_admin"
    ON public.item_units FOR DELETE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "item_unit_features_select_active"
    ON public.item_unit_features FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer'));

CREATE POLICY "item_unit_features_insert_operator"
    ON public.item_unit_features FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "item_unit_features_delete_operator"
    ON public.item_unit_features FOR DELETE
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "deployment_logs_select_active"
    ON public.deployment_logs FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer'));

CREATE POLICY "deployment_logs_insert_operator"
    ON public.deployment_logs FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "deployment_logs_update_operator"
    ON public.deployment_logs FOR UPDATE
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff'))
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "deployment_logs_delete_admin"
    ON public.deployment_logs FOR DELETE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "maintenance_logs_select_active"
    ON public.maintenance_logs FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer'));

CREATE POLICY "maintenance_logs_insert_operator"
    ON public.maintenance_logs FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "maintenance_logs_update_operator"
    ON public.maintenance_logs FOR UPDATE
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff'))
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "maintenance_logs_delete_admin"
    ON public.maintenance_logs FOR DELETE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "screen_sales_select_active"
    ON public.screen_sales FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer'));

CREATE POLICY "screen_sales_insert_operator"
    ON public.screen_sales FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "screen_sales_update_operator"
    ON public.screen_sales FOR UPDATE
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff'))
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "screen_sales_delete_admin"
    ON public.screen_sales FOR DELETE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "screen_events_select_active"
    ON public.screen_events FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer'));

CREATE POLICY "screen_events_insert_operator"
    ON public.screen_events FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "screen_events_update_operator"
    ON public.screen_events FOR UPDATE
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff'))
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "screen_events_delete_admin"
    ON public.screen_events FOR DELETE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "parts_select_active"
    ON public.parts FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer'));

CREATE POLICY "parts_insert_operator"
    ON public.parts FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "parts_update_operator"
    ON public.parts FOR UPDATE
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff'))
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "parts_delete_admin"
    ON public.parts FOR DELETE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin');

CREATE POLICY "part_stock_movements_select_active"
    ON public.part_stock_movements FOR SELECT
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer'));

CREATE POLICY "part_stock_movements_insert_operator"
    ON public.part_stock_movements FOR INSERT
    TO authenticated
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "part_stock_movements_update_operator"
    ON public.part_stock_movements FOR UPDATE
    TO authenticated
    USING ((SELECT private.current_user_role()) IN ('admin', 'staff'))
    WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'staff'));

CREATE POLICY "part_stock_movements_delete_admin"
    ON public.part_stock_movements FOR DELETE
    TO authenticated
    USING ((SELECT private.current_user_role()) = 'admin');
