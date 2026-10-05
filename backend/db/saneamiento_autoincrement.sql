-- ============================================================================
-- saneamiento_autoincrement.sql — Gestión de Alquileres (diagnóstico + renumerado)
-- ----------------------------------------------------------------------------
-- CAUSA RAÍZ (verificada con SHOW CREATE TABLE): la base es TiDB Serverless,
-- no MariaDB. TiDB reserva los AUTO_INCREMENT en LOTES de 30000 por nodo
-- (AUTO_ID_CACHE=30000): cada lote nuevo salta +30000 aunque la tabla tenga 3
-- filas. De ahí inquilinos [1,2,30001], contratos [1,30001,30002] y pagos
-- [1,2,30001,60001]. No es corrupción ni bug de la app: el código nunca fija
-- ids (validadores con whitelist + PK autoincrementales) y las variables
-- globales están sanas (increment=1, offset=1).
--
-- LIMITACIONES DE TIDB (comprobadas empíricamente):
--   * ALTER ... AUTO_INCREMENT = N hacia abajo se IGNORA (no rebasa).
--   * ALTER ... AUTO_ID_CACHE = 1 está PROHIBIDO incluso en tablas nuevas
--     ("Can't Alter AUTO_ID_CACHE between 1 and non-1").
--   * La corrección durable es recrear cada tabla con AUTO_ID_CACHE = 1 en el
--     CREATE: ver el script `backend/saneamiento_auto_id_cache.py`
--     (diagnóstico / --aplicar / --eliminar-respaldos), ya validado.
--
-- ESTE ARCHIVO: solo diagnóstico (PASO 0, lectura) + renumerado opcional
-- (PASO 2, comentado). No incluye rebases: en TiDB no tienen efecto.
--
-- Uso: mysql -u <usuario> -p gestion_alquileres_db < db/saneamiento_autoincrement.sql
-- ============================================================================

-- ============================ PASO 0: DIAGNÓSTICO ===========================
-- 1) Motor y variables globales (sano: increment=1, offset=1).
SELECT VERSION() AS motor;
SELECT @@auto_increment_increment AS incremento, @@auto_increment_offset AS desplazamiento;

-- 2) Contador real por tabla (autoritativo en TiDB; copiar el AUTO_INCREMENT=...).
--    En information_schema sale 0: NO usarlo como referencia en TiDB.
SHOW CREATE TABLE usuarios;
SHOW CREATE TABLE propiedades;
SHOW CREATE TABLE inquilinos;
SHOW CREATE TABLE contratos;
SHOW CREATE TABLE pagos;

-- 3) Rango real de ids por tabla.
SELECT 'usuarios' AS tabla, COUNT(*) AS filas, MIN(id) AS min_id, MAX(id) AS max_id FROM usuarios
UNION ALL
SELECT 'propiedades', COUNT(*), MIN(id), MAX(id) FROM propiedades
UNION ALL
SELECT 'inquilinos', COUNT(*), MIN(id), MAX(id) FROM inquilinos
UNION ALL
SELECT 'contratos', COUNT(*), MIN(id), MAX(id) FROM contratos
UNION ALL
SELECT 'pagos', COUNT(*), MIN(id), MAX(id) FROM pagos;

-- 4) Filas desfasadas (umbral 10000; ajustar si el volumen real lo supera).
SELECT id, nombre, apellido, dni FROM inquilinos WHERE id >= 10000 ORDER BY id;
SELECT id, propiedad_id, inquilino_id, estado FROM contratos WHERE id >= 10000 ORDER BY id;
SELECT id, contrato_id, periodo, monto FROM pagos WHERE id >= 10000 ORDER BY id;

-- 5) Huérfanos: las tres consultas deben devolver 0 filas antes del PASO 2.
SELECT p.id AS pago_sin_contrato
  FROM pagos p LEFT JOIN contratos c ON c.id = p.contrato_id
 WHERE c.id IS NULL;
SELECT c.id AS contrato_sin_inquilino
  FROM contratos c LEFT JOIN inquilinos i ON i.id = c.inquilino_id
 WHERE i.id IS NULL;
SELECT c.id AS contrato_sin_propiedad
  FROM contratos c LEFT JOIN propiedades p ON p.id = c.propiedad_id
 WHERE p.id IS NULL;

-- ============ PASO 2 (OPCIONAL): RENUMERAR OUTLIERS — COMENTADO ==============
-- Solo valor cosmético E invalida los números de comprobantes ya emitidos
-- (PDF, WhatsApp, emails citan "Transacción #30001", etc.). Además, sin la
-- migración AUTO_ID_CACHE = 1 los próximos ids vuelven a saltar de a 30000:
-- ejecutar PRIMERO backend/saneamiento_auto_id_cache.py --aplicar.
-- Mapeo de EJEMPLO para el caso observado (inquilinos [1,2,30001],
-- contratos [1,30001,30002], pagos [1,2,30001,60001]): AJUSTAR los pares
-- viejo -> nuevo a lo que muestre el PASO 0, con cada destino LIBRE.
--
-- Pre-vuelo (descomentar; todo debe dar 0 = destino libre):
-- SELECT COUNT(*) AS colision_inquilino_3 FROM inquilinos WHERE id = 3;
-- SELECT COUNT(*) AS colision_contrato_2 FROM contratos WHERE id = 2;
-- SELECT COUNT(*) AS colision_contrato_3 FROM contratos WHERE id = 3;
-- SELECT COUNT(*) AS colision_pago_3 FROM pagos WHERE id = 3;
-- SELECT COUNT(*) AS colision_pago_4 FROM pagos WHERE id = 4;
--
-- START TRANSACTION;
-- SET FOREIGN_KEY_CHECKS = 0;
-- -- Inquilinos: 30001 -> 3 (hija: contratos.inquilino_id).
-- UPDATE contratos SET inquilino_id = 3 WHERE inquilino_id = 30001;
-- UPDATE inquilinos SET id = 3 WHERE id = 30001;
-- -- Contratos: 30001 -> 2, 30002 -> 3 (hija: pagos.contrato_id).
-- UPDATE pagos SET contrato_id = 3 WHERE contrato_id = 30002;
-- UPDATE contratos SET id = 2 WHERE id = 30001;
-- UPDATE contratos SET id = 3 WHERE id = 30002;
-- -- Pagos: 30001 -> 3, 60001 -> 4 (sin hijas: nada referencia pagos.id).
-- UPDATE pagos SET id = 3 WHERE id = 30001;
-- UPDATE pagos SET id = 4 WHERE id = 60001;
-- SET FOREIGN_KEY_CHECKS = 1;
-- -- Post-vuelo (todo debe dar 0; si no, ROLLBACK en lugar de COMMIT):
-- SELECT COUNT(*) AS pagos_sin_contrato FROM pagos p LEFT JOIN contratos c ON c.id = p.contrato_id WHERE c.id IS NULL;
-- SELECT COUNT(*) AS contratos_sin_inquilino FROM contratos c LEFT JOIN inquilinos i ON i.id = c.inquilino_id WHERE i.id IS NULL;
-- SELECT COUNT(*) AS contratos_sin_propiedad FROM contratos c LEFT JOIN propiedades p ON p.id = c.propiedad_id WHERE p.id IS NULL;
-- COMMIT;
