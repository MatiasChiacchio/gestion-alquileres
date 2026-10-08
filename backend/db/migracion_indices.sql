-- Migración de índices en columnas calientes (Fase 1 blindaje operativo).
-- Ejecutar una vez contra gestion_alquileres_db (TiDB Serverless / MariaDB).
-- Idempotente y no destructiva: solo crea índices faltantes, no toca datos.
-- Refleja los index=True agregados en backend/app/models/ (solo aplican a
-- CREATE TABLE futuros; las tablas preexistentes necesitan este script).
-- En TiDB/MariaDB no existe IF NOT EXISTS para ADD INDEX en todas las
-- versiones: si un índice ya existe, su CREATE fallará y debe ignorarse.

-- 1. Aislamiento multi-tenant (todas las consultas filtran por cuenta_id).
CREATE INDEX ix_usuarios_cuenta_id ON usuarios (cuenta_id);
CREATE INDEX ix_propiedades_cuenta_id ON propiedades (cuenta_id);
CREATE INDEX ix_inquilinos_cuenta_id ON inquilinos (cuenta_id);
CREATE INDEX ix_contratos_cuenta_id ON contratos (cuenta_id);
CREATE INDEX ix_pagos_cuenta_id ON pagos (cuenta_id);

-- 2. Estados (filtros de vigencia e historial).
CREATE INDEX ix_contratos_estado ON contratos (estado);
CREATE INDEX ix_propiedades_estado ON propiedades (estado);

-- 3. Claves foráneas de alto tráfico (JOINs contrato/propiedad/inquilino/pagos).
CREATE INDEX ix_contratos_propiedad_id ON contratos (propiedad_id);
CREATE INDEX ix_contratos_inquilino_id ON contratos (inquilino_id);
CREATE INDEX ix_pagos_contrato_id ON pagos (contrato_id);

-- 4. Verificación posterior (no modifica datos):
-- SHOW INDEX FROM pagos;
-- SHOW INDEX FROM contratos;
-- EXPLAIN SELECT * FROM pagos WHERE cuenta_id = 1 AND contrato_id = 1;
