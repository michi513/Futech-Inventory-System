<?php

error_reporting(E_ALL);
ini_set("display_errors", 0);

require_once __DIR__ . "/../includes/db.php";
require_once __DIR__ . "/../includes/auth_check.php";

header("Content-Type: application/json");
header("Cache-Control: no-store");

$method = $_SERVER["REQUEST_METHOD"];

$action = $_GET["action"] ?? "";

if ($method === "POST" && $action === "login") {
    handleLogin();
} elseif ($method === "POST" && $action === "logout") {
    handleLogout();
} elseif ($method === "GET" && $action === "me") {
    handleMe();
} else {
    http_response_code(404);
    echo json_encode(["success" => false, "error" => "Unknown action."]);
}

// ------------------------------------------------------------
function handleLogin()
{
    $input = json_decode(file_get_contents("php://input"), true);

    $email = trim($input["email"] ?? "");
    $password = $input["password"] ?? "";

    if ($email === "" || $password === "") {
        http_response_code(400);
        echo json_encode([
            "success" => false,
            "error" => "Email and password are required.",
        ]);
        return;
    }

    $pdo = getDBConnection();
    $stmt = $pdo->prepare(
        "SELECT id, name, email, password_hash, role, status FROM users WHERE email = ?",
    );
    $stmt->execute([$email]);
    $user = $stmt->fetch();

    // Same generic error whether the email doesn't exist or the password is wrong —
    // this avoids revealing which emails are registered.
    if (!$user || !password_verify($password, $user["password_hash"])) {
        http_response_code(401);
        echo json_encode([
            "success" => false,
            "error" => "Invalid email or password.",
        ]);
        return;
    }

    if ($user["status"] !== "active") {
        http_response_code(403);
        echo json_encode([
            "success" => false,
            "error" => "This account has been deactivated.",
        ]);
        return;
    }

    // Regenerate session ID on login to prevent session fixation attacks
    session_regenerate_id(true);

    $_SESSION["app_csrf"] = bin2hex(random_bytes(32));
    $_SESSION["auth_password_hash"] = $user["password_hash"];
    $_SESSION["user_id"] = $user["id"];
    $_SESSION["user_name"] = $user["name"];
    $_SESSION["user_email"] = $user["email"];
    $_SESSION["user_role"] = $user["role"];

    logActivity(
        $pdo,
        $user["id"],
        "login",
        "users",
        $user["id"],
        "User logged in",
    );

    echo json_encode([
        "success" => true,
        "csrf_token" => $_SESSION["app_csrf"],
        "user" => [
            "id" => $user["id"],
            "name" => $user["name"],
            "email" => $user["email"],
            "role" => $user["role"],
        ],
    ]);
}

// ------------------------------------------------------------
function handleLogout()
{
    requireLogin();
    requireWriteToken();

    $pdo = getDBConnection();
    logActivity(
        $pdo,
        $_SESSION["user_id"],
        "logout",
        "users",
        $_SESSION["user_id"],
        "User logged out",
    );

    $_SESSION = [];
    session_destroy();

    echo json_encode(["success" => true]);
}

// ------------------------------------------------------------
function handleMe()
{
    $user = currentUser();
    if (!$user) {
        http_response_code(401);
        echo json_encode(["success" => false, "error" => "Not logged in."]);
        return;
    }
    echo json_encode([
        "success" => true,
        "user" => $user,
        "csrf_token" => $_SESSION["app_csrf"],
    ]);
}

// ------------------------------------------------------------
function logActivity(
    $pdo,
    $userId,
    $actionType,
    $targetTable,
    $targetId,
    $description,
) {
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
