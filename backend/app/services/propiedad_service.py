"""Servicio de dominio para Propiedades.

Encapsula toda la lógica de negocio y persistencia de propiedades:
validación de tipos, conversión monetaria a Decimal y control de
contratos activos antes de eliminar. Es la única capa que ejecuta
commit() y rollback().
"""
from decimal import Decimal, InvalidOperation

from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from app import db
from app.models.contrato import Contrato
from app.models.propiedad import Propiedad

ESTADOS_PROPIEDAD = ("disponible", "alquilada", "mantenimiento")

# Longitud máxima del motivo de mantenimiento (alineada con la columna).
LONGITUD_MAX_MOTIVO_MANTENIMIENTO = 255

# Tipos de inmueble admitidos en altas y ediciones (canónicos para la UI).
# Se comparan en forma insensible a mayúsculas y se persiste el canónico.
TIPOS_PROPIEDAD = ("Departamento", "Casa", "Local Comercial", "Garage")
_TIPOS_PROPIEDAD_NORMALIZADOS = {t.strip().lower(): t for t in TIPOS_PROPIEDAD}


def _convertir_precio(valor) -> Decimal:
    """Convierte un valor monetario a Decimal(12, 2) sin usar float."""
    if valor is None:
        raise ValueError("El precio base es obligatorio.")
    try:
        precio = Decimal(str(valor)).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        raise ValueError("El precio base debe ser un número válido con hasta 2 decimales.")
    if precio < Decimal("0.00"):
        raise ValueError("El precio base no puede ser negativo.")
    return precio


def _convertir_expensas(valor):
    """Convierte expensas a Decimal(12, 2); acepta vacío/None como None."""
    if valor is None or (isinstance(valor, str) and not valor.strip()):
        return None
    try:
        expensas = Decimal(str(valor)).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        raise ValueError("Las expensas deben ser un número válido con hasta 2 decimales.")
    if expensas < Decimal("0.00"):
        raise ValueError("Las expensas no pueden ser negativas.")
    return expensas


def _normalizar_motivo_mantenimiento(valor):
    """Normaliza el motivo de mantenimiento; vacío/None retorna None."""
    if valor is None or (isinstance(valor, str) and not valor.strip()):
        return None
    if not isinstance(valor, str):
        raise ValueError("El motivo del mantenimiento debe ser texto.")
    motivo = valor.strip()
    if len(motivo) > LONGITUD_MAX_MOTIVO_MANTENIMIENTO:
        raise ValueError(
            "El motivo del mantenimiento no puede superar "
            f"{LONGITUD_MAX_MOTIVO_MANTENIMIENTO} caracteres."
        )
    return motivo


def _normalizar_texto_corto(valor, nombre_campo: str, longitud_maxima: int, obligatorio: bool = False):
    """Normaliza un campo de texto corto; vacío/None retorna None (o exige si es obligatorio)."""
    if valor is None or (isinstance(valor, str) and not valor.strip()):
        if obligatorio:
            raise ValueError(f"{nombre_campo} es obligatorio para departamentos.")
        return None
    if not isinstance(valor, str):
        raise ValueError(f"{nombre_campo} debe ser texto.")
    texto = valor.strip()
    if len(texto) > longitud_maxima:
        raise ValueError(f"{nombre_campo} no puede superar {longitud_maxima} caracteres.")
    return texto


def es_departamento(tipo) -> bool:
    """Indica si el tipo corresponde a un departamento (insensible a mayúsculas)."""
    return isinstance(tipo, str) and tipo.strip().lower() == "departamento"


def _texto(valor) -> str:
    """Texto plano sin espacios laterales (None/ausente → cadena vacía)."""
    if valor is None:
        return ""
    return str(valor).strip()


def direccion_completa(propiedad, incluir_ubicacion: bool = False) -> str:
    """Dirección legible con la unidad (piso / dpto. / torre) de la propiedad.

    Permite distinguir cada unidad de un mismo edificio (ej. "Moreno 1090"):
    los inmuebles de un mismo domicilio base se vuelven unívocos al anexar
    piso, número de departamento y torre cuando existen. Con
    ``incluir_ubicacion`` agrega localidad y provincia.

    Es una función de solo lectura y tolerante a filas históricas sin
    datos de unidad: en ese caso retorna únicamente la dirección base.
    """
    if propiedad is None:
        return ""
    base = _texto(getattr(propiedad, "direccion", None)) or "—"
    piso = _texto(getattr(propiedad, "piso", None))
    numero = _texto(getattr(propiedad, "numero_depto", None))
    torre = _texto(getattr(propiedad, "torre", None))
    partes = []
    if piso:
        partes.append(f"Piso {piso}")
    if numero:
        partes.append(f"Dpto. {numero}")
    if torre:
        partes.append(f"Torre {torre}")
    nucleo = f"{base} — {', '.join(partes)}" if partes else base
    if not incluir_ubicacion:
        return nucleo
    localidad = _texto(getattr(propiedad, "localidad", None))
    provincia = _texto(getattr(propiedad, "provincia", None))
    return ", ".join(parte for parte in (nucleo, localidad, provincia) if parte)


def _exigir_datos_departamento(tipo, piso, numero_depto) -> None:
    """Exige piso y número de unidad cuando la propiedad es un departamento."""
    if es_departamento(tipo):
        _normalizar_texto_corto(piso, "El piso", 10, obligatorio=True)
        _normalizar_texto_corto(numero_depto, "El número/departamento", 10, obligatorio=True)


def _validar_datos(datos: dict, es_actualizacion: bool = False) -> dict:
    """Valida tipos y valores de una propiedad. Retorna datos normalizados.

    Solo se leen las claves conocidas del modelo; las claves ajenas que
    envíen algunos formularios (ej. `ambientes`, `banios`, `superficie`,
    en 0, null o vacío) se ignoran sin error: la tabla no las persiste.
    """
    if not isinstance(datos, dict):
        raise ValueError("Los datos de la propiedad deben ser un diccionario.")
    normalizados = {}

    if "provincia" in datos or not es_actualizacion:
        provincia = datos.get("provincia")
        if not isinstance(provincia, str) or not provincia.strip():
            raise ValueError("La provincia es obligatoria y debe ser texto no vacío.")
        if len(provincia.strip()) > 100:
            raise ValueError("La provincia no puede superar 100 caracteres.")
        normalizados["provincia"] = provincia.strip()

    if "localidad" in datos or not es_actualizacion:
        localidad = datos.get("localidad")
        if not isinstance(localidad, str) or not localidad.strip():
            raise ValueError("La localidad es obligatoria y debe ser texto no vacío.")
        if len(localidad.strip()) > 100:
            raise ValueError("La localidad no puede superar 100 caracteres.")
        normalizados["localidad"] = localidad.strip()

    if "direccion" in datos or not es_actualizacion:
        direccion = datos.get("direccion")
        if not isinstance(direccion, str) or not direccion.strip():
            raise ValueError("La dirección es obligatoria y debe ser texto no vacío.")
        if len(direccion.strip()) > 255:
            raise ValueError("La dirección no puede superar 255 caracteres.")
        normalizados["direccion"] = direccion.strip()

    if "tipo" in datos:
        tipo = datos.get("tipo")
        if tipo is not None:
            if not isinstance(tipo, str):
                raise ValueError("El tipo debe ser texto.")
            if len(tipo.strip()) > 50:
                raise ValueError("El tipo no puede superar 50 caracteres.")
            texto_tipo = tipo.strip()
            if texto_tipo:
                canonico = _TIPOS_PROPIEDAD_NORMALIZADOS.get(texto_tipo.lower())
                if canonico is None:
                    raise ValueError(
                        f"Tipo inválido. Permitidos: {', '.join(TIPOS_PROPIEDAD)}."
                    )
                normalizados["tipo"] = canonico
            else:
                normalizados["tipo"] = None
        else:
            normalizados["tipo"] = None

    if "precio_base" in datos or not es_actualizacion:
        if "precio_base" not in datos and not es_actualizacion:
            raise ValueError("El precio base es obligatorio.")
        if "precio_base" in datos:
            normalizados["precio_base"] = _convertir_precio(datos.get("precio_base"))

    if "estado" in datos:
        estado = datos.get("estado")
        if estado not in ESTADOS_PROPIEDAD:
            raise ValueError(f"Estado inválido. Permitidos: {', '.join(ESTADOS_PROPIEDAD)}.")
        normalizados["estado"] = estado

    # Datos específicos de unidad: opcionales salvo que sea departamento,
    # donde piso y número son obligatorios (se exige en crear/actualizar
    # con los valores finales, incluyendo los ya persistidos).
    if "piso" in datos:
        normalizados["piso"] = _normalizar_texto_corto(datos.get("piso"), "El piso", 10)
    if "numero_depto" in datos:
        normalizados["numero_depto"] = _normalizar_texto_corto(
            datos.get("numero_depto"), "El número/departamento", 10
        )
    if "torre" in datos:
        normalizados["torre"] = _normalizar_texto_corto(datos.get("torre"), "La torre", 50)
    if "expensas" in datos:
        normalizados["expensas"] = _convertir_expensas(datos.get("expensas"))

    # Motivo del mantenimiento: texto libre opcional. La vigencia según el
    # estado se resuelve en crear/actualizar (fuera de 'mantenimiento' no aplica).
    if "motivo_mantenimiento" in datos:
        normalizados["motivo_mantenimiento"] = _normalizar_motivo_mantenimiento(
            datos.get("motivo_mantenimiento")
        )

    # Beneficiario del inmueble: entero existente o None (sin asignar).
    # La pertenencia a la misma cuenta se verifica en crear/actualizar,
    # donde se conoce el tenant efectivo.
    if "propietario_id" in datos:
        bruto = datos.get("propietario_id")
        if bruto is None or (isinstance(bruto, str) and not bruto.strip()):
            normalizados["propietario_id"] = None
        else:
            try:
                normalizados["propietario_id"] = int(bruto)
            except (TypeError, ValueError):
                raise ValueError("El propietario es inválido.")

    return normalizados


def _exigir_propietario_misma_cuenta(propietario_id, cuenta_id: int) -> None:
    """Lanza ValueError si el propietario no existe o es de otra cuenta."""
    if propietario_id is None:
        return
    from app.models.propietario import Propietario

    propietario = Propietario.query.filter_by(
        id=int(propietario_id), cuenta_id=int(cuenta_id)
    ).first()
    if propietario is None:
        raise ValueError(
            f"Propietario con id {propietario_id} no encontrado en su cuenta."
        )


def _resolver_cuenta_creacion(cuenta_id) -> int:
    """Cuenta para altas: explícita o g.cuenta_id (fail-closed sin fallback)."""
    if cuenta_id is not None:
        try:
            return int(cuenta_id)
        except (TypeError, ValueError):
            raise ValueError("La cuenta es inválida.")
    try:
        from flask import g, has_app_context

        if has_app_context():
            valor = getattr(g, "cuenta_id", None)
            if valor is not None:
                return int(valor)
    except (TypeError, ValueError, RuntimeError):
        pass
    raise ValueError("Cuenta de sesión no resuelta.")


def _exigir_cuenta_existente(cuenta_id: int) -> None:
    """Lanza ValueError si la cuenta propietaria no existe."""
    from app.models.cuenta import Cuenta

    if db.session.get(Cuenta, int(cuenta_id)) is None:
        raise ValueError(f"Cuenta con id {cuenta_id} no encontrada.")


def _error_persistencia(accion: str, exc: SQLAlchemyError) -> ValueError:
    """Convierte un error del driver en ValueError (la ruta responde 400).

    Cubre fallos que no son IntegrityError: ej. un ENUM histórico en
    MySQL/MariaDB que rechaza 'Garage' lanza DataError (truncamiento), que
    sin este mapeo escaparía como 500. El detalle del driver viaja en el
    mensaje para diagnóstico; la ruta lo expone como {"error": ...}.
    """
    db.session.rollback()
    detalle = getattr(exc, "orig", None) or exc
    return ValueError(f"No se pudo {accion} la propiedad: {detalle}")


def listar_propiedades(estado: str | None = None, cuenta_id: int | None = None) -> list[Propiedad]:
    """Lista propiedades, opcionalmente filtradas por estado y cuenta."""
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    consulta = Propiedad.query
    if cuenta_id is not None:
        consulta = consulta.filter_by(cuenta_id=int(cuenta_id))
    if estado is not None:
        if estado not in ESTADOS_PROPIEDAD:
            raise ValueError(f"Estado inválido. Permitidos: {', '.join(ESTADOS_PROPIEDAD)}.")
        consulta = consulta.filter_by(estado=estado)
    return consulta.order_by(Propiedad.id.desc()).all()


def obtener_propiedad_por_id(propiedad_id: int, cuenta_id: int | None = None) -> Propiedad:
    """Obtiene una propiedad por id o lanza ValueError si no existe.

    Con cuenta_id, el registro debe pertenecer a esa cuenta (404 multi-tenant).
    Sin cuenta_id se rechaza (fail-closed multi-tenant).
    """
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    propiedad = Propiedad.query.filter_by(
        id=propiedad_id, cuenta_id=int(cuenta_id)
    ).first()
    if propiedad is None:
        raise ValueError(f"Propiedad con id {propiedad_id} no encontrada.")
    return propiedad


def crear_propiedad(datos: dict, cuenta_id: int | None = None) -> Propiedad:
    """Crea una propiedad validada con precio en Decimal."""
    if not isinstance(datos, dict):
        raise ValueError("Los datos de la propiedad deben ser un diccionario.")
    datos = {k: v for k, v in datos.items() if k != "cuenta_id"}
    cuenta_resuelta = _resolver_cuenta_creacion(cuenta_id)
    _exigir_cuenta_existente(cuenta_resuelta)
    normalizados = _validar_datos(datos, es_actualizacion=False)
    _exigir_datos_departamento(
        normalizados.get("tipo"),
        normalizados.get("piso"),
        normalizados.get("numero_depto"),
    )
    _exigir_propietario_misma_cuenta(
        normalizados.get("propietario_id"), cuenta_resuelta
    )
    estado_inicial = normalizados.get("estado", "disponible")
    propiedad = Propiedad(
        cuenta_id=cuenta_resuelta,
        provincia=normalizados["provincia"],
        localidad=normalizados["localidad"],
        direccion=normalizados["direccion"],
        tipo=normalizados.get("tipo"),
        precio_base=normalizados["precio_base"],
        estado=estado_inicial,
        piso=normalizados.get("piso"),
        numero_depto=normalizados.get("numero_depto"),
        torre=normalizados.get("torre"),
        expensas=normalizados.get("expensas"),
        # El motivo solo tiene sentido mientras el estado sea mantenimiento.
        motivo_mantenimiento=(
            normalizados.get("motivo_mantenimiento")
            if estado_inicial == "mantenimiento"
            else None
        ),
        propietario_id=normalizados.get("propietario_id"),
    )
    try:
        db.session.add(propiedad)
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo crear la propiedad: {exc.orig}")
    except SQLAlchemyError as exc:
        raise _error_persistencia("crear", exc)
    except Exception:
        db.session.rollback()
        raise
    return propiedad


def actualizar_propiedad(propiedad_id: int, datos: dict, cuenta_id: int | None = None) -> Propiedad:
    """Actualiza parcialmente una propiedad existente."""
    if not isinstance(datos, dict):
        raise ValueError("Los datos de la propiedad deben ser un diccionario.")
    datos = {k: v for k, v in datos.items() if k != "cuenta_id"}
    propiedad = obtener_propiedad_por_id(propiedad_id, cuenta_id=cuenta_id)
    normalizados = _validar_datos(datos, es_actualizacion=True)
    tipo_final = normalizados.get("tipo", propiedad.tipo)
    # Si el tipo cambia desde departamento hacia otro, se limpian los datos
    # de unidad para no dejar información rancia (piso, depto, torre, expensas).
    if "tipo" in normalizados and not es_departamento(tipo_final) and es_departamento(propiedad.tipo):
        for campo in ("piso", "numero_depto", "torre", "expensas"):
            normalizados.setdefault(campo, None)
    _exigir_datos_departamento(
        tipo_final,
        normalizados.get("piso", propiedad.piso),
        normalizados.get("numero_depto", propiedad.numero_depto),
    )
    # Regla del motivo de mantenimiento: solo es vigente en ese estado.
    # - Mientras siga en mantenimiento se conserva si la edición es parcial.
    # - Al pasar a disponible/alquilada se limpia (no es historial).
    estado_final = normalizados.get("estado", propiedad.estado)
    if estado_final == "mantenimiento":
        if normalizados and "motivo_mantenimiento" not in normalizados:
            normalizados["motivo_mantenimiento"] = propiedad.motivo_mantenimiento
    elif "motivo_mantenimiento" in normalizados or "estado" in normalizados:
        normalizados["motivo_mantenimiento"] = None
    if not normalizados:
        raise ValueError("No hay campos válidos para actualizar.")
    if "propietario_id" in normalizados:
        _exigir_propietario_misma_cuenta(
            normalizados.get("propietario_id"),
            cuenta_id if cuenta_id is not None else propiedad.cuenta_id,
        )
    # Impedir marcar como disponible una propiedad con contrato activo.
    if normalizados.get("estado") == "disponible":
        consulta_activo = Contrato.query.filter_by(propiedad_id=propiedad.id, estado="activo")
        if cuenta_id is not None:
            consulta_activo = consulta_activo.filter_by(cuenta_id=int(cuenta_id))
        activo = consulta_activo.first()
        if activo is not None:
            raise ValueError(
                "No se puede marcar como disponible: la propiedad tiene un contrato activo."
            )
    for campo, valor in normalizados.items():
        setattr(propiedad, campo, valor)
    try:
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo actualizar la propiedad: {exc.orig}")
    except SQLAlchemyError as exc:
        raise _error_persistencia("actualizar", exc)
    except Exception:
        db.session.rollback()
        raise
    return propiedad


def actualizar_expensas(propiedad_id: int, monto, cuenta_id: int | None = None) -> Propiedad:
    """Actualiza el monto habitual (base) de expensas de una propiedad.

    Semántica de negocio:
    - El valor es la referencia vigente de la unidad y admite ``0`` (sin
      expensas); solo se rechazan importes negativos o no numéricos.
    - Impacta en los cobros **futuros/pendientes**: `pago_service` lee
      `propiedad.expensas` al calcular el exigible de cada período, por lo
      que el próximo período pendiente toma el nuevo importe.
    - **No** altera retroactivamente pagos ya registrados: cada `Pago`
      conserva su `monto` histórico y sus comprobantes emitidos.
    - Se permite con contrato activo: el inquilino sigue en la unidad y las
      expensas suelen actualizarse por expensas reales del consorcio.

    El cambio de monto no requiere justificación ni modifica el canon.
    """
    propiedad = obtener_propiedad_por_id(propiedad_id, cuenta_id=cuenta_id)
    propiedad.expensas = _convertir_expensas(monto)
    try:
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudieron actualizar las expensas: {exc.orig}")
    except SQLAlchemyError as exc:
        raise _error_persistencia("actualizar", exc)
    except Exception:
        db.session.rollback()
        raise
    return propiedad


def eliminar_propiedad(propiedad_id: int, cuenta_id: int | None = None) -> None:
    """Elimina una propiedad si no tiene contratos activos ni historial."""
    propiedad = obtener_propiedad_por_id(propiedad_id, cuenta_id=cuenta_id)
    consulta_base = Contrato.query.filter_by(propiedad_id=propiedad.id)
    if cuenta_id is not None:
        consulta_base = consulta_base.filter_by(cuenta_id=int(cuenta_id))
    activo = consulta_base.filter_by(estado="activo").first()
    if activo is not None:
        raise ValueError(
            "No se puede eliminar: la propiedad tiene un contrato activo."
        )
    historial = consulta_base.first()
    if historial is not None:
        raise ValueError(
            "No se puede eliminar: la propiedad tiene contratos asociados en el historial."
        )
    try:
        db.session.delete(propiedad)
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo eliminar la propiedad: {exc.orig}")
    except SQLAlchemyError as exc:
        raise _error_persistencia("eliminar", exc)
    except Exception:
        db.session.rollback()
        raise


def _asegurar_columna_tipo_garage() -> None:
    """Garantiza que `propiedades.tipo` acepte 'Garage' en MySQL/MariaDB/TiDB.

    Si la columna histórica es un ENUM('Departamento', 'Casa', ...) o SET,
    se convierte a VARCHAR(50) NULL (igual que el modelo SQLAlchemy, cuyo
    `tipo` es nullable: la UI admite "Sin tipo"). Si la columna falta, se
    crea como VARCHAR(50) NULL. En SQLite no existe ENUM: se omite.
    Nunca propaga excepciones: un fallo aquí no debe romper el arranque.
    """
    try:
        from sqlalchemy import inspect, text

        if db.engine.dialect.name == "sqlite":
            return
        inspector = inspect(db.engine)
        columnas = {c["name"]: c for c in inspector.get_columns("propiedades")}
        columna = columnas.get("tipo")
        if columna is None:
            db.session.execute(text("ALTER TABLE propiedades ADD COLUMN tipo VARCHAR(50) NULL"))
            db.session.commit()
            return
        tipo_actual = str(columna.get("type", "")).upper()
        if "ENUM" in tipo_actual or "SET" in tipo_actual:
            db.session.execute(text("ALTER TABLE propiedades MODIFY COLUMN tipo VARCHAR(50) NULL"))
            db.session.commit()
    except Exception:
        db.session.rollback()


def asegurar_esquema_propiedades() -> None:
    """Migración defensiva: agrega ubicación y datos de departamento si faltan en 'propiedades'."""
    from sqlalchemy import inspect, text

    _asegurar_columna_tipo_garage()
    inspector = inspect(db.engine)
    existentes = [c["name"] for c in inspector.get_columns("propiedades")]
    es_sqlite = db.engine.dialect.name == "sqlite"
    agregados = {
        "provincia": "ADD COLUMN provincia VARCHAR(100)"
        if es_sqlite
        else "ADD COLUMN provincia VARCHAR(100) NULL",
        "localidad": "ADD COLUMN localidad VARCHAR(100)"
        if es_sqlite
        else "ADD COLUMN localidad VARCHAR(100) NULL",
        "piso": "ADD COLUMN piso VARCHAR(10)"
        if es_sqlite
        else "ADD COLUMN piso VARCHAR(10) NULL",
        "numero_depto": "ADD COLUMN numero_depto VARCHAR(10)"
        if es_sqlite
        else "ADD COLUMN numero_depto VARCHAR(10) NULL",
        "torre": "ADD COLUMN torre VARCHAR(50)"
        if es_sqlite
        else "ADD COLUMN torre VARCHAR(50) NULL",
        "expensas": "ADD COLUMN expensas NUMERIC(12, 2)"
        if es_sqlite
        else "ADD COLUMN expensas DECIMAL(12, 2) NULL",
        "motivo_mantenimiento": "ADD COLUMN motivo_mantenimiento VARCHAR(255)"
        if es_sqlite
        else "ADD COLUMN motivo_mantenimiento VARCHAR(255) NULL",
        "cuenta_id": "ADD COLUMN cuenta_id INTEGER DEFAULT 1"
        if es_sqlite
        else "ADD COLUMN cuenta_id INT NOT NULL DEFAULT 1",
        "propietario_id": "ADD COLUMN propietario_id INTEGER NULL"
        if es_sqlite
        else "ADD COLUMN propietario_id INT NULL",
    }
    for columna, clausula in agregados.items():
        if columna not in existentes:
            db.session.execute(text(f"ALTER TABLE propiedades {clausula}"))
    db.session.commit()
    if not es_sqlite:
        # Índice y FK hacia propietarios (idempotente por nombre).
        try:
            existentes_idx = [i["name"] for i in inspector.get_indexes("propiedades")]
        except Exception:
            existentes_idx = []
        if "ix_propiedades_propietario_id" not in existentes_idx:
            try:
                db.session.execute(
                    text("CREATE INDEX ix_propiedades_propietario_id ON propiedades (propietario_id)")
                )
                db.session.commit()
            except Exception:
                db.session.rollback()
        try:
            claves = [f["name"] for f in inspector.get_foreign_keys("propiedades")]
        except Exception:
            claves = []
        if "fk_propiedades_propietario" not in claves:
            try:
                db.session.execute(
                    text(
                        "ALTER TABLE propiedades ADD CONSTRAINT fk_propiedades_propietario "
                        "FOREIGN KEY (propietario_id) REFERENCES propietarios (id) ON DELETE SET NULL"
                    )
                )
                db.session.commit()
            except Exception:
                db.session.rollback()
    try:
        db.session.execute(text("UPDATE propiedades SET cuenta_id = 1 WHERE cuenta_id IS NULL"))
        db.session.commit()
    except Exception:
        db.session.rollback()
