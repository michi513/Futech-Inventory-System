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
    if ($_SERVER["REQUEST_METHOD"] !== "POST") {
        throw new InventoryProblem("Method not allowed.", 405);
    }
    requireRole(["admin", "staff"]);
    $in = inventoryInput();
    $id = inventoryId($in["item_unit_id"] ?? null, "screen");
    $type = inventoryEnum(
        $in["movement_type"] ?? "",
        ["demo_out", "deploy", "transfer", "pullout", "return_customer"],
        "movement",
    );
    $when = trackingTime($in["moved_at"] ?? null);
    $handler = inventoryText(
        $in["handled_by"] ?? "",
        "person handling the screen",
        150,
        true,
    );
    $notes = inventoryText($in["notes"] ?? "", "notes", 5000);
    $condition = inventoryEnum(
        $in["condition_status"] ?? "used",
        ["new", "used", "defective"],
        "condition",
    );
    $key = inventoryText($in["request_key"] ?? "", "request key", 64, true);
    if (!preg_match('/^[A-Za-z0-9_-]{16,64}$/', $key)) {
        throw new InventoryProblem("Invalid movement request.", 400);
    }
    $pdo->beginTransaction();
    $unit = inventoryLockUnit($pdo, $id);
    $stmt = $pdo->prepare("SELECT * FROM deployment_logs WHERE request_key=?");
    $stmt->execute([$key]);
    $prev = $stmt->fetch();
    if ($prev) {
        if (
            (int) $prev["item_unit_id"] !== $id ||
            $prev["movement_type"] !== $type ||
            (int) $prev["to_location_id"] !==
                (int) ($in["to_location_id"] ?? 0) ||
            $prev["moved_at"] !== $when ||
            $prev["handled_by"] !== $handler ||
            ($prev["notes"] ?? null) !== $notes ||
            $prev["condition_on_move"] !== $condition ||
            (int) $prev["moved_by"] !== (int) $_SESSION["user_id"]
        ) {
            throw new InventoryProblem(
                "This request was already used for a different movement.",
                409,
            );
        }
        $pdo->commit();
        inventoryReply(200, ["success" => true, "replayed" => true]);
        exit();
    }
    if (
        array_key_exists("expected_location_id", $in) &&
        ($unit["current_location_id"] ?? null) !=
            ($in["expected_location_id"] ?: null)
    ) {
        throw new InventoryProblem(
            "The screen location changed. Refresh and try again.",
            409,
        );
    }
    $to = trackingLocation($pdo, $in["to_location_id"] ?? null);
    if ($unit["current_location_id"] == $to["id"]) {
        throw new InventoryProblem(
            "Choose a destination different from the current location.",
            400,
        );
    }
    $stmt = $pdo->prepare(
        "SELECT MAX(moved_at) FROM deployment_logs WHERE item_unit_id=?",
    );
    $stmt->execute([$id]);
    $last = $stmt->fetchColumn();
    if ($last && $when < $last) {
        throw new InventoryProblem(
            "This movement is earlier than the latest recorded movement. Use the current movement time.",
            409,
        );
    }
    if ($unit["status"] === "retired") {
        throw new InventoryProblem(
            "Change the screen from Retired before recording another movement.",
            409,
        );
    }
    $sold = $unit["status"] === "sold";
    if ($sold && in_array($type, ["demo_out", "deploy"], true)) {
        throw new InventoryProblem(
            "Sold screens belong to the customer. Use Transfer, Pull Out, or Return to Customer.",
            409,
        );
    }
    if (!$sold && $type === "return_customer") {
        throw new InventoryProblem(
            "Return to Customer is for sold screens.",
            400,
        );
    }
    if ($type === "return_customer") {
        $stmt = $pdo->prepare(
            "SELECT installation_location_id FROM screen_sales WHERE item_unit_id=?",
        );
        $stmt->execute([$id]);
        if ((int) $stmt->fetchColumn() !== (int) $to["id"]) {
            throw new InventoryProblem(
                "Return to the saved customer installation location. Update Sale Details first if it changed.",
                400,
            );
        }
    }
    $status = $sold
        ? "sold"
        : inventoryEnum(
            $in["status_after"] ?? "",
            ["in_stock", "on_demo", "deployed", "under_repair"],
            "status after movement",
        );
    if (!$sold && $type === "demo_out") {
        $status = "on_demo";
    }
    if (!$sold && $type === "deploy") {
        $status = "deployed";
    }
    if (!$sold && inventoryOpenRepairs($pdo, $id) > 0) {
        $status = "under_repair";
    }
    recordScreenMovement(
        $pdo,
        $unit,
        $to,
        $type,
        $status,
        $when,
        $handler,
        $notes,
        $condition,
        $key,
    );
    $unitLabel = $unit["asset_tag"] ?: ($unit["serial_number"] ?: "#$id");
    inventoryActivity(
        $pdo,
        "update",
        "item_units",
        $id,
        "Screen $unitLabel: $type to {$to["name"]}",
    );
    $pdo->commit();
    inventoryReply(201, ["success" => true]);
} catch (Throwable $e) {
    inventoryError($pdo, $e);
}
