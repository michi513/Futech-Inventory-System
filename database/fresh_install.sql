-- FRESH INSTALL ONLY. Never import this over an existing database.
-- phpMyAdmin SQL Dump
-- version 5.2.1
-- https://www.phpmyadmin.net/
--
-- Host: 127.0.0.1
-- Generation Time: Oct 13, 2026 at 09:08 AM
-- Server version: 10.4.32-MariaDB
-- PHP Version: 8.2.12

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
START TRANSACTION;
SET time_zone = "+00:00";


/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;

--
-- Database: `fis_db`
--

-- --------------------------------------------------------

--
-- Table structure for table `activity_logs`
--

CREATE TABLE `activity_logs` (
  `id` int(11) NOT NULL,
  `user_id` int(11) DEFAULT NULL,
  `action_type` enum('create','update','delete','status_change','login','logout') NOT NULL,
  `target_table` varchar(50) NOT NULL,
  `target_id` int(11) DEFAULT NULL,
  `description` varchar(255) DEFAULT NULL,
  `created_at` datetime DEFAULT current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `activity_logs`
--

-- --------------------------------------------------------

--
-- Table structure for table `categories`
--

CREATE TABLE `categories` (
  `id` int(11) NOT NULL,
  `name` varchar(100) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `categories`
--

-- --------------------------------------------------------

--
-- Table structure for table `deployment_logs`
--

CREATE TABLE `deployment_logs` (
  `id` int(11) NOT NULL,
  `item_unit_id` int(11) NOT NULL,
  `from_location_id` int(11) DEFAULT NULL,
  `to_location_id` int(11) DEFAULT NULL,
  `moved_by` int(11) DEFAULT NULL,
  `moved_at` datetime DEFAULT current_timestamp(),
  `notes` varchar(255) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `features`
--

CREATE TABLE `features` (
  `id` int(11) NOT NULL,
  `name` varchar(100) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `features`
--

-- --------------------------------------------------------

--
-- Table structure for table `item_models`
--

CREATE TABLE `item_models` (
  `id` int(11) NOT NULL,
  `model_name` varchar(150) NOT NULL,
  `serial_prefix` varchar(16) DEFAULT NULL,
  `os_id` int(11) DEFAULT NULL,
  `category_id` int(11) DEFAULT NULL,
  `screen_size` varchar(20) DEFAULT NULL,
  `screen_displays` enum('single','dual') NOT NULL DEFAULT 'single',
  `touch_capability` enum('touch','non_touch') DEFAULT 'non_touch',
  `orientation` enum('landscape','portrait','both') DEFAULT 'landscape',
  `indoor_outdoor` enum('indoor','outdoor','both') DEFAULT 'indoor',
  `reorder_level` int(11) DEFAULT 0,
  `notes` text DEFAULT NULL,
  `created_at` datetime DEFAULT current_timestamp(),
  `updated_at` datetime DEFAULT current_timestamp() ON UPDATE current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `item_models`
--

-- --------------------------------------------------------

--
-- Table structure for table `item_units`
--

CREATE TABLE `item_units` (
  `id` int(11) NOT NULL,
  `item_model_id` int(11) NOT NULL,
  `serial_number` varchar(100) DEFAULT NULL,
  `asset_tag` varchar(100) NOT NULL,
  `condition_status` enum('new','used','defective') DEFAULT 'new',
  `color` varchar(50) DEFAULT NULL,
  `processor` varchar(150) DEFAULT NULL,
  `ram` varchar(50) DEFAULT NULL,
  `storage_capacity` varchar(50) DEFAULT NULL,
  `os_version` varchar(100) DEFAULT NULL,
  `architecture` varchar(50) DEFAULT NULL,
  `status` enum('in_stock','deployed','under_repair','retired') DEFAULT 'in_stock',
  `current_location_id` int(11) DEFAULT NULL,
  `purchase_date` date DEFAULT NULL,
  `warranty_expiry` date DEFAULT NULL,
  `created_at` datetime DEFAULT current_timestamp(),
  `updated_at` datetime DEFAULT current_timestamp() ON UPDATE current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `item_unit_features`
--

CREATE TABLE `item_unit_features` (
  `item_unit_id` int(11) NOT NULL,
  `feature_id` int(11) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `locations`
--

CREATE TABLE `locations` (
  `id` int(11) NOT NULL,
  `name` varchar(150) NOT NULL,
  `type` enum('warehouse','branch','client_site','other') DEFAULT 'warehouse',
  `address` varchar(255) DEFAULT NULL,
  `created_at` datetime DEFAULT current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `maintenance_logs`
--

CREATE TABLE `maintenance_logs` (
  `id` int(11) NOT NULL,
  `item_unit_id` int(11) NOT NULL,
  `client_name` varchar(150) DEFAULT NULL,
  `contact_person` varchar(150) DEFAULT NULL,
  `contact_number` varchar(50) DEFAULT NULL,
  `color` varchar(50) DEFAULT NULL,
  `warranty_status` enum('active','expired','unknown') NOT NULL DEFAULT 'unknown',
  `defective_part` varchar(150) DEFAULT NULL,
  `reported_by` int(11) DEFAULT NULL,
  `issue_description` text NOT NULL,
  `repair_status` enum('pending','in_progress','resolved') DEFAULT 'pending',
  `technician` varchar(150) DEFAULT NULL,
  `reported_at` datetime DEFAULT current_timestamp(),
  `resolved_at` datetime DEFAULT NULL,
  `resolution_notes` text DEFAULT NULL,
  `remarks` text DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `operating_systems`
--

CREATE TABLE `operating_systems` (
  `id` int(11) NOT NULL,
  `name` varchar(100) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `operating_systems`
--

-- --------------------------------------------------------

--
-- Table structure for table `parts`
--

CREATE TABLE `parts` (
  `id` int(11) NOT NULL,
  `part_name` varchar(150) NOT NULL,
  `location_id` int(11) DEFAULT NULL,
  `location_key` int(11) GENERATED ALWAYS AS (coalesce(`location_id`,0)) STORED,
  `quantity` int(10) UNSIGNED NOT NULL DEFAULT 0,
  `notes` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `part_stock_movements`
--

CREATE TABLE `part_stock_movements` (
  `id` int(11) NOT NULL,
  `part_id` int(11) NOT NULL,
  `movement_type` enum('opening','in','out') NOT NULL,
  `quantity` int(10) UNSIGNED NOT NULL,
  `balance_before` int(10) UNSIGNED NOT NULL,
  `balance_after` int(10) UNSIGNED NOT NULL,
  `reason` varchar(255) NOT NULL,
  `performed_by` int(11) DEFAULT NULL,
  `performed_by_name` varchar(100) NOT NULL,
  `request_key` varchar(64) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `password_resets`
--

CREATE TABLE `password_resets` (
  `id` int(11) NOT NULL,
  `user_id` int(11) NOT NULL,
  `token` varchar(255) NOT NULL,
  `expires_at` datetime NOT NULL,
  `created_at` datetime DEFAULT current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `users`
--

CREATE TABLE `users` (
  `id` int(11) NOT NULL,
  `name` varchar(100) NOT NULL,
  `email` varchar(150) NOT NULL,
  `password_hash` varchar(255) NOT NULL,
  `role` enum('admin','staff','viewer') NOT NULL DEFAULT 'staff',
  `status` enum('active','inactive') NOT NULL DEFAULT 'active',
  `created_at` datetime DEFAULT current_timestamp(),
  `updated_at` datetime DEFAULT current_timestamp() ON UPDATE current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `users`
--

--
-- Indexes for dumped tables
--

--
-- Indexes for table `activity_logs`
--
ALTER TABLE `activity_logs`
  ADD PRIMARY KEY (`id`),
  ADD KEY `idx_activity_user` (`user_id`),
  ADD KEY `idx_activity_target` (`target_table`,`target_id`);

--
-- Indexes for table `categories`
--
ALTER TABLE `categories`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `name` (`name`);

--
-- Indexes for table `deployment_logs`
--
ALTER TABLE `deployment_logs`
  ADD PRIMARY KEY (`id`),
  ADD KEY `item_unit_id` (`item_unit_id`),
  ADD KEY `from_location_id` (`from_location_id`),
  ADD KEY `to_location_id` (`to_location_id`),
  ADD KEY `moved_by` (`moved_by`);

--
-- Indexes for table `features`
--
ALTER TABLE `features`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `name` (`name`);

--
-- Indexes for table `item_models`
--
ALTER TABLE `item_models`
  ADD PRIMARY KEY (`id`),
  ADD KEY `os_id` (`os_id`),
  ADD KEY `category_id` (`category_id`);

--
-- Indexes for table `item_units`
--
ALTER TABLE `item_units`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `serial_number` (`serial_number`),
  ADD UNIQUE KEY `asset_tag` (`asset_tag`),
  ADD KEY `idx_units_status` (`status`),
  ADD KEY `idx_units_model` (`item_model_id`),
  ADD KEY `idx_units_location` (`current_location_id`);

--
-- Indexes for table `item_unit_features`
--
ALTER TABLE `item_unit_features`
  ADD PRIMARY KEY (`item_unit_id`,`feature_id`),
  ADD KEY `idx_unit_features_feature` (`feature_id`);

--
-- Indexes for table `locations`
--
ALTER TABLE `locations`
  ADD PRIMARY KEY (`id`);

--
-- Indexes for table `maintenance_logs`
--
ALTER TABLE `maintenance_logs`
  ADD PRIMARY KEY (`id`),
  ADD KEY `item_unit_id` (`item_unit_id`),
  ADD KEY `reported_by` (`reported_by`),
  ADD KEY `idx_maintenance_status` (`repair_status`);

--
-- Indexes for table `operating_systems`
--
ALTER TABLE `operating_systems`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `name` (`name`);

--
-- Indexes for table `parts`
--
ALTER TABLE `parts`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `uq_parts_name_location` (`part_name`,`location_key`),
  ADD KEY `idx_parts_location` (`location_id`);

--
-- Indexes for table `part_stock_movements`
--
ALTER TABLE `part_stock_movements`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `uq_part_movement_request` (`request_key`),
  ADD KEY `idx_part_movements_history` (`part_id`,`id`),
  ADD KEY `part_movement_user_fk` (`performed_by`);

--
-- Indexes for table `password_resets`
--
ALTER TABLE `password_resets`
  ADD PRIMARY KEY (`id`),
  ADD KEY `user_id` (`user_id`);

--
-- Indexes for table `users`
--
ALTER TABLE `users`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `email` (`email`);

--
-- AUTO_INCREMENT for dumped tables
--

--
-- AUTO_INCREMENT for table `activity_logs`
--
ALTER TABLE `activity_logs`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=1;

--
-- AUTO_INCREMENT for table `categories`
--
ALTER TABLE `categories`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=1;

--
-- AUTO_INCREMENT for table `deployment_logs`
--
ALTER TABLE `deployment_logs`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `features`
--
ALTER TABLE `features`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=1;

--
-- AUTO_INCREMENT for table `item_models`
--
ALTER TABLE `item_models`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=1;

--
-- AUTO_INCREMENT for table `item_units`
--
ALTER TABLE `item_units`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=1;

--
-- AUTO_INCREMENT for table `locations`
--
ALTER TABLE `locations`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `maintenance_logs`
--
ALTER TABLE `maintenance_logs`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=1;

--
-- AUTO_INCREMENT for table `operating_systems`
--
ALTER TABLE `operating_systems`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=1;

--
-- AUTO_INCREMENT for table `parts`
--
ALTER TABLE `parts`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `part_stock_movements`
--
ALTER TABLE `part_stock_movements`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `password_resets`
--
ALTER TABLE `password_resets`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `users`
--
ALTER TABLE `users`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=1;

--
-- Constraints for dumped tables
--

--
-- Constraints for table `activity_logs`
--
ALTER TABLE `activity_logs`
  ADD CONSTRAINT `activity_logs_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL;

--
-- Constraints for table `deployment_logs`
--
ALTER TABLE `deployment_logs`
  ADD CONSTRAINT `deployment_logs_ibfk_1` FOREIGN KEY (`item_unit_id`) REFERENCES `item_units` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `deployment_logs_ibfk_2` FOREIGN KEY (`from_location_id`) REFERENCES `locations` (`id`) ON DELETE SET NULL,
  ADD CONSTRAINT `deployment_logs_ibfk_3` FOREIGN KEY (`to_location_id`) REFERENCES `locations` (`id`) ON DELETE SET NULL,
  ADD CONSTRAINT `deployment_logs_ibfk_4` FOREIGN KEY (`moved_by`) REFERENCES `users` (`id`) ON DELETE SET NULL;

--
-- Constraints for table `item_models`
--
ALTER TABLE `item_models`
  ADD CONSTRAINT `item_models_ibfk_1` FOREIGN KEY (`os_id`) REFERENCES `operating_systems` (`id`) ON DELETE SET NULL,
  ADD CONSTRAINT `item_models_ibfk_2` FOREIGN KEY (`category_id`) REFERENCES `categories` (`id`) ON DELETE SET NULL;

--
-- Constraints for table `item_units`
--
ALTER TABLE `item_units`
  ADD CONSTRAINT `item_units_ibfk_1` FOREIGN KEY (`item_model_id`) REFERENCES `item_models` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `item_units_ibfk_2` FOREIGN KEY (`current_location_id`) REFERENCES `locations` (`id`) ON DELETE SET NULL;

--
-- Constraints for table `item_unit_features`
--
ALTER TABLE `item_unit_features`
  ADD CONSTRAINT `unit_features_feature_fk` FOREIGN KEY (`feature_id`) REFERENCES `features` (`id`),
  ADD CONSTRAINT `unit_features_unit_fk` FOREIGN KEY (`item_unit_id`) REFERENCES `item_units` (`id`) ON DELETE CASCADE;

--
-- Constraints for table `maintenance_logs`
--
ALTER TABLE `maintenance_logs`
  ADD CONSTRAINT `maintenance_logs_ibfk_1` FOREIGN KEY (`item_unit_id`) REFERENCES `item_units` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `maintenance_logs_ibfk_2` FOREIGN KEY (`reported_by`) REFERENCES `users` (`id`) ON DELETE SET NULL;

--
-- Constraints for table `parts`
--
ALTER TABLE `parts`
  ADD CONSTRAINT `parts_location_fk` FOREIGN KEY (`location_id`) REFERENCES `locations` (`id`);

--
-- Constraints for table `part_stock_movements`
--
ALTER TABLE `part_stock_movements`
  ADD CONSTRAINT `part_movement_part_fk` FOREIGN KEY (`part_id`) REFERENCES `parts` (`id`),
  ADD CONSTRAINT `part_movement_user_fk` FOREIGN KEY (`performed_by`) REFERENCES `users` (`id`) ON DELETE SET NULL;

--
-- Constraints for table `password_resets`
--
ALTER TABLE `password_resets`
  ADD CONSTRAINT `password_resets_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
COMMIT;

/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;

INSERT INTO operating_systems (name) VALUES ('Android'),('Windows');
INSERT INTO categories (name) VALUES ('LCD Display'),('LED Wall');
INSERT INTO features (name) VALUES ('Battery Backup'),('SIM Module');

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
