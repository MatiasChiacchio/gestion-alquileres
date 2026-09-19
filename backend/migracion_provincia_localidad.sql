-- Migración: ubicación jerárquica en propiedades (idempotente).
-- Ejecutar una vez contra gestion_alquileres_db. No borra ni altera datos:
-- las columnas nuevas son NULLABLE, por lo que los registros preexistentes
-- quedan intactos con estos campos en NULL (la obligatoriedad se exige
-- por validación en altas nuevas desde la API).
-- Requiere MariaDB 10.2+ (ADD COLUMN IF NOT EXISTS).

ALTER TABLE propiedades
  ADD COLUMN IF NOT EXISTS provincia VARCHAR(100) NULL;

ALTER TABLE propiedades
  ADD COLUMN IF NOT EXISTS localidad VARCHAR(100) NULL;
