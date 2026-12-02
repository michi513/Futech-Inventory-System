<?php
require_once __DIR__ . "/inventory_helpers.php";
function screenEvent(
    $pdo,
    $unitId,
    $type,
    $summary,
    array $details = [],
    $when = null,
) {
    $stmt = $pdo->prepare(
        "INSERT INTO screen_events (item_unit_id,event_type,summary,details,occurred_at,performed_by,performed_by_name) VALUES (?,?,?,?,?,?,?)",
    );
    $stmt->execute([
        $unitId,
        $type,
        $summary,
        json_encode($details, JSON_UNESCAPED_UNICODE),
        $when ?: date("Y-m-d H:i:s"),
        $_SESSION["user_id"],
        $_SESSION["user_name"],
    ]);
}
function trackingLocation($pdo, $id)
{
    $id = inventoryReference($pdo, $id, "locations", "location", false);
    $stmt = $pdo->prepare("SELECT * FROM locations WHERE id=?");
    $stmt->execute([$id]);
    return $stmt->fetch();
}
function trackingTime($value)
{
    if (!is_string($value)) {
        throw new InventoryProblem("Enter the movement date and time.", 400);
    }
    $value = str_replace("T", " ", $value);
    if (strlen($value) === 16) {
        $value .= ":00";
    }
    $date = DateTimeImmutable::createFromFormat("!Y-m-d H:i:s", $value);
    if (
        !$date ||
        $date->format("Y-m-d H:i:s") !== $value ||
        $date > new DateTimeImmutable("+5 minutes")
    ) {
        throw new InventoryProblem(
            "Use a valid movement time that is not in the future.",
            400,
        );
    }
    return $value;
}
function recordScreenMovement(
    $pdo,
    $unit,
    $to,
    $type,
    $status,
    $when,
    $handler,
    $notes,
    $condition,
    $key = null,
) {
    $fromName = null;
    if ($unit["current_location_id"]) {
        $stmt = $pdo->prepare("SELECT name FROM locations WHERE id=?");
        $stmt->execute([$unit["current_location_id"]]);
        $fromName = $stmt->fetchColumn() ?: null;
    }
    $stmt = $pdo->prepare(
        "INSERT INTO deployment_logs (item_unit_id,from_location_id,to_location_id,moved_by,notes,movement_type,moved_at,handled_by,condition_on_move,from_status,to_status,from_location_name,to_location_name,request_key) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    );
    $stmt->execute([
        $unit["id"],
        $unit["current_location_id"],
        $to["id"],
        $_SESSION["user_id"],
        $notes,
        $type,
        $when,
        $handler,
        $condition,
        $unit["status"],
        $status,
        $fromName,
        $to["name"],
        $key,
    ]);
    $stmt = $pdo->prepare(
        "UPDATE item_units SET current_location_id=?,status=?,condition_status=? WHERE id=?",
    );
    $stmt->execute([$to["id"], $status, $condition, $unit["id"]]);
    screenEvent(
        $pdo,
        $unit["id"],
        $type,
        ucwords(str_replace("_", " ", $type)),
        [
            "from" => $fromName ?: "Not recorded",
            "to" => $to["name"],
            "handled_by" => $handler,
            "condition" => $condition,
            "notes" => $notes,
            "from_status" => $unit["status"],
            "to_status" => $status,
        ],
        $when,
    );
}
