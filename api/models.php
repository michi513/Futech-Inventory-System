<?php
// ============================================================
// ITEM MODELS API (fis_db)
// Endpoint: /api/models.php
// Handles: list, get one, create, update, delete
// ============================================================

error_reporting(E_ALL);
ini_set("display_errors", 0);

require_once __DIR__ . "/../includes/db.php";
require_once __DIR__ . "/../includes/auth_check.php";
require_once __DIR__ . "/../includes/serial_generator.php";

header("Content-Type: application/json");

requireLogin();

$pdo = getDBConnection();
$method = $_SERVER["REQUEST_METHOD"];

switch ($method) {
    case "GET":
        if (isset($_GET["id"])) {
            getOneModel($pdo, $_GET["id"]);
        } else {
            listModels($pdo);
        }
        break;

    case "POST":
        requireRole(["admin", "staff"]);
        createModel($pdo);
        break;

    case "PUT":
        requireRole(["admin", "staff"]);
        updateModel($pdo);
        break;

    case "DELETE":
        requireRole(["admin"]);
        deleteModel($pdo);
        break;

    default:
        http_response_code(405);
        echo json_encode([
            "success" => false,
            "error" => "Method not allowed.",
        ]);
}

// ------------------------------------------------------------
function listModels($pdo)
{
    $search = trim($_GET["search"] ?? "");

    $sql = "
        SELECT 
            m.id, m.model_name, m.serial_prefix, m.screen_size, m.screen_displays,
            m.touch_capability, m.orientation, m.indoor_outdoor,
            m.reorder_level, m.notes,
            o.name AS os_name, c.name AS category_name,
            COUNT(u.id) AS total_units,
            SUM(CASE WHEN u.status = 'in_stock' THEN 1 ELSE 0 END) AS in_stock_count,
            SUM(CASE WHEN u.status = 'deployed' THEN 1 ELSE 0 END) AS deployed_count,
            SUM(CASE WHEN u.status = 'under_repair' THEN 1 ELSE 0 END) AS repair_count,
            SUM(CASE WHEN u.status = 'retired' THEN 1 ELSE 0 END) AS retired_count
        FROM item_models m
        LEFT JOIN operating_systems o ON m.os_id = o.id
        LEFT JOIN categories c ON m.category_id = c.id
        LEFT JOIN item_units u ON u.item_model_id = m.id
    ";

    $params = [];
    if ($search !== "") {
        $sql .= " WHERE m.model_name LIKE ? OR o.name LIKE ? OR c.name LIKE ? ";
        $like = "%$search%";
        $params = [$like, $like, $like];
    }

    $sql .= " GROUP BY m.id ORDER BY m.model_name ASC";

    try {
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        $models = $stmt->fetchAll();

        foreach ($models as &$row) {
            $row["resolved_prefix"] = deriveSerialPrefix(
                (string) ($row["model_name"] ?? ""),
                $row["serial_prefix"] ?? null,
            );
        }
        unset($row);

        $statsStmt = $pdo->query("
            SELECT 
                COUNT(*) AS total_units,
                SUM(CASE WHEN status = 'in_stock' THEN 1 ELSE 0 END) AS in_stock,
                SUM(CASE WHEN status = 'deployed' THEN 1 ELSE 0 END) AS deployed,
                SUM(CASE WHEN status = 'under_repair' THEN 1 ELSE 0 END) AS under_repair,
                SUM(CASE WHEN status = 'retired' THEN 1 ELSE 0 END) AS retired
            FROM item_units
        ");
        $stats = $statsStmt->fetch();

        $modelCountStmt = $pdo->query(
            "SELECT COUNT(*) AS total_models FROM item_models",
        );
        $stats["total_models"] = $modelCountStmt->fetch()["total_models"];

        echo json_encode([
            "success" => true,
            "models" => $models,
            "stats" => $stats,
        ]);
    } catch (PDOException $e) {
        http_response_code(500);
        echo json_encode([
            "success" => false,
            "error" =>
                $e->getCode() === "42S22"
                    ? "Database update required. Run migration_codes.sql in your existing database first."
                    : "Failed to load screen types.",
        ]);
    }
}

// ------------------------------------------------------------
function getOneModel($pdo, $id)
{
    $stmt = $pdo->prepare("
        SELECT m.*, o.name AS os_name, c.name AS category_name
        FROM item_models m
        LEFT JOIN operating_systems o ON m.os_id = o.id
        LEFT JOIN categories c ON m.category_id = c.id
        WHERE m.id = ?
    ");
    $stmt->execute([$id]);
    $model = $stmt->fetch();

    if (!$model) {
        http_response_code(404);
        echo json_encode([
            "success" => false,
            "error" => "Screen type not found.",
        ]);
        return;
    }

    $model["resolved_prefix"] = deriveSerialPrefix(
        (string) ($model["model_name"] ?? ""),
        $model["serial_prefix"] ?? null,
    );

    echo json_encode(["success" => true, "model" => $model]);
}

// ------------------------------------------------------------
function createModel($pdo)
{
    $input = json_decode(file_get_contents("php://input"), true);
    if (!is_array($input)) {
        $input = [];
    }

    $modelName = trim((string) ($input["model_name"] ?? ""));

    if ($modelName === "") {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "Screen type is required.",
        ]);
        return;
    }

    try {
        $serialPrefix = normalizeSerialPrefix($input["serial_prefix"] ?? null);
    } catch (InvalidArgumentException $e) {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => $e->getMessage(),
        ]);
        return;
    }

    try {
        $stmt = $pdo->prepare("
            INSERT INTO item_models 
                (model_name, serial_prefix, os_id, category_id, screen_size, screen_displays, 
                 touch_capability, orientation, indoor_outdoor, 
                 reorder_level, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ");
        $stmt->execute([
            $modelName,
            $serialPrefix,
            $input["os_id"] ?? null,
            $input["category_id"] ?? null,
            $input["screen_size"] ?? null,
            $input["screen_displays"] ?? "single",
            $input["touch_capability"] ?? "non_touch",
            $input["orientation"] ?? "landscape",
            $input["indoor_outdoor"] ?? "indoor",
            $input["reorder_level"] ?? 0,
            $input["notes"] ?? null,
        ]);

        $newId = $pdo->lastInsertId();
        logActivity(
            $pdo,
            "create",
            "item_models",
            $newId,
            "Created screen type: $modelName",
        );

        echo json_encode(["success" => true, "id" => $newId]);
    } catch (PDOException $e) {
        if ($e->getCode() === "42S22") {
            http_response_code(500);
            echo json_encode([
                "success" => false,
                "error" =>
                    "Database update required. Run migration_codes.sql in your existing database first.",
            ]);
        } elseif ($e->getCode() === "23000") {
            http_response_code(409);
            echo json_encode([
                "success" => false,
                "error" =>
                    "Invalid screen type reference. Check the selected operating system and category.",
            ]);
        } else {
            http_response_code(500);
            echo json_encode([
                "success" => false,
                "error" => "Failed to create screen type.",
            ]);
        }
    }
}

// ------------------------------------------------------------
function updateModel($pdo)
{
    $input = json_decode(file_get_contents("php://input"), true);
    if (!is_array($input)) {
        $input = [];
    }
    $id = $input["id"] ?? null;
    $modelName = trim((string) ($input["model_name"] ?? ""));

    if (!$id || $modelName === "") {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "Screen type ID and name are required.",
        ]);
        return;
    }

    try {
        $serialPrefix = normalizeSerialPrefix($input["serial_prefix"] ?? null);
    } catch (InvalidArgumentException $e) {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => $e->getMessage(),
        ]);
        return;
    }

    try {
        $stmt = $pdo->prepare("
            UPDATE item_models SET
                model_name = ?, serial_prefix = ?, os_id = ?, category_id = ?,
                screen_size = ?, screen_displays = ?, touch_capability = ?, 
                orientation = ?, indoor_outdoor = ?,
                reorder_level = ?, notes = ?
            WHERE id = ?
        ");
        $stmt->execute([
            $modelName,
            $serialPrefix,
            $input["os_id"] ?? null,
            $input["category_id"] ?? null,
            $input["screen_size"] ?? null,
            $input["screen_displays"] ?? "single",
            $input["touch_capability"] ?? "non_touch",
            $input["orientation"] ?? "landscape",
            $input["indoor_outdoor"] ?? "indoor",
            $input["reorder_level"] ?? 0,
            $input["notes"] ?? null,
            $id,
        ]);

        logActivity(
            $pdo,
            "update",
            "item_models",
            $id,
            "Updated screen type: $modelName",
        );

        echo json_encode(["success" => true]);
    } catch (PDOException $e) {
        if ($e->getCode() === "42S22") {
            http_response_code(500);
            echo json_encode([
                "success" => false,
                "error" =>
                    "Database update required. Run migration_codes.sql in your existing database first.",
            ]);
        } elseif ($e->getCode() === "23000") {
            http_response_code(409);
            echo json_encode([
                "success" => false,
                "error" =>
                    "Invalid screen type reference. Check the selected operating system and category.",
            ]);
        } else {
            http_response_code(500);
            echo json_encode([
                "success" => false,
                "error" => "Failed to update screen type.",
            ]);
        }
    }
}

// ------------------------------------------------------------
function deleteModel($pdo)
{
    $id = $_GET["id"] ?? null;

    if (!$id) {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "Screen type ID is required.",
        ]);
        return;
    }

    $checkStmt = $pdo->prepare(
        "SELECT COUNT(*) AS cnt FROM item_units WHERE item_model_id = ?",
    );
    $checkStmt->execute([$id]);
    if ($checkStmt->fetch()["cnt"] > 0) {
        http_response_code(409);
        echo json_encode([
            "success" => false,
            "error" =>
                "Cannot delete: this screen type has existing units. Remove or reassign them first.",
        ]);
        return;
    }

    $stmt = $pdo->prepare("DELETE FROM item_models WHERE id = ?");
    $stmt->execute([$id]);

    logActivity(
        $pdo,
        "delete",
        "item_models",
        $id,
        "Deleted screen type ID: $id",
    );

    echo json_encode(["success" => true]);
}

// ------------------------------------------------------------
function logActivity($pdo, $actionType, $targetTable, $targetId, $description)
{
    $userId = $_SESSION["user_id"] ?? null;
    $stmt = $pdo->prepare(
        "INSERT INTO activity_logs (user_id, action_type, target_table, target_id, description) 
         VALUES (?, ?, ?, ?, ?)",
    );
    $stmt->execute([
        $userId,
        $actionType,
        $targetTable,
        $targetId,
        $description,
    ]);
}
