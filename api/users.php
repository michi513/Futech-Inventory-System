<?php
// ============================================================
// USER MANAGEMENT API
// Endpoint: /api/users.php
// Admin-only: list, create, update, reset password, deactivate/delete
// ============================================================

error_reporting(E_ALL);
ini_set("display_errors", 0);

require_once __DIR__ . "/../includes/db.php";
require_once __DIR__ . "/../includes/auth_check.php";

header("Content-Type: application/json");

requireRole(["admin"]); // this entire endpoint is admin-only

$pdo = getDBConnection();
$method = $_SERVER["REQUEST_METHOD"];
$action = $_GET["action"] ?? "";

switch ($method) {
    case "GET":
        listUsers($pdo);
        break;

    case "POST":
        if ($action === "reset_password") {
            resetPassword($pdo);
        } else {
            createUser($pdo);
        }
        break;

    case "PUT":
        updateUser($pdo);
        break;

    case "DELETE":
        deleteUser($pdo);
        break;

    default:
        http_response_code(405);
        echo json_encode([
            "success" => false,
            "error" => "Method not allowed.",
        ]);
}

// ------------------------------------------------------------
function listUsers($pdo)
{
    $stmt = $pdo->query(
        "SELECT id, name, email, role, status, created_at FROM users ORDER BY name ASC",
    );
    echo json_encode(["success" => true, "users" => $stmt->fetchAll()]);
}

// ------------------------------------------------------------
function createUser($pdo)
{
    $input = json_decode(file_get_contents("php://input"), true);

    $name = trim($input["name"] ?? "");
    $email = trim($input["email"] ?? "");
    $role = $input["role"] ?? "staff";

    if (
        $name === "" ||
        !filter_var($email, FILTER_VALIDATE_EMAIL) ||
        strlen($name) > 100 ||
        strlen($email) > 150
    ) {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "Enter a name and a valid email address.",
        ]);
        return;
    }

    if (!in_array($role, ["admin", "staff", "viewer"])) {
        http_response_code(400);
        echo json_encode(["success" => false, "error" => "Invalid role."]);
        return;
    }

    // Generate a secure random temporary password
    $tempPassword = "Futech-" . bin2hex(random_bytes(5));
    $passwordHash = password_hash($tempPassword, PASSWORD_DEFAULT);

    try {
        $stmt = $pdo->prepare("
            INSERT INTO users (name, email, password_hash, role, status)
            VALUES (?, ?, ?, ?, 'active')
        ");
        $stmt->execute([$name, $email, $passwordHash, $role]);

        $newId = $pdo->lastInsertId();
        logActivity(
            $pdo,
            "create",
            "users",
            $newId,
            "Created user: $name ($role)",
        );

        // Return the temp password ONCE — admin must relay it to the new user
        echo json_encode([
            "success" => true,
            "id" => $newId,
            "temp_password" => $tempPassword,
        ]);
    } catch (PDOException $e) {
        if ($e->getCode() === "23000") {
            http_response_code(409);
            echo json_encode([
                "success" => false,
                "error" => "A user with this email already exists.",
            ]);
        } else {
            http_response_code(500);
            echo json_encode([
                "success" => false,
                "error" => "Failed to create user.",
            ]);
        }
    }
}

// ------------------------------------------------------------
function updateUser($pdo)
{
    $input = json_decode(file_get_contents("php://input"), true);
    $id = $input["id"] ?? null;
    $name = trim($input["name"] ?? "");
    $email = trim($input["email"] ?? "");
    $role = $input["role"] ?? "staff";
    $status = $input["status"] ?? "active";

    if (
        !$id ||
        $name === "" ||
        !filter_var($email, FILTER_VALIDATE_EMAIL) ||
        strlen($name) > 100 ||
        strlen($email) > 150
    ) {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "Enter a user ID, name, and valid email address.",
        ]);
        return;
    }

    if (
        !in_array($role, ["admin", "staff", "viewer"], true) ||
        !in_array($status, ["active", "inactive"], true)
    ) {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "Invalid role or account status.",
        ]);
        return;
    }

    // Prevent an admin from locking themselves out by deactivating/demoting their own account
    if (
        (int) $id === (int) $_SESSION["user_id"] &&
        ($status !== "active" || $role !== "admin")
    ) {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "You cannot deactivate or demote your own account.",
        ]);
        return;
    }

    try {
        $stmt = $pdo->prepare(
            "UPDATE users SET name = ?, email = ?, role = ?, status = ? WHERE id = ?",
        );
        $stmt->execute([$name, $email, $role, $status, $id]);

        logActivity($pdo, "update", "users", $id, "Updated user: $name");

        echo json_encode(["success" => true]);
    } catch (PDOException $e) {
        if ($e->getCode() === "23000") {
            http_response_code(409);
            echo json_encode([
                "success" => false,
                "error" => "A user with this email already exists.",
            ]);
        } else {
            http_response_code(500);
            echo json_encode([
                "success" => false,
                "error" => "Failed to update user.",
            ]);
        }
    }
}

// ------------------------------------------------------------
// Reset a user's password — generates a new temp password
// ------------------------------------------------------------
function resetPassword($pdo)
{
    $input = json_decode(file_get_contents("php://input"), true);
    $id = $input["id"] ?? null;

    if (!$id) {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "User ID is required.",
        ]);
        return;
    }

    $tempPassword = "Futech-" . bin2hex(random_bytes(5));
    $passwordHash = password_hash($tempPassword, PASSWORD_DEFAULT);

    $stmt = $pdo->prepare("UPDATE users SET password_hash = ? WHERE id = ?");
    $stmt->execute([$passwordHash, $id]);

    logActivity(
        $pdo,
        "update",
        "users",
        $id,
        "Reset password for user ID: $id",
    );

    echo json_encode(["success" => true, "temp_password" => $tempPassword]);
}

// ------------------------------------------------------------
function deleteUser($pdo)
{
    $id = $_GET["id"] ?? null;

    if (!$id) {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "User ID is required.",
        ]);
        return;
    }

    if ((int) $id === (int) $_SESSION["user_id"]) {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "You cannot delete your own account.",
        ]);
        return;
    }

    $stmt = $pdo->prepare("DELETE FROM users WHERE id = ?");
    $stmt->execute([$id]);

    logActivity($pdo, "delete", "users", $id, "Deleted user ID: $id");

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
