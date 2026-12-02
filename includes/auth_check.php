<?php
require_once __DIR__ . "/db.php";
date_default_timezone_set("Asia/Manila");
header("Cache-Control: no-store");
if (session_status() === PHP_SESSION_NONE) {
    session_start();
}

function endInvalidSession()
{
    $_SESSION = [];
    session_destroy();
    http_response_code(401);
    header("Content-Type: application/json");
    header("Cache-Control: no-store");
    exit(
        json_encode([
            "success" => false,
            "error" =>
                "Please log in again. Your account or session has changed.",
        ])
    );
}
function requireLogin()
{
    static $checked = false;
    if ($checked) {
        return;
    }
    if (empty($_SESSION["user_id"]) || empty($_SESSION["auth_password_hash"])) {
        endInvalidSession();
    }
    $pdo = getDBConnection();
    $stmt = $pdo->prepare(
        "SELECT id, name, email, role, status, password_hash FROM users WHERE id = ?",
    );
    $stmt->execute([$_SESSION["user_id"]]);
    $user = $stmt->fetch();
    if (
        !$user ||
        $user["status"] !== "active" ||
        !hash_equals($user["password_hash"], $_SESSION["auth_password_hash"])
    ) {
        endInvalidSession();
    }
    $_SESSION["user_name"] = $user["name"];
    $_SESSION["user_email"] = $user["email"];
    $_SESSION["user_role"] = $user["role"];
    if (empty($_SESSION["app_csrf"])) {
        $_SESSION["app_csrf"] = bin2hex(random_bytes(32));
    }
    $checked = true;
}
function requireRole(array $allowedRoles)
{
    requireLogin();
    requireWriteToken();
    if (!in_array($_SESSION["user_role"], $allowedRoles, true)) {
        http_response_code(403);
        header("Content-Type: application/json");
        exit(
            json_encode([
                "success" => false,
                "error" => "You do not have permission to do this.",
            ])
        );
    }
}
function currentUser()
{
    if (empty($_SESSION["user_id"])) {
        return null;
    }
    requireLogin();
    return [
        "id" => $_SESSION["user_id"],
        "name" => $_SESSION["user_name"],
        "email" => $_SESSION["user_email"],
        "role" => $_SESSION["user_role"],
    ];
}

function requireWriteToken()
{
    if (in_array($_SERVER["REQUEST_METHOD"] ?? "GET", ["GET", "HEAD"], true)) {
        return;
    }
    $token = $_SERVER["HTTP_X_FUTECH_CSRF"] ?? "";
    if (
        !is_string($token) ||
        empty($_SESSION["app_csrf"]) ||
        !hash_equals($_SESSION["app_csrf"], $token)
    ) {
        http_response_code(403);
        header("Content-Type: application/json");
        exit(
            json_encode([
                "success" => false,
                "error" =>
                    "Your session changed. Refresh the page and try again.",
            ])
        );
    }
}
