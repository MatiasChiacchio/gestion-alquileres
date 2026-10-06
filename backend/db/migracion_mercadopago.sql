-- Migración: Cobros Automatizados y Conciliación con Mercado Pago (V1).
-- Alcance: concepto ALQUILER exclusivamente. Multi-tenant estricto por cuenta_id.
-- Idempotente por columnas/tablas: seguro reejecutar. No borra ni renumera datos.
-- Requiere MariaDB 10.2+ (ADD COLUMN IF NOT EXISTS) / TiDB Serverless v8.5.3.
-- Tras aplicar, las tablas nuevas nacen con AUTO_ID_CACHE = 1 (ids consecutivos).

-- 1) Configuración OAuth por tenant (una fila por cuenta, tokens cifrados Fernet).
CREATE TABLE IF NOT EXISTS configuraciones_mercadopago (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  cuenta_id INT NOT NULL UNIQUE,
  mp_user_id VARCHAR(64) NULL,
  access_token_cifrado TEXT NOT NULL,
  refresh_token_cifrado TEXT NULL,
  public_key VARCHAR(128) NULL,
  expira_en DATETIME NULL,
  activa TINYINT(1) NOT NULL DEFAULT 1,
  fecha_creacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_actualizacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_conf_mp_cuenta FOREIGN KEY (cuenta_id) REFERENCES cuentas(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci AUTO_ID_CACHE = 1;

-- 2) Enlaces de cobro: mapeo preference_id -> tenant/contrato/período.
-- Imprescindible para rutear el webhook público (sin JWT) a la cuenta correcta.
CREATE TABLE IF NOT EXISTS enlaces_cobro_mercadopago (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  cuenta_id INT NOT NULL,
  contrato_id INT NOT NULL,
  periodo VARCHAR(7) NOT NULL,
  preference_id VARCHAR(64) NOT NULL UNIQUE,
  init_point TEXT NOT NULL,
  monto_total DECIMAL(12, 2) NOT NULL,
  monto_base DECIMAL(12, 2) NOT NULL,
  interes_estimado DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  estado VARCHAR(20) NOT NULL DEFAULT 'pendiente',
  mp_payment_id VARCHAR(64) NULL UNIQUE,
  pago_id INT NULL,
  fecha_creacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_enlace_mp_cuenta FOREIGN KEY (cuenta_id) REFERENCES cuentas(id),
  CONSTRAINT fk_enlace_mp_contrato FOREIGN KEY (contrato_id) REFERENCES contratos(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci AUTO_ID_CACHE = 1;

-- 3) Idempotencia dura en pagos: un reintento de webhook no duplica el recibo.
ALTER TABLE pagos
  ADD COLUMN IF NOT EXISTS mp_payment_id VARCHAR(64) NULL;

-- Saneo defensivo (no toca valores no nulos):
UPDATE pagos SET mp_payment_id = NULL WHERE mp_payment_id = '';
