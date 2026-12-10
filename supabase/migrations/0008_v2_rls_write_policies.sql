-- FuTECH Inventory System v2: Direct-Write RLS Policy Tightening
-- Forces state-machine and ledger mutations through validated RPCs.
-- Note: item_models_delete_admin remains intact so Admins can remove unused Screen Types safely (protected by ON DELETE RESTRICT on item_units).

ALTER POLICY "item_models_insert_operator" ON public.item_models WITH CHECK (false);
ALTER POLICY "item_models_update_operator" ON public.item_models USING (false) WITH CHECK (false);

ALTER POLICY "item_units_insert_operator" ON public.item_units WITH CHECK (false);
ALTER POLICY "item_units_update_operator" ON public.item_units USING (false) WITH CHECK (false);
ALTER POLICY "item_units_delete_admin" ON public.item_units USING (false);

ALTER POLICY "item_unit_features_insert_operator" ON public.item_unit_features WITH CHECK (false);
ALTER POLICY "item_unit_features_delete_operator" ON public.item_unit_features USING (false);

ALTER POLICY "deployment_logs_insert_operator" ON public.deployment_logs WITH CHECK (false);
ALTER POLICY "deployment_logs_update_operator" ON public.deployment_logs USING (false) WITH CHECK (false);
ALTER POLICY "deployment_logs_delete_admin" ON public.deployment_logs USING (false);

ALTER POLICY "maintenance_logs_insert_operator" ON public.maintenance_logs WITH CHECK (false);
ALTER POLICY "maintenance_logs_update_operator" ON public.maintenance_logs USING (false) WITH CHECK (false);
ALTER POLICY "maintenance_logs_delete_admin" ON public.maintenance_logs USING (false);

ALTER POLICY "screen_sales_insert_operator" ON public.screen_sales WITH CHECK (false);
ALTER POLICY "screen_sales_update_operator" ON public.screen_sales USING (false) WITH CHECK (false);
ALTER POLICY "screen_sales_delete_admin" ON public.screen_sales USING (false);

ALTER POLICY "screen_events_insert_operator" ON public.screen_events WITH CHECK (false);
ALTER POLICY "screen_events_update_operator" ON public.screen_events USING (false) WITH CHECK (false);
ALTER POLICY "screen_events_delete_admin" ON public.screen_events USING (false);

ALTER POLICY "parts_insert_operator" ON public.parts WITH CHECK (false);
ALTER POLICY "parts_update_operator" ON public.parts USING (false) WITH CHECK (false);
ALTER POLICY "parts_delete_admin" ON public.parts USING (false);

ALTER POLICY "part_stock_movements_insert_operator" ON public.part_stock_movements WITH CHECK (false);
ALTER POLICY "part_stock_movements_update_operator" ON public.part_stock_movements USING (false) WITH CHECK (false);
ALTER POLICY "part_stock_movements_delete_admin" ON public.part_stock_movements USING (false);

ALTER POLICY "activity_logs_insert_active" ON public.activity_logs
    WITH CHECK (
        (SELECT private.current_user_role()) IN ('admin', 'staff', 'viewer')
        AND user_id = (SELECT auth.uid())
        AND action_type IN ('login', 'logout')
        AND target_table = 'users'
        AND target_id IS NULL
    );
