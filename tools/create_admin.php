<?php
// Command-line only. Never exposed as a browser setup page.
if (PHP_SAPI !== "cli") {
    http_response_code(404);
    exit();
}
require_once __DIR__ . "/../includes/db.php";
$name = trim($argv[1] ?? "");
$email = trim($argv[2] ?? "");
$password = getenv("FUTECH_ADMIN_PASSWORD");
if (
    !$name ||
    strlen($name) > 100 ||
    !filter_var($email, FILTER_VALIDATE_EMAIL) ||
    !$password ||
    strlen($password) < 12
) {
    fwrite(
        STDERR,
        "Provide name and email arguments and set FUTECH_ADMIN_PASSWORD (at least 12 characters).\n",
    );
    exit(1);
}
try {
    $pdo = getDBConnection();
    $stmt = $pdo->prepare(
        "INSERT INTO users (name,email,password_hash,role,status) VALUES (?,?,?,'admin','active')",
    );
    $stmt->execute([$name, $email, password_hash($password, PASSWORD_DEFAULT)]);
    echo "Admin account created.\n";
} catch (Throwable $e) {
    fwrite(
        STDERR,
        "Unable to create account. Check database settings and whether the email already exists.\n",
    );
    exit(1);
}
