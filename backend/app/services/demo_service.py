"""Servicio de poblado demo acotado a un único tenant.

Todo lo creado (propietario, propiedades, inquilinos, contratos y pagos)
se persiste con el mismo ``cuenta_id`` y jamás toca otras cuentas. Es
idempotente y no destructivo: ante re-ejecución reutiliza lo existente
(búsqueda por documento/dirección dentro de la cuenta) sin borrar nada.

Mapeo tenant: el tenant del sistema es la ``Cuenta`` (``cuenta_id``). No
existe columna ``slug`` en el esquema; el alias ``demo`` se resuelve por
coincidencia parcial del nombre (ej. ``--cuenta demo`` encuentra
``Inmobiliaria Demo``).
"""
from datetime import date, timedelta
from decimal import Decimal

from app import db
from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad
from app.models.propietario import Propietario
from app.services import (
    auth_service,
    contrato_service,
    cuenta_service,
    inquilino_service,
    pago_service,
    propiedad_service,
    propietario_service,
)
from app.utils.fechas import hoy_local

# Datos demo fijos: documentos y direcciones estables para idempotencia
# por cuenta (el DNI es único por cuenta, no global).
_PROPIETARIO_DEMO = {
    "nombre_completo": "Cartera Demo – Inmobiliaria",
    "dni_cuit": "30-71234567-9",
    "email": "cartera.demo@example.com",
    "telefono": "3704000000",
    "notas": "Cartera demo del tenant (poblar-demo).",
}
_PROPIEDADES_DEMO = (
    {
        "clave": "demo-depto",
        "provincia": "Formosa",
        "localidad": "Formosa",
        "direccion": "Av. 25 de Mayo 450, Depto 3B (Demo)",
        "tipo": "Departamento",
        "piso": "3",
        "numero_depto": "B",
        "torre": "1",
        "expensas": Decimal("35000.00"),
        "precio_base": Decimal("280000.00"),
    },
    {
        "clave": "demo-casa",
        "provincia": "Formosa",
        "localidad": "Formosa",
        "direccion": "Calle España 1120 (Demo)",
        "tipo": "Casa",
        "precio_base": Decimal("450000.00"),
    },
    {
        "clave": "demo-local",
        "provincia": "Formosa",
        "localidad": "Clorinda",
        "direccion": "Av. Gutnisky 2100, Local 4 (Demo)",
        "tipo": "Local Comercial",
        "precio_base": Decimal("350000.00"),
    },
)
_INQUILINOS_DEMO = (
    {
        "nombre": "Carlos",
        "apellido": "Fernández (Demo)",
        "dni": "40111222",
        "telefono": "3704123456",
        "email": "carlos.fernandez.demo@example.com",
    },
    {
        "nombre": "Laura",
        "apellido": "Gómez (Demo)",
        "dni": "40222333",
        "telefono": "3704987654",
        "email": "laura.gomez.demo@example.com",
    },
)


def resolver_cuenta_demo(
    cuenta_id: int | None = None,
    cuenta_nombre: str | None = None,
    email_usuario: str | None = None,
) -> Cuenta:
    """Resuelve el tenant demo de forma fail-closed (sin fallback global).

    Prioridad: ``cuenta_id`` > ``email`` > ``cuenta`` (nombre exacto y luego
    coincidencia parcial insensible a mayúsculas, por lo que ``demo``
    encuentra ``Inmobiliaria Demo``). Sin ningún dato lanza ValueError que
    exige indicar el tenant.
    """
    if cuenta_id is not None:
        try:
            return cuenta_service.obtener_cuenta(int(cuenta_id))
        except (TypeError, ValueError):
            raise ValueError("No existe la cuenta solicitada.")
    correo = (email_usuario or "").strip()
    if correo:
        try:
            usuario = auth_service.obtener_usuario_por_email(correo)
        except ValueError:
            raise ValueError(f"No existe usuario con email '{correo}'.")
        return cuenta_service.obtener_cuenta(usuario.cuenta_id)
    nombre = (cuenta_nombre or "").strip()
    if nombre:
        cuenta = Cuenta.query.filter_by(nombre=nombre).first()
        if cuenta is None:
            cuenta = (
                Cuenta.query.filter(Cuenta.nombre.ilike(f"%{nombre}%"))
                .order_by(Cuenta.id.asc())
                .first()
            )
        if cuenta is None:
            raise ValueError(
                f"No existe la cuenta '{nombre}'. "
                "Creela con: flask crear-propietario --nombre ... --email ... --password ..."
            )
        return cuenta
    raise ValueError("Debe indicar el tenant: use --cuenta-id, --cuenta o --email.")


def _mes_hace(meses_atras: int, base: date | None = None) -> date:
    """Primer día del mes ubicado N meses antes del mes base (hoy por defecto)."""
    hoy = base or hoy_local()
    indice = (hoy.year * 12 + hoy.month - 1) - int(meses_atras)
    return date(indice // 12, indice % 12 + 1, 1)


def _sumar_meses(primer_dia: date, meses: int) -> date:
    """Suma meses calendario conservando el día 1."""
    indice = (primer_dia.year * 12 + primer_dia.month - 1) + int(meses)
    return date(indice // 12, indice % 12 + 1, 1)


def _asegurar_propietario(cuenta_id: int) -> Propietario:
    """Reutiliza o crea el propietario demo dentro de la cuenta."""
    existente = Propietario.query.filter_by(
        cuenta_id=int(cuenta_id), dni_cuit=_PROPIETARIO_DEMO["dni_cuit"]
    ).first()
    if existente is not None:
        return existente
    return propietario_service.crear_propietario(
        dict(_PROPIETARIO_DEMO), cuenta_id=int(cuenta_id)
    )


def _asegurar_propiedades(cuenta_id: int, propietario_id: int) -> list[Propiedad]:
    """Reutiliza o crea las 3 propiedades demo dentro de la cuenta."""
    aseguradas: list[Propiedad] = []
    for datos in _PROPIEDADES_DEMO:
        existente = Propiedad.query.filter_by(
            cuenta_id=int(cuenta_id), direccion=datos["direccion"]
        ).first()
        if existente is not None:
            aseguradas.append(existente)
            continue
        datos_creacion = {k: v for k, v in datos.items() if k != "clave"}
        if datos.get("clave") == "demo-depto":
            datos_creacion["propietario_id"] = propietario_id
        aseguradas.append(
            propiedad_service.crear_propiedad(datos_creacion, cuenta_id=int(cuenta_id))
        )
    return aseguradas


def _asegurar_inquilinos(cuenta_id: int) -> list:
    """Reutiliza o crea los 2 inquilinos demo dentro de la cuenta."""
    asegurados = []
    for datos in _INQUILINOS_DEMO:
        existente = Inquilino.query.filter_by(
            cuenta_id=int(cuenta_id), dni=datos["dni"]
        ).first()
        if existente is not None:
            asegurados.append(existente)
            continue
        asegurados.append(
            inquilino_service.crear_inquilino(dict(datos), cuenta_id=int(cuenta_id))
        )
    return asegurados


def _asegurar_contrato(
    cuenta_id: int, propiedad: Propiedad, inquilino, inicio: date, fin: date
) -> Contrato:
    """Reutiliza el activo de la propiedad o crea uno nuevo en la cuenta."""
    existente = (
        Contrato.query.filter_by(
            cuenta_id=int(cuenta_id),
            propiedad_id=propiedad.id,
            estado="activo",
        )
        .order_by(Contrato.id.asc())
        .first()
    )
    if existente is not None:
        return existente
    return contrato_service.crear_contrato(
        propiedad_id=propiedad.id,
        inquilino_id=inquilino.id,
        fecha_inicio=inicio.isoformat(),
        fecha_fin=fin.isoformat(),
        monto_mensual=Decimal(str(propiedad.precio_base)),
        dia_pago=10,
        porcentaje_mora_diaria=Decimal("1.00"),
        cuenta_id=int(cuenta_id),
    )


def _base_total_contrato(contrato: Contrato) -> Decimal:
    """Total exigible mensual: canon + expensas de su propiedad (Decimal)."""
    canon = Decimal(str(contrato.monto_mensual))
    expensas = Decimal("0.00")
    try:
        propiedad = getattr(contrato, "propiedad", None)
        if propiedad is None:
            propiedad = db.session.get(Propiedad, int(contrato.propiedad_id))
        bruto = getattr(propiedad, "expensas", None)
        if bruto is not None:
            expensas = Decimal(str(bruto))
    except Exception:
        expensas = Decimal("0.00")
    return (canon + expensas).quantize(Decimal("0.01"))


def _asegurar_pagos(cuenta_id: int, contratos: list[Contrato]) -> list:
    """Registra el mes anterior pago en término por contrato (si falta).

    El mes corriente se deja pendiente a propósito para que la bandeja
    demo muestre cobros por gestionar. Fecha día 5 (previa al vencimiento
    día 10): sin mora y con base exacta, nunca excede el saldo.
    """
    periodo_anterior = _mes_hace(1).strftime("%Y-%m")
    asegurados = []
    for contrato in contratos:
        previos = pago_service.listar_pagos(
            contrato_id=contrato.id,
            periodo=periodo_anterior,
            cuenta_id=int(cuenta_id),
        )
        if previos:
            asegurados.extend(previos)
            continue
        base = _base_total_contrato(contrato)
        asegurados.append(
            pago_service.registrar_pago(
                contrato_id=contrato.id,
                monto=base,
                fecha_pago=f"{periodo_anterior}-05",
                periodo=periodo_anterior,
                medio_pago="transferencia",
                cuenta_id=int(cuenta_id),
            )
        )
    return asegurados


def poblar_datos_demo(cuenta_id: int) -> dict:
    """Asegura el juego demo completo dentro de la cuenta indicada.

    Crea 1 propietario, 3 propiedades (2 alquiladas + 1 disponible),
    2 inquilinos, 2 contratos activos y los pagos del mes anterior en
    término. Retorna totales asegurados por entidad. No borra ni toca
    ninguna otra cuenta.
    """
    cuenta = cuenta_service.obtener_cuenta(cuenta_id)
    identificador = int(cuenta.id)
    propietario = _asegurar_propietario(identificador)
    propiedades = _asegurar_propiedades(identificador, propietario.id)
    inquilinos = _asegurar_inquilinos(identificador)
    inicio = _mes_hace(2)
    fin = _sumar_meses(inicio, 24) - timedelta(days=1)
    contratos = [
        _asegurar_contrato(identificador, propiedades[0], inquilinos[0], inicio, fin),
        _asegurar_contrato(identificador, propiedades[1], inquilinos[1], inicio, fin),
    ]
    pagos = _asegurar_pagos(identificador, contratos)
    return {
        "cuenta_id": identificador,
        "propietarios": 1,
        "propiedades": len(propiedades),
        "inquilinos": len(inquilinos),
        "contratos": len(contratos),
        "pagos": len(pagos),
    }
