<?php

error_reporting(E_ALL);
ini_set("display_errors", 0);

require_once __DIR__ . "/../includes/db.php";
require_once __DIR__ . "/../includes/auth_check.php";

header("Content-Type: application/json");

requireLogin();

$pdo = getDBConnection();
$method = $_SERVER["REQUEST_METHOD"];

switch ($method) {
    case "GET":
        listLocations($pdo);
        break;
    case "POST":
        requireRole(["admin"]);
        createLocation($pdo);
        break;
    case "PUT":
        requireRole(["admin"]);
        updateLocation($pdo);
        break;
    case "DELETE":
        requireRole(["admin"]);
        deleteLocation($pdo);
        break;
    default:
        http_response_code(405);
        echo json_encode([
            "success" => false,
            "error" => "Method not allowed.",
        ]);
}

function listLocations($pdo)
{
    $stmt = $pdo->query("SELECT * FROM locations ORDER BY name ASC");
    echo json_encode(["success" => true, "items" => $stmt->fetchAll()]);
}

function createLocation($pdo)
{
    $input = json_decode(file_get_contents("php://input"), true);
    $name = trim($input["name"] ?? "");

    if ($name === "") {
        http_response_code(400);
        echo json_encode(["success" => false, "error" => "Name is required."]);
        return;
    }

    if (
        strlen($name) > 150 ||
        !in_array(
            $input["type"] ?? "warehouse",
            ["warehouse", "branch", "client_site", "other"],
            true,
        ) ||
        strlen($input["address"] ?? "") > 255
    ) {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "Check the location name, type and address.",
        ]);
        return;
    }
    $stmt = $pdo->prepare(
        "INSERT INTO locations (name, type, address) VALUES (?, ?, ?)",
    );
    $stmt->execute([
        $name,
        $input["type"] ?? "warehouse",
        $input["address"] ?? null,
    ]);

    echo json_encode(["success" => true, "id" => $pdo->lastInsertId()]);
}

function updateLocation($pdo)
{
    $input = json_decode(file_get_contents("php://input"), true);
    $id = $input["id"] ?? null;
    $name = trim($input["name"] ?? "");

    if (!$id || $name === "") {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "ID and name are required.",
        ]);
        return;
    }

    if (
        strlen($name) > 150 ||
        !in_array(
            $input["type"] ?? "warehouse",
            ["warehouse", "branch", "client_site", "other"],
            true,
        ) ||
        strlen($input["address"] ?? "") > 255
    ) {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "Check the location name, type and address.",
        ]);
        return;
    }
    $stmt = $pdo->prepare(
        "UPDATE locations SET name = ?, type = ?, address = ? WHERE id = ?",
    );
    $stmt->execute([
        $name,
        $input["type"] ?? "warehouse",
        $input["address"] ?? null,
        $id,
    ]);

    echo json_encode(["success" => true]);
}

function deleteLocation($pdo)
{
    $id = $_GET["id"] ?? null;
    if (!$id) {
        http_response_code(400);
        echo json_encode(["success" => false, "error" => "ID is required."]);
        return;
    }

    $checkStmt = $pdo->prepare(
        "SELECT COUNT(*) AS cnt FROM item_units WHERE current_location_id = ?",
    );
    $checkStmt->execute([$id]);
    if ($checkStmt->fetch()["cnt"] > 0) {
        http_response_code(409);
        echo json_encode([
            "success" => false,
            "error" =>
                "Cannot delete: units are currently assigned to this location.",
        ]);
        return;
    }

    $partsCheck = $pdo->prepare(
        "SELECT COUNT(*) FROM parts WHERE location_id = ?",
    );
    $partsCheck->execute([$id]);
    if ((int) $partsCheck->fetchColumn() > 0) {
        http_response_code(409);
        echo json_encode([
            "success" => false,
            "error" => "Cannot delete: parts are assigned to this location.",
        ]);
        return;
    }

    $refs = $pdo->prepare(
        "SELECT (SELECT COUNT(*) FROM deployment_logs WHERE from_location_id=? OR to_location_id=?)+(SELECT COUNT(*) FROM screen_sales WHERE installation_location_id=?)+(SELECT COUNT(*) FROM maintenance_logs WHERE repair_location_id=?)",
    );
    $refs->execute([$id, $id, $id, $id]);
    if ((int) $refs->fetchColumn() > 0) {
        http_response_code(409);
        echo json_encode([
            "success" => false,
            "error" =>
                "This location is used in screen history. Keep it for tracking.",
        ]);
        return;
    }
    $stmt = $pdo->prepare("DELETE FROM locations WHERE id = ?");
    $stmt->execute([$id]);
    echo json_encode(["success" => true]);
}
