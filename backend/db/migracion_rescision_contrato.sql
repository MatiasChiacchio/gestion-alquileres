-- Migración: trazabilidad de rescisión en contratos (idempotente).
-- Ejecutar una vez contra gestion_alquileres_db. No borra ni altera datos:
-- las columnas nuevas son NULLABLE, por lo que los contratos preexistentes
-- (activos, finalizados o rescindidos sin detalle) quedan intactos con
-- estos campos en NULL.
-- Requiere MariaDB 10.2+ (ADD COLUMN IF NOT EXISTS).

ALTER TABLE contratos
  ADD COLUMN IF NOT EXISTS fecha_rescision DATE NULL;

ALTER TABLE contratos
  ADD COLUMN IF NOT EXISTS motivo_rescision VARCHAR(255) NULL;
