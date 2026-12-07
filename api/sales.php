<?php
error_reporting(E_ALL);
ini_set("display_errors", 0);
require_once __DIR__ . "/../includes/db.php";
require_once __DIR__ . "/../includes/auth_check.php";
require_once __DIR__ . "/../includes/tracking.php";
header("Content-Type: application/json");
header("Cache-Control: no-store");
requireLogin();
$pdo = null;
try {
    $pdo = getDBConnection();
    if (!in_array($_SERVER["REQUEST_METHOD"], ["POST", "PUT"], true)) {
        throw new InventoryProblem("Method not allowed.", 405);
    }
    requireRole(["admin", "staff"]);
    $in = inventoryInput();
    $id = inventoryId($in["item_unit_id"] ?? null, "screen");
    $pdo->beginTransaction();
    $unit = inventoryLockUnit($pdo, $id);
    $stmt = $pdo->prepare(
        "SELECT * FROM screen_sales WHERE item_unit_id=? FOR UPDATE",
    );
    $stmt->execute([$id]);
    $existing = $stmt->fetch();
    $edit = $_SERVER["REQUEST_METHOD"] === "PUT";
    if ($edit && !$existing) {
        throw new InventoryProblem("Sale not found.", 404);
    }
    if (!$edit && $existing) {
        throw new InventoryProblem(
            "This screen is already recorded as Sold. Edit Sale Details instead.",
            409,
        );
    }
    if (!$edit && $unit["status"] === "retired") {
        throw new InventoryProblem(
            "Review the retired screen before recording a sale.",
            409,
        );
    }
    if (!$edit && inventoryOpenRepairs($pdo, $id) > 0) {
        throw new InventoryProblem(
            "Resolve open repairs before selling this screen.",
            409,
        );
    }
    $v = function ($k, $default = null) use ($in, $existing) {
        return array_key_exists($k, $in) ? $in[$k] : $existing[$k] ?? $default;
    };
    $fields = [
        "customer_name" => inventoryText(
            $v("customer_name", ""),
            "customer name",
            150,
            true,
        ),
        "contact_person" => inventoryText(
            $v("contact_person", ""),
            "contact person",
            150,
            true,
        ),
        "contact_number" => inventoryText(
            $v("contact_number", ""),
            "contact number",
            50,
            true,
        ),
        "sale_date" => inventoryDate($v("sale_date"), "sale date"),
        "installation_location_id" => inventoryReference(
            $pdo,
            $v("installation_location_id"),
            "locations",
            "installation location",
            false,
        ),
        "warranty_start" => inventoryDate(
            $v("warranty_start"),
            "warranty start",
        ),
        "warranty_end" => inventoryDate($v("warranty_end"), "warranty expiry"),
        "warranty_notes" => inventoryText(
            $v("warranty_notes"),
            "warranty coverage",
            5000,
        ),
        "notes" => inventoryText($v("notes"), "sale notes", 5000),
    ];
    if (!$fields["sale_date"] || $fields["sale_date"] > date("Y-m-d")) {
        throw new InventoryProblem(
            "Enter a sale date that is not in the future.",
            400,
        );
    }
    if ($fields["warranty_end"] && !$fields["warranty_start"]) {
        throw new InventoryProblem("Enter the warranty start date.", 400);
    }
    if (
        $fields["warranty_start"] &&
        $fields["warranty_end"] &&
        $fields["warranty_end"] < $fields["warranty_start"]
    ) {
        throw new InventoryProblem(
            "Warranty expiry must be on or after its start date.",
            400,
        );
    }
    if ($edit) {
        $stmt = $pdo->prepare(
            "UPDATE screen_sales SET " .
                implode(
                    ",",
                    array_map(function ($c) {
                        return "$c=?";
                    }, array_keys($fields)),
                ) .
                " WHERE item_unit_id=?",
        );
        $stmt->execute(array_merge(array_values($fields), [$id]));
    } else {
        $stmt = $pdo->prepare(
            "INSERT INTO screen_sales (item_unit_id," .
                implode(",", array_keys($fields)) .
                ",recorded_by) VALUES (" .
                implode(",", array_fill(0, count($fields) + 2, "?")) .
                ")",
        );
        $stmt->execute(
            array_merge([$id], array_values($fields), [$_SESSION["user_id"]]),
        );
    }
    $stmt = $pdo->prepare(
        "UPDATE item_units SET status='sold',warranty_expiry=? WHERE id=?",
    );
    $stmt->execute([$fields["warranty_end"], $id]);
    $location = trackingLocation($pdo, $fields["installation_location_id"]);
    $details = $fields;
    $details["installation_location"] = $location["name"];
    screenEvent(
        $pdo,
        $id,
        $edit ? "sale_updated" : "sold",
        $edit ? "Sale details updated" : "Screen sold",
        $details,
        $edit ? null : $fields["sale_date"] . " 00:00:00",
    );
    $unitLabel = $unit["asset_tag"] ?: ($unit["serial_number"] ?: "#$id");
    inventoryActivity(
        $pdo,
        $edit ? "update" : "create",
        "screen_sales",
        $id,
        ($edit ? "Updated sale for " : "Sold screen ") . $unitLabel,
    );
    $pdo->commit();
    inventoryReply($edit ? 200 : 201, [
        "success" => true,
        "item_unit_id" => $id,
    ]);
} catch (Throwable $e) {
    inventoryError($pdo, $e);
}
