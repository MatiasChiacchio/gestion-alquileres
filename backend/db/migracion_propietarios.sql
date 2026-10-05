-- Migración propietarios: beneficiarios por inmueble + rendición mensual.
-- Ejecutar una vez contra gestion_alquileres_db (TiDB Serverless / MariaDB).
-- Idempotente y no destructiva: no borra ni renumera datos existentes;
-- las propiedades históricas quedan con propietario_id = NULL (sin asignar).

-- 1. Tabla de propietarios (beneficiarios dentro de cada cuenta/tenant).
CREATE TABLE IF NOT EXISTS propietarios (
  id INT AUTO_INCREMENT PRIMARY KEY,
  cuenta_id INT NOT NULL,
  nombre_completo VARCHAR(150) NOT NULL,
  dni_cuit VARCHAR(20) NULL,
  email VARCHAR(120) NULL,
  telefono VARCHAR(50) NULL,
  cbu_alias VARCHAR(120) NULL,
  notas VARCHAR(500) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_propietarios_cuenta FOREIGN KEY (cuenta_id) REFERENCES cuentas (id),
  UNIQUE KEY uq_propietario_cuenta_dni (cuenta_id, dni_cuit),
  KEY ix_propietarios_cuenta_id (cuenta_id)
) AUTO_ID_CACHE = 1;

-- 2. Columna propietaria en propiedades (NULL = sin asignar, compatible).
-- En TiDB/MariaDB no existe IF NOT EXISTS para ADD COLUMN: este bloque es
-- la versión manual; si la columna ya existe, cada ALTER fallará y debe
-- ignorarse (el script Python asegurar_esquema_propiedades() ya lo hace
-- por inspección). Se mantiene aquí como referencia operativa.
ALTER TABLE propiedades ADD COLUMN propietario_id INT NULL;
CREATE INDEX ix_propiedades_propietario_id ON propiedades (propietario_id);
ALTER TABLE propiedades ADD CONSTRAINT fk_propiedades_propietario
  FOREIGN KEY (propietario_id) REFERENCES propietarios (id) ON DELETE SET NULL;

-- 3. Verificación posterior (no modifica datos):
-- SELECT COUNT(*) FROM propiedades WHERE propietario_id IS NULL;
-- SELECT COUNT(*) FROM propietarios;
