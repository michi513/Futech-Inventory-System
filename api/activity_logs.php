<?php
// ============================================================
// ACTIVITY LOG API
// Endpoint: /api/activity_logs.php
// Admin-only, read-only: list with filters (user, action type, date range)
// ============================================================

error_reporting(E_ALL);
ini_set("display_errors", 0);

require_once __DIR__ . "/../includes/db.php";
require_once __DIR__ . "/../includes/auth_check.php";

header("Content-Type: application/json");

requireRole(["admin"]); // activity log is sensitive — admin-only

$pdo = getDBConnection();

if ($_SERVER["REQUEST_METHOD"] !== "GET") {
    http_response_code(405);
    echo json_encode(["success" => false, "error" => "Method not allowed."]);
    exit();
}

$userId = $_GET["user_id"] ?? "";
$actionType = $_GET["action_type"] ?? "";
$dateFrom = $_GET["date_from"] ?? "";
$dateTo = $_GET["date_to"] ?? "";
$page = max(1, (int) ($_GET["page"] ?? 1));
$perPage = 50;
$offset = ($page - 1) * $perPage;

$where = [];
$params = [];

if ($userId !== "") {
    $where[] = "al.user_id = ?";
    $params[] = $userId;
}
if ($actionType !== "") {
    $where[] = "al.action_type = ?";
    $params[] = $actionType;
}
if ($dateFrom !== "") {
    $where[] = "al.created_at >= ?";
    $params[] = $dateFrom . " 00:00:00";
}
if ($dateTo !== "") {
    $where[] = "al.created_at <= ?";
    $params[] = $dateTo . " 23:59:59";
}

$whereClause = count($where) > 0 ? "WHERE " . implode(" AND ", $where) : "";

// Total count for pagination
$countStmt = $pdo->prepare(
    "SELECT COUNT(*) AS cnt FROM activity_logs al $whereClause",
);
$countStmt->execute($params);
$total = $countStmt->fetch()["cnt"];

// Actual page of results
$sql = "
    SELECT al.*, u.name AS user_name
    FROM activity_logs al
    LEFT JOIN users u ON al.user_id = u.id
    $whereClause
    ORDER BY al.created_at DESC
    LIMIT $perPage OFFSET $offset
";
$stmt = $pdo->prepare($sql);
$stmt->execute($params);
$logs = $stmt->fetchAll();

echo json_encode([
    "success" => true,
    "logs" => $logs,
    "total" => (int) $total,
    "page" => $page,
    "per_page" => $perPage,
    "total_pages" => (int) ceil($total / $perPage),
]);
