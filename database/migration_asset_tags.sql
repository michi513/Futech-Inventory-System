-- FuTECH Inventory System: Automated Asset Tags, Optional Serial Numbers, & Hardware Specs
-- Safe, idempotent MySQL/MariaDB migration for existing installations.

SET @fis_ddl = (
  SELECT IF(
    COUNT(*) > 0,
    'ALTER TABLE `item_units` MODIFY COLUMN `serial_number` VARCHAR(100) NULL DEFAULT NULL',
    'SELECT 1'
  )
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'item_units'
    AND COLUMN_NAME = 'serial_number'
    AND IS_NULLABLE = 'NO'
);
PREPARE fis_stmt FROM @fis_ddl;
EXECUTE fis_stmt;
DEALLOCATE PREPARE fis_stmt;

UPDATE `item_units`
SET `asset_tag` = TRIM(`serial_number`),
    `serial_number` = NULL
WHERE (`asset_tag` IS NULL OR TRIM(`asset_tag`) = '')
  AND `serial_number` IS NOT NULL
  AND TRIM(`serial_number`) <> '';

UPDATE `item_units`
SET `serial_number` = NULL
WHERE `serial_number` IS NOT NULL AND TRIM(`serial_number`) = '';

SET @fis_ddl = (
  SELECT IF(
    COUNT(*) > 0,
    'ALTER TABLE `item_units` MODIFY COLUMN `asset_tag` VARCHAR(100) NOT NULL',
    'SELECT 1'
  )
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'item_units'
    AND COLUMN_NAME = 'asset_tag'
    AND IS_NULLABLE = 'YES'
);
PREPARE fis_stmt FROM @fis_ddl;
EXECUTE fis_stmt;
DEALLOCATE PREPARE fis_stmt;

SET @fis_ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `item_units` ADD COLUMN `processor` VARCHAR(150) NULL DEFAULT NULL AFTER `color`', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'item_units' AND COLUMN_NAME = 'processor');
PREPARE fis_stmt FROM @fis_ddl; EXECUTE fis_stmt; DEALLOCATE PREPARE fis_stmt;

SET @fis_ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `item_units` ADD COLUMN `ram` VARCHAR(50) NULL DEFAULT NULL AFTER `processor`', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'item_units' AND COLUMN_NAME = 'ram');
PREPARE fis_stmt FROM @fis_ddl; EXECUTE fis_stmt; DEALLOCATE PREPARE fis_stmt;

SET @fis_ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `item_units` ADD COLUMN `storage_capacity` VARCHAR(50) NULL DEFAULT NULL AFTER `ram`', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'item_units' AND COLUMN_NAME = 'storage_capacity');
PREPARE fis_stmt FROM @fis_ddl; EXECUTE fis_stmt; DEALLOCATE PREPARE fis_stmt;

SET @fis_ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `item_units` ADD COLUMN `os_version` VARCHAR(100) NULL DEFAULT NULL AFTER `storage_capacity`', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'item_units' AND COLUMN_NAME = 'os_version');
PREPARE fis_stmt FROM @fis_ddl; EXECUTE fis_stmt; DEALLOCATE PREPARE fis_stmt;

SET @fis_ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `item_units` ADD COLUMN `architecture` VARCHAR(50) NULL DEFAULT NULL AFTER `os_version`', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'item_units' AND COLUMN_NAME = 'architecture');
PREPARE fis_stmt FROM @fis_ddl; EXECUTE fis_stmt; DEALLOCATE PREPARE fis_stmt;
