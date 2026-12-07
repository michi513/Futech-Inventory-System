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
    $id = inventoryId($_GET["unit_id"] ?? null, "screen");
    $stmt = $pdo->prepare("SELECT id, asset_tag, serial_number FROM item_units WHERE id=?");
    $stmt->execute([$id]);
    $unitRow = $stmt->fetch();
    if (!$unitRow) {
        throw new InventoryProblem("Screen not found.", 404);
    }
    $where = "item_unit_id=?";
    $params = [$id];
    $filter = $_GET["type"] ?? "all";
    if ($filter === "movements") {
        $where .=
            " AND event_type IN ('demo_out','deploy','transfer','pullout','return_customer','legacy_movement')";
    } elseif ($filter === "repairs") {
        $where .= " AND event_type LIKE 'repair_%'";
    } elseif ($filter === "sales") {
        $where .= " AND event_type IN ('sold','sale_updated')";
    } elseif ($filter !== "all") {
        throw new InventoryProblem("Invalid history filter.", 400);
    }
    $page = max(1, (int) ($_GET["page"] ?? 1));
    $offset = ($page - 1) * 50;
    $stmt = $pdo->prepare("SELECT COUNT(*) FROM screen_events WHERE " . $where);
    $stmt->execute($params);
    $total = (int) $stmt->fetchColumn();
    $stmt = $pdo->prepare(
        "SELECT * FROM screen_events WHERE " .
            $where .
            " ORDER BY occurred_at DESC,id DESC LIMIT 50 OFFSET " .
            $offset,
    );
    $stmt->execute($params);
    $events = $stmt->fetchAll();
    foreach ($events as &$e) {
        $e["details"] = json_decode($e["details"] ?? "{}", true) ?: [];
    }
    unset($e);
    inventoryReply(200, [
        "success" => true,
        "asset_tag" => $unitRow["asset_tag"],
        "serial_number" => $unitRow["serial_number"],
        "events" => $events,
        "page" => $page,
        "total" => $total,
        "total_pages" => (int) ceil($total / 50),
    ]);
} catch (Throwable $e) {
    inventoryError($pdo, $e);
}
