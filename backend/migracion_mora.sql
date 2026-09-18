-- Migración: día de pago, mora y renovación (idempotente por columnas).
-- Ejecutar una vez contra gestion_alquileres_db. No borra ni altera datos:
-- las columnas nuevas nacen con valores por defecto (10 / 0.00 / 0).
-- Requiere MariaDB 10.2+ (ADD COLUMN IF NOT EXISTS).

ALTER TABLE contratos
  ADD COLUMN IF NOT EXISTS dia_pago SMALLINT NOT NULL DEFAULT 10;

ALTER TABLE contratos
  ADD COLUMN IF NOT EXISTS porcentaje_mora_diaria DECIMAL(5, 2) NOT NULL DEFAULT 0.00;

ALTER TABLE pagos
  ADD COLUMN IF NOT EXISTS dias_retraso INT NOT NULL DEFAULT 0;

ALTER TABLE pagos
  ADD COLUMN IF NOT EXISTS interes_mora DECIMAL(12, 2) NOT NULL DEFAULT 0.00;

-- Saneo defensivo por si la columna existía nullable (no toca valores no nulos):
UPDATE contratos SET dia_pago = 10 WHERE dia_pago IS NULL;
UPDATE contratos SET porcentaje_mora_diaria = 0.00 WHERE porcentaje_mora_diaria IS NULL;
UPDATE pagos SET dias_retraso = 0 WHERE dias_retraso IS NULL;
UPDATE pagos SET interes_mora = 0.00 WHERE interes_mora IS NULL;
