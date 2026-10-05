-- Migración: flag de idempotencia para avisos de vencimiento de contratos.
-- Ejecutar una vez en MySQL/MariaDB (Workbench o consola). Idempotente.
ALTER TABLE contratos ADD COLUMN IF NOT EXISTS notificado_vencimiento_30d TINYINT(1) NOT NULL DEFAULT 0;
