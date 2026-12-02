-- FuTECH tracking update. Select your EXISTING database, back up, then run this complete file.
SET time_zone = '+08:00';
-- Select your EXISTING FuTECH database in phpMyAdmin before running this file.
-- Preserves existing screens, parts, repairs, and history. Safe to rerun.
-- Run before copying the updated application files. No full schema import needed.

SET @fis_ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `item_units` ADD COLUMN `archived_at` DATETIME NULL DEFAULT NULL', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'item_units' AND COLUMN_NAME = 'archived_at');
PREPARE fis_stmt FROM @fis_ddl;
EXECUTE fis_stmt;
DEALLOCATE PREPARE fis_stmt;

SET @fis_ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `item_units` ADD COLUMN `archive_reason` VARCHAR(255) NULL DEFAULT NULL', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'item_units' AND COLUMN_NAME = 'archive_reason');
PREPARE fis_stmt FROM @fis_ddl;
EXECUTE fis_stmt;
DEALLOCATE PREPARE fis_stmt;

SET @fis_ddl = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `maintenance_logs` ADD COLUMN `return_status` ENUM(''in_stock'',''deployed'') NULL DEFAULT NULL', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'maintenance_logs' AND COLUMN_NAME = 'return_status');
PREPARE fis_stmt FROM @fis_ddl;
EXECUTE fis_stmt;
DEALLOCATE PREPARE fis_stmt;

ALTER TABLE activity_logs MODIFY COLUMN description TEXT NULL;

ALTER TABLE item_units MODIFY COLUMN status ENUM('in_stock','on_demo','deployed','under_repair','retired','sold') DEFAULT 'in_stock';
ALTER TABLE maintenance_logs MODIFY COLUMN return_status ENUM('in_stock','on_demo','deployed','sold') NULL;
ALTER TABLE deployment_logs MODIFY COLUMN notes TEXT NULL;

SET @fis_ddl = (SELECT IF(COUNT(*)=0, 'ALTER TABLE `maintenance_logs` ADD COLUMN `repair_mode` ENUM(''warehouse'',''on_site'') NULL', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='maintenance_logs' AND COLUMN_NAME='repair_mode');
PREPARE fis_stmt FROM @fis_ddl; EXECUTE fis_stmt; DEALLOCATE PREPARE fis_stmt;

SET @fis_ddl = (SELECT IF(COUNT(*)=0, 'ALTER TABLE `maintenance_logs` ADD COLUMN `repair_location_id` INT NULL', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='maintenance_logs' AND COLUMN_NAME='repair_location_id');
PREPARE fis_stmt FROM @fis_ddl; EXECUTE fis_stmt; DEALLOCATE PREPARE fis_stmt;

SET @fis_ddl = (SELECT IF(COUNT(*)=0, 'ALTER TABLE `deployment_logs` ADD COLUMN `movement_type` VARCHAR(30) NOT NULL DEFAULT ''legacy_movement''', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='deployment_logs' AND COLUMN_NAME='movement_type');
PREPARE fis_stmt FROM @fis_ddl; EXECUTE fis_stmt; DEALLOCATE PREPARE fis_stmt;

SET @fis_ddl = (SELECT IF(COUNT(*)=0, 'ALTER TABLE `deployment_logs` ADD COLUMN `handled_by` VARCHAR(150) NULL', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='deployment_logs' AND COLUMN_NAME='handled_by');
PREPARE fis_stmt FROM @fis_ddl; EXECUTE fis_stmt; DEALLOCATE PREPARE fis_stmt;

SET @fis_ddl = (SELECT IF(COUNT(*)=0, 'ALTER TABLE `deployment_logs` ADD COLUMN `condition_on_move` VARCHAR(20) NULL', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='deployment_logs' AND COLUMN_NAME='condition_on_move');
PREPARE fis_stmt FROM @fis_ddl; EXECUTE fis_stmt; DEALLOCATE PREPARE fis_stmt;

SET @fis_ddl = (SELECT IF(COUNT(*)=0, 'ALTER TABLE `deployment_logs` ADD COLUMN `from_status` VARCHAR(30) NULL', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='deployment_logs' AND COLUMN_NAME='from_status');
PREPARE fis_stmt FROM @fis_ddl; EXECUTE fis_stmt; DEALLOCATE PREPARE fis_stmt;

SET @fis_ddl = (SELECT IF(COUNT(*)=0, 'ALTER TABLE `deployment_logs` ADD COLUMN `to_status` VARCHAR(30) NULL', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='deployment_logs' AND COLUMN_NAME='to_status');
PREPARE fis_stmt FROM @fis_ddl; EXECUTE fis_stmt; DEALLOCATE PREPARE fis_stmt;

SET @fis_ddl = (SELECT IF(COUNT(*)=0, 'ALTER TABLE `deployment_logs` ADD COLUMN `from_location_name` VARCHAR(150) NULL', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='deployment_logs' AND COLUMN_NAME='from_location_name');
PREPARE fis_stmt FROM @fis_ddl; EXECUTE fis_stmt; DEALLOCATE PREPARE fis_stmt;

SET @fis_ddl = (SELECT IF(COUNT(*)=0, 'ALTER TABLE `deployment_logs` ADD COLUMN `to_location_name` VARCHAR(150) NULL', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='deployment_logs' AND COLUMN_NAME='to_location_name');
PREPARE fis_stmt FROM @fis_ddl; EXECUTE fis_stmt; DEALLOCATE PREPARE fis_stmt;

SET @fis_ddl = (SELECT IF(COUNT(*)=0, 'ALTER TABLE `deployment_logs` ADD COLUMN `request_key` VARCHAR(64) NULL UNIQUE', 'SELECT 1') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='deployment_logs' AND COLUMN_NAME='request_key');
PREPARE fis_stmt FROM @fis_ddl; EXECUTE fis_stmt; DEALLOCATE PREPARE fis_stmt;

CREATE TABLE IF NOT EXISTS screen_sales (
 id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 item_unit_id INT NOT NULL UNIQUE,
 customer_name VARCHAR(150) NOT NULL,
 contact_person VARCHAR(150) NOT NULL,
 contact_number VARCHAR(50) NOT NULL,
 sale_date DATE NOT NULL,
 installation_location_id INT NOT NULL,
 warranty_start DATE NULL,
 warranty_end DATE NULL,
 warranty_notes TEXT NULL,
 notes TEXT NULL,
 recorded_by INT NULL,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 CONSTRAINT fk_sales_unit FOREIGN KEY (item_unit_id) REFERENCES item_units(id) ON DELETE RESTRICT,
 CONSTRAINT fk_sales_installation FOREIGN KEY (installation_location_id) REFERENCES locations(id) ON DELETE RESTRICT,
 CONSTRAINT fk_sales_user FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS screen_events (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 item_unit_id INT NOT NULL,
 event_type VARCHAR(40) NOT NULL,
 summary VARCHAR(255) NOT NULL,
 details LONGTEXT NULL,
 occurred_at DATETIME NOT NULL,
 recorded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 performed_by INT NULL,
 performed_by_name VARCHAR(150) NULL,
 legacy_key VARCHAR(100) NULL UNIQUE,
 INDEX ix_screen_history (item_unit_id,occurred_at,id),
 CONSTRAINT fk_events_unit FOREIGN KEY (item_unit_id) REFERENCES item_units(id) ON DELETE RESTRICT,
 CONSTRAINT fk_events_user FOREIGN KEY (performed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Import only history that actually exists. The legacy keys prevent duplicate imports.
INSERT IGNORE INTO screen_events (item_unit_id,event_type,summary,details,occurred_at,performed_by,performed_by_name,legacy_key)
SELECT d.item_unit_id,'legacy_movement','Existing location movement',JSON_OBJECT('from',COALESCE(d.from_location_name,f.name,'Not recorded'),'to',COALESCE(d.to_location_name,t.name,'Not recorded'),'notes',d.notes,'handled_by',COALESCE(d.handled_by,u.name),'legacy',true),COALESCE(d.moved_at,NOW()),d.moved_by,u.name,CONCAT('deployment:',d.id)
FROM deployment_logs d LEFT JOIN locations f ON f.id=d.from_location_id LEFT JOIN locations t ON t.id=d.to_location_id LEFT JOIN users u ON u.id=d.moved_by
WHERE d.movement_type='legacy_movement';
INSERT IGNORE INTO screen_events (item_unit_id,event_type,summary,details,occurred_at,performed_by,performed_by_name,legacy_key)
SELECT r.item_unit_id,'repair_reported',CONCAT('Existing repair #',r.id),JSON_OBJECT('repair_id',r.id,'issue',r.issue_description,'technician',r.technician,'legacy',true),COALESCE(r.reported_at,NOW()),r.reported_by,u.name,CONCAT('repair:',r.id,':reported')
FROM maintenance_logs r LEFT JOIN users u ON u.id=r.reported_by
WHERE NOT EXISTS (SELECT 1 FROM screen_events e WHERE e.item_unit_id=r.item_unit_id AND e.event_type='repair_reported' AND JSON_UNQUOTE(JSON_EXTRACT(e.details,'$.repair_id'))=CAST(r.id AS CHAR));
INSERT IGNORE INTO screen_events (item_unit_id,event_type,summary,details,occurred_at,performed_by,performed_by_name,legacy_key)
SELECT r.item_unit_id,'repair_resolved',CONCAT('Existing repair completed #',r.id),JSON_OBJECT('repair_id',r.id,'issue',r.issue_description,'work_done',r.resolution_notes,'technician',r.technician,'legacy',true),r.resolved_at,r.reported_by,u.name,CONCAT('repair:',r.id,':resolved')
FROM maintenance_logs r LEFT JOIN users u ON u.id=r.reported_by WHERE r.repair_status='resolved' AND r.resolved_at IS NOT NULL
AND NOT EXISTS (SELECT 1 FROM screen_events e WHERE e.item_unit_id=r.item_unit_id AND e.event_type='repair_resolved' AND JSON_UNQUOTE(JSON_EXTRACT(e.details,'$.repair_id'))=CAST(r.id AS CHAR));
INSERT IGNORE INTO screen_events (item_unit_id,event_type,summary,details,occurred_at,legacy_key)
SELECT id,'visibility_restored','Screen returned to the full inventory list',JSON_OBJECT('previous_archive_date',archived_at,'notes',archive_reason),NOW(),CONCAT('unarchive:',id) FROM item_units WHERE archived_at IS NOT NULL;
UPDATE item_units SET archived_at=NULL,archive_reason=NULL WHERE archived_at IS NOT NULL;
