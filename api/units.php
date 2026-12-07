<?php
error_reporting(E_ALL);
ini_set("display_errors", 0);
require_once __DIR__ . "/../includes/db.php";
require_once __DIR__ . "/../includes/auth_check.php";
require_once __DIR__ . "/../includes/unit_features.php";
require_once __DIR__ . "/../includes/tracking.php";
require_once __DIR__ . "/../includes/serial_generator.php";
header("Content-Type: application/json");
header("Cache-Control: no-store");
requireLogin();
function unitSelect()
{
    return "SELECT u.*,m.model_name,m.screen_size,m.screen_displays,m.touch_capability,m.orientation,m.indoor_outdoor,o.name AS os_name,c.name AS category_name,l.name AS location_name,l.id AS location_id,
 s.id AS sale_id,s.customer_name,s.contact_person,s.contact_number,s.sale_date,s.warranty_start,s.warranty_end,s.warranty_notes,s.notes AS sale_notes,s.installation_location_id,sl.name AS installation_location,
 (SELECT COUNT(*) FROM maintenance_logs r WHERE r.item_unit_id=u.id AND r.repair_status<>'resolved') AS open_repairs,
 (SELECT MAX(resolved_at) FROM maintenance_logs r WHERE r.item_unit_id=u.id AND r.repair_status='resolved') AS last_repaired,
 (SELECT r.issue_description FROM maintenance_logs r WHERE r.item_unit_id=u.id AND r.repair_status<>'resolved' ORDER BY r.reported_at DESC,r.id DESC LIMIT 1) AS current_issue,
 (SELECT r.repair_status FROM maintenance_logs r WHERE r.item_unit_id=u.id AND r.repair_status<>'resolved' ORDER BY CASE r.repair_status WHEN 'in_progress' THEN 0 ELSE 1 END,r.reported_at DESC LIMIT 1) AS repair_status
 FROM item_units u JOIN item_models m ON m.id=u.item_model_id LEFT JOIN operating_systems o ON o.id=m.os_id LEFT JOIN categories c ON c.id=m.category_id LEFT JOIN locations l ON l.id=u.current_location_id LEFT JOIN screen_sales s ON s.item_unit_id=u.id LEFT JOIN locations sl ON sl.id=s.installation_location_id";
}
function saveScreen($pdo, $input, $edit)
{
    $pdo->beginTransaction();
    $id = $edit ? inventoryId($input["id"] ?? null) : null;
    $old = $edit ? inventoryLockUnit($pdo, $id) : [];
    $v = function ($k, $d = null) use ($input, $old) {
        return array_key_exists($k, $input) ? $input[$k] : $old[$k] ?? $d;
    };
    $status = inventoryEnum(
        $v("status", "in_stock"),
        ["in_stock", "on_demo", "deployed", "under_repair", "retired", "sold"],
        "screen status",
    );
    if ($status === "sold" && (!$edit || $old["status"] !== "sold")) {
        throw new InventoryProblem(
            "Use Record Sale to add the customer and warranty details.",
            400,
        );
    }
    if ($edit && $old["status"] === "sold" && $status !== "sold") {
        throw new InventoryProblem(
            "This screen belongs to a customer and must remain Sold.",
            409,
        );
    }
    if (
        $edit &&
        inventoryOpenRepairs($pdo, $id) > 0 &&
        !in_array($status, ["under_repair", "sold"], true)
    ) {
        throw new InventoryProblem(
            "Resolve the open repairs before changing this status.",
            409,
        );
    }
    if (!$edit && $status === "under_repair") {
        throw new InventoryProblem(
            "Add the screen first, then log its repair.",
            400,
        );
    }
    $location = inventoryReference(
        $pdo,
        $v("current_location_id"),
        "locations",
        "location",
    );
    if ($edit && $old["current_location_id"] != $location) {
        throw new InventoryProblem(
            "Use Move Screen to record the date, destination and reason.",
            409,
        );
    }
    $modelId = inventoryReference(
        $pdo,
        $v("item_model_id"),
        "item_models",
        "screen type",
        false,
    );
    if (!$edit) {
        $generated = nextUnitAssetTag($pdo, $modelId, true);
        $assetTag = $generated["asset_tag"];
    } else {
        $assetTag = $old["asset_tag"];
    }
    $serialNumber = inventoryText(
        $v("serial_number"),
        "serial number",
        100,
        false,
    );
    $values = [
        "item_model_id" => $modelId,
        "serial_number" => $serialNumber,
        "asset_tag" => $assetTag,
        "color" => inventoryText($v("color"), "color", 50),
        "condition_status" => inventoryEnum(
            $v("condition_status", "new"),
            ["new", "used", "defective"],
            "condition",
        ),
        "status" => $status,
        "current_location_id" => $location,
        "purchase_date" => inventoryDate($v("purchase_date"), "purchase date"),
        "warranty_expiry" => inventoryDate(
            $v("warranty_expiry"),
            "warranty expiry",
        ),
    ];
    $colsStmt = $pdo->query("SHOW COLUMNS FROM item_units");
    $unitCols = $colsStmt ? $colsStmt->fetchAll(PDO::FETCH_COLUMN) : [];
    foreach (
        [
            "processor" => ["processor / CPU", 150],
            "ram" => ["RAM", 50],
            "storage_capacity" => ["storage capacity", 50],
            "os_version" => ["OS version", 100],
            "architecture" => ["architecture", 50],
        ]
        as $hwCol => [$hwLabel, $hwLimit]
    ) {
        if (in_array($hwCol, $unitCols, true)) {
            $values[$hwCol] = inventoryText($v($hwCol), $hwLabel, $hwLimit);
        }
    }
    if ($edit && $old["status"] === "sold") {
        $values["warranty_expiry"] = $old["warranty_expiry"];
    }
    $oldFeatureNames = [];
    if ($edit) {
        $fstmt = $pdo->prepare(
            "SELECT f.name FROM item_unit_features uf JOIN features f ON f.id=uf.feature_id WHERE uf.item_unit_id=? ORDER BY f.name",
        );
        $fstmt->execute([$id]);
        $oldFeatureNames = $fstmt->fetchAll(PDO::FETCH_COLUMN);
    }
    $features = array_key_exists("feature_ids", $input)
        ? validateUnitFeatureIds($pdo, $input["feature_ids"])
        : ($edit
            ? null
            : []);
    $cols = array_keys($values);
    if ($edit) {
        $stmt = $pdo->prepare(
            "UPDATE item_units SET " .
                implode(
                    ",",
                    array_map(function ($c) {
                        return "$c=?";
                    }, $cols),
                ) .
                " WHERE id=?",
        );
        $stmt->execute(array_merge(array_values($values), [$id]));
    } else {
        $stmt = $pdo->prepare(
            "INSERT INTO item_units (" .
                implode(",", $cols) .
                ") VALUES (" .
                implode(",", array_fill(0, count($cols), "?")) .
                ")",
        );
        $stmt->execute(array_values($values));
        $id = (int) $pdo->lastInsertId();
    }
    if ($features !== null) {
        replaceUnitFeatures($pdo, $id, $features);
    }
    $changes = [];
    foreach ($values as $k => $val) {
        if (!$edit || $val != ($old[$k] ?? null)) {
            $changes[$k] = ["from" => $old[$k] ?? null, "to" => $val];
        }
    }
    foreach (
        [
            "item_model_id" => [
                "SELECT CASE WHEN screen_size IS NOT NULL AND TRIM(screen_size) <> '' THEN CONCAT(model_name, ' (', TRIM(screen_size), ')') ELSE model_name END FROM item_models WHERE id=?",
                "screen_type",
            ],
            "current_location_id" => [
                "SELECT name FROM locations WHERE id=?",
                "current_location",
            ],
        ]
        as $key => $config
    ) {
        if (isset($changes[$key])) {
            foreach (["from", "to"] as $side) {
                $ref = $changes[$key][$side];
                if ($ref) {
                    $nameStmt = $pdo->prepare($config[0]);
                    $nameStmt->execute([$ref]);
                    $changes[$key][$side] =
                        $nameStmt->fetchColumn() ?: "Not recorded";
                }
            }
            $changes[$config[1]] = $changes[$key];
            unset($changes[$key]);
        }
    }
    if ($features !== null) {
        $newFeatures = [];
        if ($features) {
            $fs = $pdo->prepare(
                "SELECT name FROM features WHERE id IN (" .
                    implode(",", array_fill(0, count($features), "?")) .
                    ") ORDER BY name",
            );
            $fs->execute($features);
            $newFeatures = $fs->fetchAll(PDO::FETCH_COLUMN);
        }
        $changes["features"] = [
            "from" => implode(", ", $oldFeatureNames) ?: "None",
            "to" => implode(", ", $newFeatures) ?: "None",
        ];
    }
    screenEvent(
        $pdo,
        $id,
        $edit ? "screen_updated" : "screen_added",
        $edit ? "Screen details updated" : "Screen added",
        ["changes" => $changes],
    );
    inventoryActivity(
        $pdo,
        $edit ? "update" : "create",
        "item_units",
        $id,
        ($edit ? "Updated screen: " : "Added screen: ") .
            $values["asset_tag"] .
            ($values["serial_number"] ? " (S/N: {$values["serial_number"]})" : ""),
    );
    $pdo->commit();
    inventoryReply($edit ? 200 : 201, [
        "success" => true,
        "id" => $id,
        "asset_tag" => $values["asset_tag"],
        "serial_number" => $values["serial_number"],
    ]);
}
$pdo = null;
try {
    $pdo = getDBConnection();
    $method = $_SERVER["REQUEST_METHOD"];
    if ($method === "GET") {
        if (in_array($_GET["action"] ?? "", ["next_asset_tag", "next_serial"], true)) {
            $modelId = inventoryId($_GET["model_id"] ?? null, "screen type");
            $next = nextUnitAssetTag($pdo, $modelId, false);
            inventoryReply(200, array_merge(["success" => true], $next));
        } elseif (isset($_GET["id"])) {
            $stmt = $pdo->prepare(unitSelect() . " WHERE u.id=?");
            $stmt->execute([inventoryId($_GET["id"])]);
            $u = $stmt->fetch();
            if (!$u) {
                throw new InventoryProblem("Screen not found.", 404);
            }
            inventoryReply(200, [
                "success" => true,
                "unit" => attachUnitFeatures($pdo, [$u])[0],
            ]);
        } else {
            $where = [];
            $params = [];
            foreach (
                [
                    "model_id" => "u.item_model_id",
                    "location_id" => "u.current_location_id",
                ]
                as $k => $col
            ) {
                if (!empty($_GET[$k])) {
                    $where[] = "$col=?";
                    $params[] = inventoryId($_GET[$k]);
                }
            }
            if (!empty($_GET["status"])) {
                $where[] = "u.status=?";
                $params[] = inventoryEnum(
                    $_GET["status"],
                    [
                        "in_stock",
                        "on_demo",
                        "deployed",
                        "under_repair",
                        "retired",
                        "sold",
                    ],
                    "status",
                );
            }
            if (($_GET["sold"] ?? "") === "1") {
                $where[] = "s.id IS NOT NULL";
            }
            if (($_GET["open_repairs"] ?? "") === "1") {
                $where[] =
                    "EXISTS (SELECT 1 FROM maintenance_logs r WHERE r.item_unit_id=u.id AND r.repair_status<>'resolved')";
            }
            $search = inventoryText($_GET["search"] ?? "", "search", 150);
            if ($search !== null) {
                $where[] =
                    "(u.serial_number LIKE ? OR u.asset_tag LIKE ? OR m.model_name LIKE ? OR s.customer_name LIKE ? OR s.contact_person LIKE ?)";
                $params = array_merge($params, array_fill(0, 5, "%$search%"));
            }
            $stmt = $pdo->prepare(
                unitSelect() .
                    ($where ? " WHERE " . implode(" AND ", $where) : "") .
                    " ORDER BY u.created_at DESC,u.id DESC",
            );
            $stmt->execute($params);
            inventoryReply(200, [
                "success" => true,
                "units" => attachUnitFeatures($pdo, $stmt->fetchAll()),
            ]);
        }
    } elseif (in_array($method, ["POST", "PUT"], true)) {
        requireRole(["admin", "staff"]);
        saveScreen($pdo, inventoryInput(), $method === "PUT");
    } elseif ($method === "DELETE") {
        requireRole(["admin"]);
        throw new InventoryProblem(
            "Screens are retained for tracking. Set unused screens to Retired instead.",
            409,
        );
    } else {
        throw new InventoryProblem("Method not allowed.", 405);
    }
} catch (Throwable $e) {
    inventoryError($pdo, $e);
}
