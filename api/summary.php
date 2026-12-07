<?php
error_reporting(E_ALL);
ini_set("display_errors", 0);
require_once __DIR__ . "/../includes/db.php";
require_once __DIR__ . "/../includes/auth_check.php";
require_once __DIR__ . "/../includes/inventory_helpers.php";
header("Content-Type: application/json");
header("Cache-Control: no-store");
requireLogin();
$pdo = null;
try {
    $pdo = getDBConnection();
    if ($_SERVER["REQUEST_METHOD"] !== "GET") {
        throw new InventoryProblem("Method not allowed.", 405);
    }
    $counts = [
        "total" => 0,
        "in_stock" => 0,
        "on_demo" => 0,
        "deployed" => 0,
        "under_repair" => 0,
        "sold" => 0,
        "retired" => 0,
    ];
    foreach (
        $pdo
            ->query(
                "SELECT status,COUNT(*) AS n FROM item_units GROUP BY status",
            )
            ->fetchAll()
        as $r
    ) {
        $counts[$r["status"]] = (int) $r["n"];
        $counts["total"] += (int) $r["n"];
    }
    $counts["open_repairs"] = (int) $pdo
        ->query(
            "SELECT COUNT(DISTINCT item_unit_id) FROM maintenance_logs WHERE repair_status<>'resolved'",
        )
        ->fetchColumn();
    $events = $pdo
        ->query(
            "SELECT e.*,u.asset_tag,u.serial_number FROM screen_events e JOIN item_units u ON u.id=e.item_unit_id ORDER BY e.recorded_at DESC,e.id DESC LIMIT 8",
        )
        ->fetchAll();
    $repairs = $pdo
        ->query(
            "SELECT r.id,r.item_unit_id,r.issue_description,r.repair_status,r.technician,r.repair_mode,r.reported_at,u.asset_tag,u.serial_number,s.customer_name FROM maintenance_logs r JOIN item_units u ON u.id=r.item_unit_id LEFT JOIN screen_sales s ON s.item_unit_id=u.id WHERE r.repair_status<>'resolved' ORDER BY r.reported_at ASC LIMIT 6",
        )
        ->fetchAll();
    inventoryReply(200, [
        "success" => true,
        "counts" => $counts,
        "recent_events" => $events,
        "open_repairs" => $repairs,
    ]);
} catch (Throwable $e) {
    inventoryError($pdo, $e);
}
