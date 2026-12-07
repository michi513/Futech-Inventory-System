<?php
// Shared validation and JSON errors for inventory operations.
class InventoryProblem extends RuntimeException {}
function inventoryReply($status, array $body)
{
    http_response_code($status);
    echo json_encode($body);
}
function inventoryInput()
{
    $raw = file_get_contents("php://input");
    if (trim($raw) === "") {
        return [];
    }
    $input = json_decode($raw, true);
    if (!is_array($input)) {
        throw new InventoryProblem("Invalid request data.", 400);
    }
    return $input;
}
function inventoryId($value, $label = "ID", $optional = false)
{
    if ($optional && ($value === "" || $value === null)) {
        return null;
    }
    if (
        (!is_int($value) && !is_string($value)) ||
        !ctype_digit((string) $value) ||
        strlen((string) $value) > 10 ||
        (float) $value < 1 ||
        (float) $value > 2147483647
    ) {
        throw new InventoryProblem("Invalid $label.", 400);
    }
    return (int) $value;
}
function inventoryText($value, $label, $limit, $required = false)
{
    if ($value === null && !$required) {
        return null;
    }
    if (!is_string($value)) {
        throw new InventoryProblem("Invalid $label.", 400);
    }
    $value = trim($value);
    $length = function_exists("mb_strlen")
        ? mb_strlen($value, "UTF-8")
        : preg_match_all("/./us", $value);
    if (($required && $value === "") || $length > $limit) {
        throw new InventoryProblem(
            "Check $label (maximum $limit characters).",
            400,
        );
    }
    return $value === "" ? null : $value;
}
function inventoryEnum($value, array $allowed, $label)
{
    if (!is_string($value) || !in_array($value, $allowed, true)) {
        throw new InventoryProblem("Invalid $label.", 400);
    }
    return $value;
}
function inventoryDate($value, $label)
{
    if ($value === "" || $value === null) {
        return null;
    }
    if (!is_string($value)) {
        throw new InventoryProblem("Invalid $label.", 400);
    }
    $date = DateTimeImmutable::createFromFormat("!Y-m-d", $value);
    if (!$date || $date->format("Y-m-d") !== $value) {
        throw new InventoryProblem("Invalid $label.", 400);
    }
    return $value;
}
function inventoryReference($pdo, $value, $table, $label, $optional = true)
{
    if (!in_array($table, ["item_models", "locations"], true)) {
        throw new RuntimeException("Unsupported reference table.");
    }
    $id = inventoryId($value, $label, $optional);
    if ($id !== null) {
        $stmt = $pdo->prepare("SELECT id FROM $table WHERE id = ?");
        $stmt->execute([$id]);
        if (!$stmt->fetch()) {
            throw new InventoryProblem(
                "The selected $label no longer exists.",
                400,
            );
        }
    }
    return $id;
}
function inventoryActivity($pdo, $action, $table, $id, $description)
{
    $stmt = $pdo->prepare(
        "INSERT INTO activity_logs (user_id, action_type, target_table, target_id, description) VALUES (?, ?, ?, ?, ?)",
    );
    $stmt->execute([$_SESSION["user_id"], $action, $table, $id, $description]);
}
function inventoryLockUnit($pdo, $id, $allowArchived = false)
{
    $stmt = $pdo->prepare("SELECT * FROM item_units WHERE id = ? FOR UPDATE");
    $stmt->execute([$id]);
    $unit = $stmt->fetch();
    if (!$unit) {
        throw new InventoryProblem("Screen not found.", 404);
    }
    return $unit;
}
function inventoryOpenRepairs($pdo, $unitId)
{
    $stmt = $pdo->prepare(
        "SELECT COUNT(*) FROM maintenance_logs WHERE item_unit_id = ? AND repair_status <> 'resolved'",
    );
    $stmt->execute([$unitId]);
    return (int) $stmt->fetchColumn();
}
function inventorySetUnitStatus($pdo, $unit, $newStatus, $reason)
{
    if ($unit["status"] === $newStatus) {
        return;
    }
    $stmt = $pdo->prepare("UPDATE item_units SET status = ? WHERE id = ?");
    $stmt->execute([$newStatus, $unit["id"]]);
    $label = $unit["asset_tag"] ?: ($unit["serial_number"] ?: "#" . $unit["id"]);
    inventoryActivity(
        $pdo,
        "status_change",
        "item_units",
        $unit["id"],
        "Screen $label: {$unit["status"]} to $newStatus. $reason",
    );
}
function inventoryError($pdo, $error)
{
    if ($pdo && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    if ($error instanceof InventoryProblem) {
        inventoryReply($error->getCode(), [
            "success" => false,
            "error" => $error->getMessage(),
        ]);
    } elseif ($error instanceof InvalidArgumentException) {
        inventoryReply(400, [
            "success" => false,
            "error" => $error->getMessage(),
        ]);
    } elseif ($error instanceof PDOException) {
        $driverCode = $error->errorInfo[1] ?? 0;
        $message = in_array($error->getCode(), ["42S22", "42S02"], true)
            ? "Database update required. Run migration_tracking.sql in your existing database first."
            : ($driverCode === 1062
                ? "That serial number or asset tag already exists."
                : "Unable to save or load this record. Please try again.");
        inventoryReply($driverCode === 1062 ? 409 : 500, [
            "success" => false,
            "error" => $message,
        ]);
    } else {
        inventoryReply(500, [
            "success" => false,
            "error" => "Unable to process this request.",
        ]);
    }
}
