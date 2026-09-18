-- Migración: datos específicos de departamento en propiedades (idempotente).
-- Ejecutar una vez contra gestion_alquileres_db. No borra ni altera datos:
-- las columnas nuevas son NULLABLE, por lo que los registros preexistentes
-- (casas, locales, cocheras) quedan intactos con estos campos en NULL.
-- Requiere MariaDB 10.2+ (ADD COLUMN IF NOT EXISTS).

ALTER TABLE propiedades
  ADD COLUMN IF NOT EXISTS piso VARCHAR(10) NULL;

ALTER TABLE propiedades
  ADD COLUMN IF NOT EXISTS numero_depto VARCHAR(10) NULL;

ALTER TABLE propiedades
  ADD COLUMN IF NOT EXISTS torre VARCHAR(50) NULL;

ALTER TABLE propiedades
  ADD COLUMN IF NOT EXISTS expensas DECIMAL(12, 2) NULL;
