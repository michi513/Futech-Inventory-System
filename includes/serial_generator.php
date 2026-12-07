<?php
// Shared serial prefix normalization, derivation, and sequential serial generation.
require_once __DIR__ . "/inventory_helpers.php";

function normalizeSerialPrefix($value): ?string
{
    if ($value === null) {
        return null;
    }
    if (!is_string($value)) {
        throw new InvalidArgumentException(
            "Serial prefix must contain only letters and numbers (1 to 16 characters).",
        );
    }
    $trimmed = trim($value);
    if ($trimmed === "") {
        return null;
    }
    if (!preg_match('/^[A-Za-z0-9]{1,16}$/', $trimmed)) {
        throw new InvalidArgumentException(
            "Serial prefix must contain only letters and numbers (1 to 16 characters).",
        );
    }
    return strtoupper($trimmed);
}

function deriveSerialPrefix(
    string $modelName,
    ?string $customPrefix = null,
): string {
    if ($customPrefix !== null && trim($customPrefix) !== "") {
        return normalizeSerialPrefix($customPrefix);
    }
    $words = preg_split(
        '/[^A-Za-z0-9]+/',
        strtoupper(trim($modelName)),
        -1,
        PREG_SPLIT_NO_EMPTY,
    );
    if (!is_array($words) || count($words) === 0) {
        return "SCR";
    }
    if (count($words) >= 2) {
        $prefix = "";
        foreach (array_slice($words, 0, 4) as $word) {
            $prefix .= substr($word, 0, 1);
        }
        return $prefix !== "" ? $prefix : "SCR";
    }
    $single = substr($words[0], 0, 4);
    return $single !== "" ? $single : "SCR";
}

function nextUnitSerial(
    PDO $pdo,
    int $modelId,
    bool $lockModel = false,
    ?int $year = null,
): array {
    $lockClause = $lockModel ? " FOR UPDATE" : "";
    try {
        $stmt = $pdo->prepare(
            "SELECT id, model_name, serial_prefix FROM item_models WHERE id = ?" .
                $lockClause,
        );
        $stmt->execute([$modelId]);
        $model = $stmt->fetch(PDO::FETCH_ASSOC);
    } catch (PDOException $e) {
        if ($e->getCode() === "42S22") {
            throw new InventoryProblem(
                "Database update required. Run migration_codes.sql in your existing database first.",
                500,
            );
        }
        throw $e;
    }

    if (!$model) {
        throw new InventoryProblem(
            "The selected screen type no longer exists.",
            400,
        );
    }

    $prefix = deriveSerialPrefix(
        (string) $model["model_name"],
        $model["serial_prefix"],
    );
    $year = $year ?? (int) date("Y");

    $likePattern = $prefix . "-" . $year . "-%";
    $unitStmt = $pdo->prepare(
        "SELECT serial_number FROM item_units WHERE serial_number LIKE ?" .
            $lockClause,
    );
    $unitStmt->execute([$likePattern]);
    $existingSerials = $unitStmt->fetchAll(PDO::FETCH_COLUMN);

    $pattern = "/^" . preg_quote($prefix, "/") . "-" . $year . '-(\d+)$/i';
    $maxSeq = 0;
    foreach ($existingSerials as $existing) {
        if (is_string($existing) && preg_match($pattern, $existing, $matches)) {
            $seq = (int) $matches[1];
            if ($seq > $maxSeq) {
                $maxSeq = $seq;
            }
        }
    }

    $next = $maxSeq + 1;
    $serial = sprintf("%s-%04d-%04d", $prefix, $year, $next);

    return [
        "serial_number" => $serial,
        "prefix" => $prefix,
        "year" => $year,
        "sequence" => $next,
    ];
}

function nextUnitAssetTag(
    PDO $pdo,
    int $modelId,
    bool $lockModel = false,
    ?int $year = null,
): array {
    $lockClause = $lockModel ? " FOR UPDATE" : "";
    try {
        $stmt = $pdo->prepare(
            "SELECT id, model_name, serial_prefix FROM item_models WHERE id = ?" .
                $lockClause,
        );
        $stmt->execute([$modelId]);
        $model = $stmt->fetch(PDO::FETCH_ASSOC);
    } catch (PDOException $e) {
        if ($e->getCode() === "42S22") {
            throw new InventoryProblem(
                "Database update required. Run migration_codes.sql in your existing database first.",
                500,
            );
        }
        throw $e;
    }

    if (!$model) {
        throw new InventoryProblem(
            "The selected screen type no longer exists.",
            400,
        );
    }

    $prefix = deriveSerialPrefix(
        (string) $model["model_name"],
        $model["serial_prefix"],
    );
    $year = $year ?? (int) date("Y");

    $likePattern = $prefix . "-" . $year . "-%";
    $unitStmt = $pdo->prepare(
        "SELECT asset_tag FROM item_units WHERE asset_tag LIKE ?" .
            $lockClause,
    );
    $unitStmt->execute([$likePattern]);
    $existingTags = $unitStmt->fetchAll(PDO::FETCH_COLUMN);

    $pattern = "/^" . preg_quote($prefix, "/") . "-" . $year . '-(\d+)$/i';
    $maxSeq = 0;
    foreach ($existingTags as $existing) {
        if (is_string($existing) && preg_match($pattern, $existing, $matches)) {
            $seq = (int) $matches[1];
            if ($seq > $maxSeq) {
                $maxSeq = $seq;
            }
        }
    }

    $next = $maxSeq + 1;
    $assetTag = sprintf("%s-%04d-%04d", $prefix, $year, $next);

    return [
        "asset_tag" => $assetTag,
        "prefix" => $prefix,
        "year" => $year,
        "sequence" => $next,
    ];
}
