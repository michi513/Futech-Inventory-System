<?php

$localConfig = __DIR__ . "/config.local.php";
if (is_file($localConfig)) {
    require_once $localConfig;
}

if (!defined("DB_HOST")) {
    define("DB_HOST", getenv("FUTECH_DB_HOST") ?: "localhost");
}
if (!defined("DB_NAME")) {
    define("DB_NAME", getenv("FUTECH_DB_NAME") ?: "fis_db");
}
if (!defined("DB_USER")) {
    define("DB_USER", getenv("FUTECH_DB_USER") ?: "root");
}
if (!defined("DB_PASS")) {
    $envPass = getenv("FUTECH_DB_PASS");
    define("DB_PASS", $envPass !== false ? $envPass : "");
}
if (!defined("DB_CHARSET")) {
    define("DB_CHARSET", getenv("FUTECH_DB_CHARSET") ?: "utf8mb4");
}
if (!defined("DB_TIMEZONE")) {
    define("DB_TIMEZONE", getenv("FUTECH_DB_TIMEZONE") ?: "+08:00");
}

function getDBConnection()
{
    $dsn =
        "mysql:host=" .
        DB_HOST .
        ";dbname=" .
        DB_NAME .
        ";charset=" .
        DB_CHARSET;

    $options = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, // throw exceptions on errors
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, // return rows as associative arrays
        PDO::ATTR_EMULATE_PREPARES => false, // use real prepared statements
    ];

    try {
        $pdo = new PDO($dsn, DB_USER, DB_PASS, $options);
        $tz = preg_match('/^[+-](?:0[0-9]|1[0-4]):[0-5][0-9]$/', DB_TIMEZONE)
            ? DB_TIMEZONE
            : "+08:00";
        $pdo->exec("SET time_zone = '" . $tz . "'");
        return $pdo;
    } catch (PDOException $e) {
        http_response_code(500);
        die(
            json_encode([
                "success" => false,
                "error" =>
                    "Database connection failed. Please check your configuration.",
            ])
        );
    }
}
