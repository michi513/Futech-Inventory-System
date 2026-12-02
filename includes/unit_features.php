<?php
// Many-to-many feature assignments for individual screen units.
function attachUnitFeatures($pdo, array $units)
{
    if (!$units) {
        return [];
    }
    $ids = array_column($units, "id");
    $placeholders = implode(",", array_fill(0, count($ids), "?"));
    $stmt = $pdo->prepare("SELECT uf.item_unit_id, f.id, f.name
        FROM item_unit_features uf JOIN features f ON f.id = uf.feature_id
        WHERE uf.item_unit_id IN ($placeholders) ORDER BY f.name, f.id");
    $stmt->execute($ids);
    $byUnit = [];
    foreach ($stmt->fetchAll() as $feature) {
        $byUnit[$feature["item_unit_id"]][] = [
            "id" => (int) $feature["id"],
            "name" => $feature["name"],
        ];
    }
    foreach ($units as &$unit) {
        $unit["features"] = $byUnit[$unit["id"]] ?? [];
        $unit["feature_ids"] = array_column($unit["features"], "id");
    }
    unset($unit);
    return $units;
}

function validateUnitFeatureIds($pdo, $value)
{
    if (!is_array($value)) {
        throw new InvalidArgumentException("Features must be a list of IDs.");
    }
    $ids = [];
    foreach ($value as $id) {
        if (
            (!is_int($id) && !is_string($id)) ||
            !ctype_digit((string) $id) ||
            (int) $id <= 0
        ) {
            throw new InvalidArgumentException("Invalid feature ID.");
        }
        $ids[] = (int) $id;
    }
    $ids = array_values(array_unique($ids));
    if ($ids) {
        $placeholders = implode(",", array_fill(0, count($ids), "?"));
        $stmt = $pdo->prepare(
            "SELECT COUNT(*) FROM features WHERE id IN ($placeholders)",
        );
        $stmt->execute($ids);
        if ((int) $stmt->fetchColumn() !== count($ids)) {
            throw new InvalidArgumentException(
                "One or more selected features no longer exist.",
            );
        }
    }
    return $ids;
}

function replaceUnitFeatures($pdo, $unitId, array $featureIds)
{
    $stmt = $pdo->prepare(
        "DELETE FROM item_unit_features WHERE item_unit_id = ?",
    );
    $stmt->execute([$unitId]);
    $stmt = $pdo->prepare(
        "INSERT INTO item_unit_features (item_unit_id, feature_id) VALUES (?, ?)",
    );
    foreach ($featureIds as $featureId) {
        $stmt->execute([$unitId, $featureId]);
    }
}
