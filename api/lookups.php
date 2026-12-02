<?php
// ============================================================
// LOOKUPS API — brands & categories (for dropdowns)
// Endpoint: /api/lookups.php
// ============================================================

error_reporting(E_ALL);
ini_set("display_errors", 0);

require_once __DIR__ . "/../includes/db.php";
require_once __DIR__ . "/../includes/auth_check.php";

header("Content-Type: application/json");

requireLogin();

$pdo = getDBConnection();
$method = $_SERVER["REQUEST_METHOD"];
$type = $_GET["type"] ?? "";

if (
    !in_array($type, [
        "operating_systems",
        "categories",
        "locations",
        "features",
    ])
) {
    http_response_code(400);
    echo json_encode(["success" => false, "error" => "Invalid lookup type."]);
    exit();
}

$table = $type; // matches table names directly

if ($method === "GET") {
    $stmt = $pdo->query("SELECT id, name FROM $table ORDER BY name ASC");
    echo json_encode(["success" => true, "items" => $stmt->fetchAll()]);
} elseif ($method === "POST") {
    requireRole(["admin", "staff"]);
    $input = json_decode(file_get_contents("php://input"), true);
    $name = trim($input["name"] ?? "");

    if ($name === "") {
        http_response_code(400);
        echo json_encode(["success" => false, "error" => "Name is required."]);
        exit();
    }

    try {
        $stmt = $pdo->prepare("INSERT INTO $table (name) VALUES (?)");
        $stmt->execute([$name]);
        echo json_encode([
            "success" => true,
            "id" => $pdo->lastInsertId(),
            "name" => $name,
        ]);
    } catch (PDOException $e) {
        http_response_code(409);
        echo json_encode([
            "success" => false,
            "error" => "This already exists.",
        ]);
    }
} elseif ($method === "PUT") {
    requireRole(["admin", "staff"]);

    if (!in_array($type, ["operating_systems", "categories", "features"])) {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "Use /api/locations.php to edit those.",
        ]);
        exit();
    }

    $input = json_decode(file_get_contents("php://input"), true);
    $id = $input["id"] ?? null;
    $name = trim($input["name"] ?? "");

    if (!$id || $name === "") {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "ID and name are required.",
        ]);
        exit();
    }

    try {
        $stmt = $pdo->prepare("UPDATE $table SET name = ? WHERE id = ?");
        $stmt->execute([$name, $id]);
        echo json_encode(["success" => true]);
    } catch (PDOException $e) {
        http_response_code(409);
        echo json_encode([
            "success" => false,
            "error" => "This name already exists.",
        ]);
    }
} elseif ($method === "DELETE") {
    requireRole(["admin"]);

    if (!in_array($type, ["operating_systems", "categories", "features"])) {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "Use /api/locations.php to delete those.",
        ]);
        exit();
    }

    $id = $_GET["id"] ?? null;
    if (!$id) {
        http_response_code(400);
        echo json_encode(["success" => false, "error" => "ID is required."]);
        exit();
    }

    // Features belong to individual units; OS and category belong to screen types.
    if ($type === "features") {
        $checkStmt = $pdo->prepare(
            "SELECT COUNT(*) AS cnt FROM item_unit_features WHERE feature_id = ?",
        );
    } else {
        $columnMap = [
            "operating_systems" => "os_id",
            "categories" => "category_id",
        ];
        $column = $columnMap[$type];
        $checkStmt = $pdo->prepare(
            "SELECT COUNT(*) AS cnt FROM item_models WHERE $column = ?",
        );
    }
    $checkStmt->execute([$id]);
    if ($checkStmt->fetch()["cnt"] > 0) {
        http_response_code(409);
        echo json_encode([
            "success" => false,
            "error" =>
                "Cannot delete: still assigned to a screen type or unit.",
        ]);
        exit();
    }

    $stmt = $pdo->prepare("DELETE FROM $table WHERE id = ?");
    $stmt->execute([$id]);
    echo json_encode(["success" => true]);
} else {
    http_response_code(405);
    echo json_encode(["success" => false, "error" => "Method not allowed."]);
}
