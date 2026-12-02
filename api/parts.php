<?php
// Parts Available: catalogue, opening stock, manual stock in/out, and history.
error_reporting(E_ALL);
ini_set("display_errors", 0);
require_once __DIR__ . "/../includes/db.php";
require_once __DIR__ . "/../includes/auth_check.php";
header("Content-Type: application/json");
header("Cache-Control: no-store");
requireLogin();

class PartsProblem extends RuntimeException {}
function partsReply($status, array $body)
{
    http_response_code($status);
    echo json_encode($body);
}
function partInteger($value, $label, $minimum = 0, $maximum = 2147483647)
{
    if (
        (!is_int($value) && !is_string($value)) ||
        !ctype_digit((string) $value)
    ) {
        throw new PartsProblem("$label must be a whole number.", 400);
    }
    if (
        strlen((string) $value) > 10 ||
        (float) $value < $minimum ||
        (float) $value > $maximum
    ) {
        throw new PartsProblem("$label is outside the allowed range.", 400);
    }
    return (int) $value;
}
function partText($value, $label, $maxLength, $required = false)
{
    if (!is_string($value)) {
        throw new PartsProblem("Invalid $label.", 400);
    }
    $value = trim($value);
    $length = function_exists("mb_strlen")
        ? mb_strlen($value, "UTF-8")
        : strlen($value);
    if (($required && $value === "") || $length > $maxLength) {
        throw new PartsProblem(
            "$label is required and must fit within $maxLength characters.",
            400,
        );
    }
    return $value;
}
function partLocation($pdo, $value)
{
    if ($value === null || $value === "") {
        return null;
    }
    $id = partInteger($value, "Location", 1);
    $stmt = $pdo->prepare("SELECT id FROM locations WHERE id = ?");
    $stmt->execute([$id]);
    if (!$stmt->fetch()) {
        throw new PartsProblem("The selected location no longer exists.", 400);
    }
    return $id;
}
function partSelect()
{
    return 'SELECT p.id, p.part_name, p.location_id, p.quantity, p.notes, p.created_at, p.updated_at,
        l.name AS location_name FROM parts p LEFT JOIN locations l ON l.id = p.location_id';
}
function partActivity($pdo, $action, $table, $id, $description)
{
    $stmt = $pdo->prepare(
        "INSERT INTO activity_logs (user_id, action_type, target_table, target_id, description) VALUES (?, ?, ?, ?, ?)",
    );
    $stmt->execute([$_SESSION["user_id"], $action, $table, $id, $description]);
}
function partMovementRecord(
    $pdo,
    $partId,
    $type,
    $quantity,
    $before,
    $after,
    $reason,
    $requestKey = null,
) {
    $stmt = $pdo->prepare('INSERT INTO part_stock_movements
        (part_id, movement_type, quantity, balance_before, balance_after, reason, performed_by, performed_by_name, request_key)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $stmt->execute([
        $partId,
        $type,
        $quantity,
        $before,
        $after,
        $reason,
        $_SESSION["user_id"],
        $_SESSION["user_name"],
        $requestKey,
    ]);
    return $pdo->lastInsertId();
}
function listParts($pdo)
{
    $search = partText($_GET["search"] ?? "", "Search", 150);
    $status = $_GET["status"] ?? "";
    if (!in_array($status, ["", "available", "empty"], true)) {
        throw new PartsProblem("Invalid stock filter.", 400);
    }
    $location = $_GET["location_id"] ?? "";
    $where = [];
    $params = [];
    if ($search !== "") {
        $where[] = "(p.part_name LIKE ? OR p.notes LIKE ? OR l.name LIKE ?)";
        $params = ["%$search%", "%$search%", "%$search%"];
    }
    if ($location === "unassigned") {
        $where[] = "p.location_id IS NULL";
    } elseif ($location !== "") {
        $where[] = "p.location_id = ?";
        $params[] = partInteger($location, "Location", 1);
    }
    if ($status === "available") {
        $where[] = "p.quantity > 0";
    }
    if ($status === "empty") {
        $where[] = "p.quantity = 0";
    }
    $clause = $where ? " WHERE " . implode(" AND ", $where) : "";
    $stmt = $pdo->prepare(
        "SELECT COUNT(*) FROM parts p LEFT JOIN locations l ON l.id = p.location_id" .
            $clause,
    );
    $stmt->execute($params);
    $total = (int) $stmt->fetchColumn();
    $perPage = 25;
    $pages = max(1, (int) ceil($total / $perPage));
    $page = min(
        $pages,
        partInteger($_GET["page"] ?? "1", "Page", 1, 100000000),
    );
    $offset = ($page - 1) * $perPage;
    $stmt = $pdo->prepare(
        partSelect() .
            $clause .
            " ORDER BY p.part_name, p.id LIMIT $perPage OFFSET $offset",
    );
    $stmt->execute($params);
    $parts = $stmt->fetchAll();
    $stats = $pdo
        ->query(
            'SELECT COUNT(*) AS entries, COALESCE(SUM(quantity), 0) AS available,
        COALESCE(SUM(quantity = 0), 0) AS empty FROM parts',
        )
        ->fetch();
    partsReply(200, [
        "success" => true,
        "parts" => $parts,
        "total" => $total,
        "page" => $page,
        "total_pages" => $pages,
        "stats" => $stats,
    ]);
}
function getPartHistory($pdo)
{
    $id = partInteger($_GET["part_id"] ?? "", "Part ID", 1);
    $stmt = $pdo->prepare("SELECT id FROM parts WHERE id = ?");
    $stmt->execute([$id]);
    if (!$stmt->fetch()) {
        throw new PartsProblem("Part not found.", 404);
    }
    $stmt = $pdo->prepare(
        "SELECT COUNT(*) FROM part_stock_movements WHERE part_id = ?",
    );
    $stmt->execute([$id]);
    $total = (int) $stmt->fetchColumn();
    $pages = max(1, (int) ceil($total / 25));
    $page = min(
        $pages,
        partInteger($_GET["page"] ?? "1", "Page", 1, 100000000),
    );
    $offset = ($page - 1) * 25;
    $stmt = $pdo->prepare("SELECT id, movement_type, quantity, balance_before, balance_after, reason,performed_by_name, created_at FROM part_stock_movements
        WHERE part_id = ? ORDER BY id DESC LIMIT 25 OFFSET $offset");
    $stmt->execute([$id]);
    partsReply(200, [
        "success" => true,
        "movements" => $stmt->fetchAll(),
        "page" => $page,
        "total_pages" => $pages,
    ]);
}
function createPart($pdo, $input)
{
    $name = partText($input["part_name"] ?? "", "Part name", 150, true);
    $notes = partText($input["notes"] ?? "", "Notes", 5000);
    $location = partLocation($pdo, $input["location_id"] ?? null);
    $quantity = partInteger(
        $input["initial_quantity"] ?? 0,
        "Opening quantity",
    );
    $pdo->beginTransaction();
    $stmt = $pdo->prepare(
        "INSERT INTO parts (part_name, location_id, quantity, notes) VALUES (?, ?, ?, ?)",
    );
    $stmt->execute([$name, $location, $quantity, $notes ?: null]);
    $id = $pdo->lastInsertId();
    if ($quantity > 0) {
        partMovementRecord(
            $pdo,
            $id,
            "opening",
            $quantity,
            0,
            $quantity,
            "Opening stock",
        );
    }
    partActivity(
        $pdo,
        "create",
        "parts",
        $id,
        "Added part: $name, opening stock: $quantity",
    );
    $pdo->commit();
    partsReply(201, ["success" => true, "id" => (int) $id]);
}
function updatePart($pdo, $input)
{
    $id = partInteger($input["id"] ?? "", "Part ID", 1);
    $name = partText($input["part_name"] ?? "", "Part name", 150, true);
    $notes = partText($input["notes"] ?? "", "Notes", 5000);
    $location = partLocation($pdo, $input["location_id"] ?? null);
    $pdo->beginTransaction();
    $stmt = $pdo->prepare(
        "SELECT id, location_id, quantity FROM parts WHERE id = ? FOR UPDATE",
    );
    $stmt->execute([$id]);
    $part = $stmt->fetch();
    if (!$part) {
        throw new PartsProblem("Part not found.", 404);
    }
    if ($part["location_id"] != $location && (int) $part["quantity"] > 0) {
        throw new PartsProblem(
            "Issue the remaining stock before changing location, then receive it at the new location.",
            409,
        );
    }
    $stmt = $pdo->prepare(
        "UPDATE parts SET part_name = ?, location_id = ?, notes = ? WHERE id = ?",
    );
    $stmt->execute([$name, $location, $notes ?: null, $id]);
    partActivity($pdo, "update", "parts", $id, "Updated part: $name");
    $pdo->commit();
    partsReply(200, ["success" => true]);
}
function movePartStock($pdo, $input)
{
    $id = partInteger($input["part_id"] ?? "", "Part ID", 1);
    $type = $input["movement_type"] ?? "";
    if (!in_array($type, ["in", "out"], true)) {
        throw new PartsProblem("Choose Stock In or Stock Out.", 400);
    }
    $quantity = partInteger($input["quantity"] ?? "", "Quantity", 1);
    $reason = partText($input["reason"] ?? "", "Reason", 255, true);
    $key = partText($input["request_key"] ?? "", "Request key", 64, true);
    if (!preg_match('/^[A-Za-z0-9_-]{16,64}$/', $key)) {
        throw new PartsProblem("Invalid stock request key.", 400);
    }
    $pdo->beginTransaction();
    // Serialize changes to this part so concurrent issues cannot oversell stock.
    $stmt = $pdo->prepare(
        "SELECT id, part_name, quantity FROM parts WHERE id = ? FOR UPDATE",
    );
    $stmt->execute([$id]);
    $part = $stmt->fetch();
    if (!$part) {
        throw new PartsProblem("Part not found.", 404);
    }
    // A retried request must not receive/issue the same quantity twice.
    $stmt = $pdo->prepare('SELECT id, part_id, movement_type, quantity, reason, performed_by, balance_after
        FROM part_stock_movements WHERE request_key = ?');
    $stmt->execute([$key]);
    $previous = $stmt->fetch();
    if ($previous) {
        if (
            (int) $previous["part_id"] !== $id ||
            $previous["movement_type"] !== $type ||
            (int) $previous["quantity"] !== $quantity ||
            $previous["reason"] !== $reason ||
            (int) $previous["performed_by"] !== (int) $_SESSION["user_id"]
        ) {
            throw new PartsProblem(
                "This stock request was already used. Refresh the list and open a new stock action.",
                409,
            );
        }
        $pdo->commit();
        partsReply(200, [
            "success" => true,
            "replayed" => true,
            "quantity" => (int) $part["quantity"],
        ]);
        return;
    }
    $before = (int) $part["quantity"];
    if ($type === "out" && $quantity > $before) {
        throw new PartsProblem(
            "Only $before pieces are available. Refresh stock and try again.",
            409,
        );
    }
    $after = $type === "in" ? $before + $quantity : $before - $quantity;
    if ($after > 2147483647) {
        throw new PartsProblem(
            "The resulting stock quantity is too large.",
            400,
        );
    }
    $stmt = $pdo->prepare("UPDATE parts SET quantity = ? WHERE id = ?");
    $stmt->execute([$after, $id]);
    $movementId = partMovementRecord(
        $pdo,
        $id,
        $type,
        $quantity,
        $before,
        $after,
        $reason,
        $key,
    );
    partActivity(
        $pdo,
        "update",
        "parts",
        $id,
        "Stock $type: {$part["part_name"]}, $quantity pieces ($before to $after). Reason: $reason",
    );
    $pdo->commit();
    partsReply(200, [
        "success" => true,
        "movement_id" => (int) $movementId,
        "quantity" => $after,
    ]);
}

$pdo = null;
try {
    $pdo = getDBConnection();
    if (empty($_SESSION["parts_csrf_token"])) {
        $_SESSION["parts_csrf_token"] = bin2hex(random_bytes(32));
    }
    $method = $_SERVER["REQUEST_METHOD"];
    $action = $_GET["action"] ?? "";
    if ($method === "GET") {
        if ($action === "meta") {
            partsReply(200, [
                "success" => true,
                "csrf_token" => $_SESSION["parts_csrf_token"],
                "locations" => $pdo
                    ->query("SELECT id, name FROM locations ORDER BY name")
                    ->fetchAll(),
            ]);
        } elseif ($action === "history") {
            getPartHistory($pdo);
        } elseif (isset($_GET["id"])) {
            $stmt = $pdo->prepare(partSelect() . " WHERE p.id = ?");
            $stmt->execute([partInteger($_GET["id"], "Part ID", 1)]);
            $part = $stmt->fetch();
            if (!$part) {
                throw new PartsProblem("Part not found.", 404);
            }
            partsReply(200, ["success" => true, "part" => $part]);
        } else {
            listParts($pdo);
        }
    } elseif (in_array($method, ["POST", "PUT"], true)) {
        requireRole(["admin", "staff"]);
        $token = $_SERVER["HTTP_X_CSRF_TOKEN"] ?? "";
        if (
            !is_string($token) ||
            !hash_equals($_SESSION["parts_csrf_token"], $token)
        ) {
            throw new PartsProblem(
                "Your session changed. Refresh the page and try again.",
                403,
            );
        }
        $input = json_decode(file_get_contents("php://input"), true);
        if (!is_array($input)) {
            throw new PartsProblem("Invalid request body.", 400);
        }
        if ($method === "PUT") {
            updatePart($pdo, $input);
        } elseif ($action === "movement") {
            movePartStock($pdo, $input);
        } elseif ($action === "") {
            createPart($pdo, $input);
        } else {
            throw new PartsProblem("Unknown action.", 404);
        }
    } else {
        header("Allow: GET, POST, PUT");
        throw new PartsProblem("Method not allowed.", 405);
    }
} catch (PartsProblem $e) {
    if ($pdo && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    partsReply($e->getCode(), [
        "success" => false,
        "error" => $e->getMessage(),
    ]);
} catch (PDOException $e) {
    if ($pdo && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    $duplicate = $e->getCode() === "23000";
    $missingTable = $e->getCode() === "42S02";
    partsReply($duplicate ? 409 : 500, [
        "success" => false,
        "error" => $duplicate
            ? "A part with this name already exists at that location, or a selected record is invalid."
            : ($missingTable
                ? "Parts tables are missing. Run migration_parts.sql in fis_db first."
                : "Unable to save or load parts. Please try again."),
    ]);
} catch (Throwable $e) {
    if ($pdo && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    partsReply(500, [
        "success" => false,
        "error" => "Unable to process this parts request.",
    ]);
}
