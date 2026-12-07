<?php
error_reporting(E_ALL);
ini_set("display_errors", 0);
require_once __DIR__ . "/../includes/db.php";
require_once __DIR__ . "/../includes/inventory_helpers.php";
header("Content-Type: application/json");
header("Cache-Control: no-store");

$pdo = null;
try {
    if ($_SERVER["REQUEST_METHOD"] !== "GET") {
        throw new InventoryProblem("Method not allowed.", 405);
    }

    $tag = trim((string) ($_GET["tag"] ?? ""));
    if ($tag === "") {
        throw new InventoryProblem("Asset tag is required.", 400);
    }

    $unitId = null;
    if (isset($_GET["id"]) && trim((string) $_GET["id"]) !== "") {
        $unitId = inventoryId($_GET["id"], "screen");
    }

    $pdo = getDBConnection();

    // Detect optional hardware spec columns so older un-migrated MySQL installs still respond cleanly.
    $colsStmt = $pdo->query("SHOW COLUMNS FROM item_units");
    $unitCols = $colsStmt ? $colsStmt->fetchAll(PDO::FETCH_COLUMN) : [];
    $hwCols = [];
    foreach (["processor", "ram", "storage_capacity", "os_version", "architecture"] as $col) {
        $hwCols[] = in_array($col, $unitCols, true) ? "u.$col" : "NULL AS $col";
    }

    $sql = "
        SELECT
            u.id,
            u.asset_tag,
            u.serial_number,
            u.color,
            u.condition_status,
            u.status,
            " . implode(", ", $hwCols) . ",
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
        FROM item_units u
        JOIN item_models m ON m.id = u.item_model_id
        LEFT JOIN operating_systems o ON o.id = m.os_id
        LEFT JOIN categories c ON c.id = m.category_id
        LEFT JOIN locations l ON l.id = u.current_location_id
        WHERE UPPER(u.asset_tag) = UPPER(?)
    ";
    $params = [$tag];
    if ($unitId !== null) {
        $sql .= " AND u.id = ?";
        $params[] = $unitId;
    }
    $sql .= " LIMIT 1";

    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $unit = $stmt->fetch(PDO::FETCH_ASSOC);

    if (!$unit) {
        throw new InventoryProblem("Screen not found.", 404);
    }

    $fStmt = $pdo->prepare(
        "SELECT f.name FROM item_unit_features uf JOIN features f ON f.id = uf.feature_id WHERE uf.item_unit_id = ? ORDER BY f.name",
    );
    $fStmt->execute([$unit["id"]]);
    $unit["features"] = $fStmt->fetchAll(PDO::FETCH_COLUMN) ?: [];
    $unit["id"] = (int) $unit["id"];

    inventoryReply(200, [
        "success" => true,
        "unit" => $unit,
    ]);
} catch (Throwable $e) {
    inventoryError($pdo, $e);
}
