-- FuTECH serial prefix & code generation update. Select your EXISTING database, back up, then run this complete file.
SET time_zone = '+08:00';
-- Select your EXISTING FuTECH database in phpMyAdmin before running this file.
-- Preserves existing screen types, screens, parts, repairs, and history. Safe to rerun.
-- Run before copying the updated application files. No full schema import needed.

SET @fis_ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `item_models` ADD COLUMN `serial_prefix` VARCHAR(16) NULL DEFAULT NULL AFTER `model_name`', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'item_models' AND COLUMN_NAME = 'serial_prefix');
PREPARE fis_stmt FROM @fis_ddl;
EXECUTE fis_stmt;
DEALLOCATE PREPARE fis_stmt;
