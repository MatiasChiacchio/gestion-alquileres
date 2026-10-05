-- Migración multi-propietario: aislamiento por columna cuenta_id.
-- Ejecutar una vez contra gestion_alquileres_db (TiDB Serverless / MariaDB).
-- No borra ni renumera datos existentes: los registros históricos se
-- asignan a la cuenta inicial id=1 ('Propietario Principal').

-- 1. Tabla de cuentas (propietarios).
CREATE TABLE IF NOT EXISTS cuentas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  nombre VARCHAR(120) NOT NULL,
  activo BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 2. Inserción inicial de seguridad para no perder datos existentes.
INSERT INTO cuentas (id, nombre, activo) VALUES (1, 'Propietario Principal', TRUE)
ON DUPLICATE KEY UPDATE nombre = nombre;

-- 3. Agregar la columna cuenta_id (NULL temporal para backfill).
ALTER TABLE usuarios ADD COLUMN cuenta_id INT NULL;
ALTER TABLE propiedades ADD COLUMN cuenta_id INT NULL;
ALTER TABLE inquilinos ADD COLUMN cuenta_id INT NULL;
ALTER TABLE contratos ADD COLUMN cuenta_id INT NULL;
ALTER TABLE pagos ADD COLUMN cuenta_id INT NULL;

-- 4. Actualizar los registros existentes asignándoles cuenta_id = 1.
UPDATE usuarios SET cuenta_id = 1 WHERE cuenta_id IS NULL;
UPDATE propiedades SET cuenta_id = 1 WHERE cuenta_id IS NULL;
UPDATE inquilinos SET cuenta_id = 1 WHERE cuenta_id IS NULL;
UPDATE contratos SET cuenta_id = 1 WHERE cuenta_id IS NULL;
UPDATE pagos SET cuenta_id = 1 WHERE cuenta_id IS NULL;

-- 5. Endurecer a NOT NULL y crear las claves foráneas hacia cuentas(id).
ALTER TABLE usuarios MODIFY COLUMN cuenta_id INT NOT NULL;
ALTER TABLE usuarios ADD CONSTRAINT fk_usuarios_cuenta FOREIGN KEY (cuenta_id) REFERENCES cuentas (id);

ALTER TABLE propiedades MODIFY COLUMN cuenta_id INT NOT NULL;
ALTER TABLE propiedades ADD CONSTRAINT fk_propiedades_cuenta FOREIGN KEY (cuenta_id) REFERENCES cuentas (id);

ALTER TABLE inquilinos MODIFY COLUMN cuenta_id INT NOT NULL;
ALTER TABLE inquilinos ADD CONSTRAINT fk_inquilinos_cuenta FOREIGN KEY (cuenta_id) REFERENCES cuentas (id);

ALTER TABLE contratos MODIFY COLUMN cuenta_id INT NOT NULL;
ALTER TABLE contratos ADD CONSTRAINT fk_contratos_cuenta FOREIGN KEY (cuenta_id) REFERENCES cuentas (id);

ALTER TABLE pagos MODIFY COLUMN cuenta_id INT NOT NULL;
ALTER TABLE pagos ADD CONSTRAINT fk_pagos_cuenta FOREIGN KEY (cuenta_id) REFERENCES cuentas (id);

-- 6. DNI único por cuenta (no global): dos propietarios distintos pueden
-- registrar el mismo DNI. Se elimina el índice UNIQUE actual sobre dni
-- (creado por SQLAlchemy con el nombre de la columna) y se crea la
-- constraint compuesta (cuenta_id, dni). Como el paso 4 asignó cuenta_id = 1
-- a todo el histórico y dni era globalmente único, no hay duplicados que
-- bloqueen la creación de la nueva constraint.
DROP INDEX dni ON inquilinos;
ALTER TABLE inquilinos ADD UNIQUE KEY uq_inquilino_cuenta_dni (cuenta_id, dni);
