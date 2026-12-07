<?php
error_reporting(E_ALL);
ini_set("display_errors", 0);
require_once __DIR__ . "/../includes/db.php";
require_once __DIR__ . "/../includes/auth_check.php";
require_once __DIR__ . "/../includes/tracking.php";
header("Content-Type: application/json");
header("Cache-Control: no-store");
requireLogin();

function repairSelect()
{
    return 'SELECT ml.*, reporter.name AS reported_by_name, iu.asset_tag, iu.serial_number, iu.status AS screen_status, s.customer_name AS sale_customer, loc.name AS repair_location_name,
        m.model_name, m.screen_size, c.name AS category_name
        FROM maintenance_logs ml LEFT JOIN users reporter ON reporter.id = ml.reported_by
        JOIN item_units iu ON iu.id = ml.item_unit_id
        LEFT JOIN item_models m ON m.id = iu.item_model_id LEFT JOIN categories c ON c.id = m.category_id LEFT JOIN screen_sales s ON s.item_unit_id=iu.id LEFT JOIN locations loc ON loc.id=ml.repair_location_id';
}
function listRepairRecords($pdo)
{
    $where = [];
    $params = [];
    if (isset($_GET["history_for_unit"])) {
        $where[] = "ml.item_unit_id = ?";
        $params[] = inventoryId($_GET["history_for_unit"], "screen");
        if (!empty($_GET["exclude_id"])) {
            $where[] = "ml.id <> ?";
            $params[] = inventoryId($_GET["exclude_id"]);
        }
    } else {
        if (!empty($_GET["unit_id"])) {
            $where[] = "ml.item_unit_id = ?";
            $params[] = inventoryId($_GET["unit_id"], "screen");
        }
        if (!empty($_GET["status"])) {
            $where[] = "ml.repair_status = ?";
            $params[] = inventoryEnum(
                $_GET["status"],
                ["pending", "in_progress", "resolved"],
                "repair status",
            );
        }
        $search = inventoryText($_GET["search"] ?? "", "search", 150);
        if ($search !== null) {
            $where[] =
                "(ml.issue_description LIKE ? OR ml.client_name LIKE ? OR iu.asset_tag LIKE ? OR iu.serial_number LIKE ? OR m.model_name LIKE ?)";
            $params = array_merge($params, array_fill(0, 5, "%$search%"));
        }
    }
    $stmt = $pdo->prepare(
        repairSelect() .
            ($where ? " WHERE " . implode(" AND ", $where) : "") .
            " ORDER BY ml.reported_at DESC, ml.id DESC",
    );
    $stmt->execute($params);
    inventoryReply(200, ["success" => true, "logs" => $stmt->fetchAll()]);
}
function repairValues($input, $existing = [])
{
    $value = function ($key, $default = null) use ($input, $existing) {
        return array_key_exists($key, $input)
            ? $input[$key]
            : $existing[$key] ?? $default;
    };
    $fields = [];
    foreach (
        [
            "client_name" => 150,
            "contact_person" => 150,
            "contact_number" => 50,
            "color" => 50,
            "defective_part" => 150,
            "technician" => 150,
            "resolution_notes" => 5000,
            "remarks" => 5000,
        ]
        as $key => $limit
    ) {
        $fields[$key] = inventoryText(
            $value($key),
            str_replace("_", " ", $key),
            $limit,
        );
    }
    $fields["issue_description"] = inventoryText(
        $value("issue_description", ""),
        "issue description",
        5000,
        true,
    );
    $fields["warranty_status"] = inventoryEnum(
        $value("warranty_status", "unknown"),
        ["active", "expired", "unknown"],
        "warranty status",
    );
    $fields["repair_status"] = inventoryEnum(
        $value("repair_status", "pending"),
        ["pending", "in_progress", "resolved"],
        "repair status",
    );
    $reportedDate = inventoryDate(
        $input["date_reported"] ??
            ($existing
                ? substr($existing["reported_at"], 0, 10)
                : date("Y-m-d")),
        "reported date",
    );
    if (!$reportedDate) {
        throw new InventoryProblem("Reported date is required.", 400);
    }
    $fields["reported_at"] =
        $reportedDate .
        " " .
        ($existing ? substr($existing["reported_at"], 11, 8) : date("H:i:s"));
    $justResolved =
        $fields["repair_status"] === "resolved" &&
        (!$existing || $existing["repair_status"] !== "resolved");
    $fields["return_status"] = $existing["return_status"] ?? null;
    if ($justResolved) {
        $fields["return_status"] = inventoryEnum(
            $input["return_status"] ?? "",
            ["in_stock", "on_demo", "deployed", "sold"],
            "status after repair",
        );
    }
    if ($fields["repair_status"] !== "resolved") {
        $fields["resolved_at"] = null;
        $fields["return_status"] = null;
    } else {
        $fields["resolved_at"] = $justResolved
            ? date("Y-m-d H:i:s")
            : $existing["resolved_at"];
    }
    $fields["just_resolved"] = $justResolved;
    return $fields;
}
function saveRepairRecord($pdo, $input, $isEdit)
{
    $id = $isEdit ? inventoryId($input["id"] ?? null, "repair ID") : null;
    $existing = [];
    $pdo->beginTransaction();
    if ($isEdit) {
        $stmt = $pdo->prepare(
            "SELECT item_unit_id FROM maintenance_logs WHERE id = ?",
        );
        $stmt->execute([$id]);
        $row = $stmt->fetch();
        if (!$row) {
            throw new InventoryProblem("Repair not found.", 404);
        }
        $unitId = (int) $row["item_unit_id"];
    } else {
        $unitId = inventoryId($input["item_unit_id"] ?? null, "screen");
    }
    $unit = inventoryLockUnit($pdo, $unitId);
    if (!$isEdit && $unit["status"] === "retired") {
        throw new InventoryProblem(
            "Restore the retired screen to active use before logging a repair.",
            409,
        );
    }
    if ($isEdit) {
        $stmt = $pdo->prepare(
            "SELECT * FROM maintenance_logs WHERE id = ? FOR UPDATE",
        );
        $stmt->execute([$id]);
        $existing = $stmt->fetch();
        if (!$existing) {
            throw new InventoryProblem("Repair not found.", 404);
        }
        if (
            isset($input["item_unit_id"]) &&
            inventoryId($input["item_unit_id"], "screen") !== $unitId
        ) {
            throw new InventoryProblem(
                "An existing repair stays linked to its original screen. Create a separate repair for another screen.",
                400,
            );
        }
    }
    // Customer ownership remains Sold through every repair state.
    if ($unit["status"] === "sold") {
        $input["return_status"] = "sold";
    }
    $fields = repairValues($input, $existing);
    if ($unit["status"] !== "sold" && $fields["return_status"] === "sold") {
        throw new InventoryProblem(
            "Use Record Sale to mark a screen Sold.",
            400,
        );
    }
    $fields["repair_mode"] = inventoryEnum(
        $input["repair_mode"] ?? ($existing["repair_mode"] ?? "warehouse"),
        ["warehouse", "on_site"],
        "repair location type",
    );
    $repairLocation =
        $input["repair_location_id"] ??
        ($existing["repair_location_id"] ?? null);
    if (!$repairLocation) {
        throw new InventoryProblem(
            "Choose where this repair will be performed.",
            400,
        );
    }
    $loc = trackingLocation($pdo, $repairLocation);
    $fields["repair_location_id"] = $loc["id"];
    if (
        $fields["repair_mode"] === "warehouse" &&
        $loc["type"] !== "warehouse"
    ) {
        throw new InventoryProblem(
            "Choose a Warehouse location for warehouse repairs.",
            400,
        );
    }
    if ($fields["repair_mode"] === "on_site" && $loc["type"] === "warehouse") {
        throw new InventoryProblem(
            "Choose the customer/site location for on-site repairs.",
            400,
        );
    }
    if (
        $fields["repair_status"] !== "pending" &&
        (int) $unit["current_location_id"] !== (int) $loc["id"]
    ) {
        throw new InventoryProblem(
            "Record the screen movement to this repair location before starting or completing the repair.",
            409,
        );
    }
    if (
        $fields["repair_status"] === "resolved" &&
        !$fields["resolution_notes"]
    ) {
        throw new InventoryProblem(
            "Describe the work done before resolving this repair.",
            400,
        );
    }
    $columns = [
        "client_name",
        "contact_person",
        "contact_number",
        "color",
        "warranty_status",
        "defective_part",
        "issue_description",
        "repair_status",
        "technician",
        "resolution_notes",
        "remarks",
        "reported_at",
        "resolved_at",
        "return_status",
        "repair_mode",
        "repair_location_id",
    ];
    $values = array_map(function ($column) use ($fields) {
        return $fields[$column];
    }, $columns);
    if ($isEdit) {
        $sets = implode(
            ", ",
            array_map(function ($column) {
                return "$column = ?";
            }, $columns),
        );
        $stmt = $pdo->prepare("UPDATE maintenance_logs SET $sets WHERE id = ?");
        $stmt->execute(array_merge($values, [$id]));
    } else {
        $columnList = implode(", ", $columns);
        $placeholders = implode(",", array_fill(0, count($columns) + 2, "?"));
        $stmt = $pdo->prepare(
            "INSERT INTO maintenance_logs (item_unit_id, reported_by, $columnList) VALUES ($placeholders)",
        );
        $stmt->execute(array_merge([$unitId, $_SESSION["user_id"]], $values));
        $id = (int) $pdo->lastInsertId();
    }
    $remaining = inventoryOpenRepairs($pdo, $unitId);
    $unitStatus = $unit["status"];
    if ($unit["status"] === "sold") {
        $unitStatus = "sold";
    } elseif ($remaining > 0) {
        $unitStatus = "under_repair";
    } elseif ($fields["just_resolved"]) {
        $unitStatus = $fields["return_status"];
    }
    inventorySetUnitStatus($pdo, $unit, $unitStatus, "Repair #$id updated.");
    $unitLabel = $unit["asset_tag"] ?: ($unit["serial_number"] ?: "#$unitId");
    inventoryActivity(
        $pdo,
        $isEdit ? "update" : "create",
        "maintenance_logs",
        $id,
        "Repair #$id for $unitLabel: " .
            ($existing["repair_status"] ?? "new") .
            " to {$fields["repair_status"]}",
    );
    $eventType = !$isEdit
        ? "repair_reported"
        : ($fields["just_resolved"]
            ? "repair_resolved"
            : ($existing["repair_status"] === "resolved" &&
            $fields["repair_status"] !== "resolved"
                ? "repair_reopened"
                : "repair_updated"));
    $details = [
        "repair_id" => $id,
        "issue" => $fields["issue_description"],
        "status" => $fields["repair_status"],
        "technician" => $fields["technician"],
        "repair_mode" => $fields["repair_mode"],
        "repair_location" => $loc["name"],
        "work_done" => $fields["resolution_notes"],
        "remarks" => $fields["remarks"],
        "reported_at" => $fields["reported_at"],
        "resolved_at" => $fields["resolved_at"],
    ];
    screenEvent(
        $pdo,
        $unitId,
        $eventType,
        ucwords(str_replace("_", " ", $eventType)) . " #$id",
        $details,
        !$isEdit
            ? $fields["reported_at"]
            : ($fields["just_resolved"]
                ? $fields["resolved_at"]
                : null),
    );
    if (!$isEdit && $fields["just_resolved"]) {
        screenEvent(
            $pdo,
            $unitId,
            "repair_resolved",
            "Repair resolved #$id",
            $details,
        );
    }
    $pdo->commit();
    inventoryReply($isEdit ? 200 : 201, [
        "success" => true,
        "id" => $id,
        "unit_status" => $unitStatus,
        "open_repairs" => $remaining,
    ]);
}
$pdo = null;
try {
    $pdo = getDBConnection();
    switch ($_SERVER["REQUEST_METHOD"]) {
        case "GET":
            if (isset($_GET["id"])) {
                $stmt = $pdo->prepare(repairSelect() . " WHERE ml.id = ?");
                $stmt->execute([inventoryId($_GET["id"])]);
                $log = $stmt->fetch();
                if (!$log) {
                    throw new InventoryProblem("Repair not found.", 404);
                }
                inventoryReply(200, ["success" => true, "log" => $log]);
            } else {
                listRepairRecords($pdo);
            }
            break;
        case "POST":
            requireRole(["admin", "staff"]);
            saveRepairRecord($pdo, inventoryInput(), false);
            break;
        case "PUT":
            requireRole(["admin", "staff"]);
            saveRepairRecord($pdo, inventoryInput(), true);
            break;
        case "DELETE":
            requireRole(["admin"]);
            throw new InventoryProblem(
                "Repair records are retained as screen history. Correct the record instead of deleting it.",
                409,
            );
        default:
            throw new InventoryProblem("Method not allowed.", 405);
    }
} catch (Throwable $error) {
    inventoryError($pdo, $error);
}
