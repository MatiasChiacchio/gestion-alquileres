"""Poblado de prueba: cobros pendientes en mora (sin pagos al día).

Inserta 4 inquilinos con propiedades y contratos vigentes (estado
"activo") dejando el período anterior sin saldar (3 casos sin ningún
pago y 1 caso con pago parcial tardío), de modo que la bandeja
`listar_cobros_pendientes()` los reporte con `dias_retraso > 0`.

Nota de dominio: la tabla `pagos` no tiene columna de estado ni de
vencimiento; "PENDIENTE en mora" significa que el contrato activo
mantiene saldo impago en un período cuyo vencimiento (día de pago
pactado) ya pasó. La mora se calcula, no se almacena como estado.

Uso:
    .\\venv\\Scripts\\python.exe seed_mora.py [--force-production]

Es no destructivo e idempotente: omite los casos cuyo DNI ya exista.
"""
import os
import sys
from calendar import monthrange
from datetime import date, timedelta
from decimal import Decimal
from urllib.parse import urlparse

from app import create_app, db
from app.models import Contrato, Inquilino
from app.services import (
    contrato_service,
    inquilino_service,
    pago_service,
    propiedad_service,
)

BANDERA_FORZAR_PRODUCTIVO = "--force-production"
HOSTS_LOCALES = {"localhost", "127.0.0.1", "::1"}
DIA_PAGO = 10

# (nombre, apellido, dni, telefono, email, direccion, tipo, extras, canon, mora_diaria).
CASOS_MORA = [
    (
        "Ramón", "Cabrera", "90444111", "3704111222", "ramon.cabrera@example.com",
        "Av. Italia 1520", "Casa", {}, Decimal("320000.00"), Decimal("0.50"),
    ),
    (
        "Mirta", "Ayala", "90444222", "3704222333", "mirta.ayala@example.com",
        "Calle Belgrano 875", "departamento",
        {"piso": "2", "numero_depto": "B"}, Decimal("275000.00"), Decimal("1.00"),
    ),
    (
        "Héctor", "Duarte", "90444333", "3704333444", "hector.duarte@example.com",
        "Av. Gutnisky 3310, Local 2", "Local Comercial", {}, Decimal("390000.00"),
        Decimal("0.75"),
    ),
    (
        "Susana", "Ríos", "90444444", "3704444555", "susana.rios@example.com",
        "Calle Pringles 640", "departamento",
        {"piso": "5", "numero_depto": "C", "torre": "Torre 1"},
        Decimal("300000.00"), Decimal("1.50"),
    ),
]
# Índice del caso que registra un pago parcial tardío (el resto no paga).
INDICE_PAGO_PARCIAL = 3


def _verificar_guardia_entorno() -> None:
    """Bloquea el poblado fuera del entorno local de desarrollo."""
    forzar = BANDERA_FORZAR_PRODUCTIVO in sys.argv
    if os.getenv("FLASK_ENV", "development").lower() == "production" and not forzar:
        print("Abortado: seed_mora.py no se ejecuta en producción sin --force-production.")
        raise SystemExit(1)
    try:
        host = (urlparse(os.getenv("DATABASE_URL", "")).hostname or "").lower()
    except ValueError:
        host = ""
    if host and host not in HOSTS_LOCALES and not forzar:
        print(f"Abortado: host de base de datos no local ({host}).")
        raise SystemExit(1)


def _mes_anterior(primer_dia_mes: date) -> date:
    """Retorna el primer día del mes anterior al dado."""
    return (primer_dia_mes - timedelta(days=1)).replace(day=1)


def _sumar_meses(primer_dia_mes: date, meses: int) -> date:
    """Suma meses calendario conservando el día 1."""
    indice = (primer_dia_mes.year * 12 + primer_dia_mes.month - 1) + meses
    return date(indice // 12, indice % 12 + 1, 1)


def run_seed_mora() -> None:
    """Crea los casos de mora y reporta la bandeja resultante."""
    hoy = date.today()
    mes_corriente = hoy.replace(day=1)
    # Período en mora: mes anterior (vencimiento día 10 ya pasado).
    periodo_mora = _mes_anterior(mes_corriente).strftime("%Y-%m")
    # Período de historial: anterior al de mora, se registra pago en término.
    periodo_historial = _mes_anterior(_mes_anterior(mes_corriente)).strftime("%Y-%m")
    vencimiento_mora = date(
        int(periodo_mora[:4]), int(periodo_mora[5:7]),
        min(DIA_PAGO, monthrange(int(periodo_mora[:4]), int(periodo_mora[5:7]))[1]),
    )
    # Inicio día 1 (<= día de pago): evita la gracia de mes de alta.
    fecha_inicio = _mes_anterior(_mes_anterior(mes_corriente))
    fecha_fin = _sumar_meses(fecha_inicio, 24)

    print(f"[INFO] Hoy: {hoy.isoformat()} | Período en mora: {periodo_mora} "
          f"(vence {vencimiento_mora.isoformat()}) | Historial pago: {periodo_historial}")

    creados, omitidos = 0, 0
    for indice, caso in enumerate(CASOS_MORA):
        (nombre, apellido, dni, telefono, email, direccion, tipo, extras,
         canon, mora_diaria) = caso
        existente = Inquilino.query.filter_by(dni=dni).first()
        if existente is not None:
            print(f"[OMITIDO] {nombre} {apellido} (DNI {dni}) ya existe: caso omitido.")
            omitidos += 1
            continue
        propiedad = propiedad_service.crear_propiedad({
            "provincia": "Formosa",
            "localidad": "Formosa",
            "direccion": direccion,
            "tipo": tipo,
            "precio_base": canon,
            **extras,
        }, cuenta_id=1)
        inquilino = inquilino_service.crear_inquilino({
            "nombre": nombre,
            "apellido": apellido,
            "dni": dni,
            "telefono": telefono,
            "email": email,
        }, cuenta_id=1)
        contrato = contrato_service.crear_contrato(
            propiedad_id=propiedad.id,
            inquilino_id=inquilino.id,
            fecha_inicio=fecha_inicio.isoformat(),
            fecha_fin=fecha_fin.isoformat(),
            monto_mensual=canon,
            dia_pago=DIA_PAGO,
            porcentaje_mora_diaria=mora_diaria,
            cuenta_id=1,
        )
        # Historial: período previo pagado íntegro y en término.
        pago_service.registrar_pago(
            contrato_id=contrato.id,
            monto=canon,
            fecha_pago=f"{periodo_historial}-{DIA_PAGO:02d}",
            periodo=periodo_historial,
            medio_pago="transferencia",
            cuenta_id=1,
        )
        if indice == INDICE_PAGO_PARCIAL:
            # Mitad del canon 5 días tarde: persiste mora y deja saldo.
            pago_service.registrar_pago(
                contrato_id=contrato.id,
                monto=(canon / 2).quantize(Decimal("0.01")),
                fecha_pago=(vencimiento_mora + timedelta(days=5)).isoformat(),
                periodo=periodo_mora,
                medio_pago="efectivo",
                cuenta_id=1,
            )
            print(f"[OK] Contrato #{contrato.id} ({nombre} {apellido}): pago parcial tardío, "
                  f"saldo en mora para {periodo_mora}.")
        else:
            print(f"[OK] Contrato #{contrato.id} ({nombre} {apellido}): sin pagos en "
                  f"{periodo_mora}, canon íntegro en mora.")
        creados += 1

    print(f"\n[RESUMEN] Casos creados: {creados} | omitidos (ya existían): {omitidos}")

    # Verificación: la bandeja debe mostrarlos con días de atraso > 0.
    bandeja = pago_service.listar_cobros_pendientes(periodo_mora, cuenta_id=1)
    print(f"\n[VERIFICACION] Bandeja {bandeja['periodo']}: {len(bandeja['pendientes'])} cobro(s) pendiente(s).")
    for fila in bandeja["pendientes"]:
        print(f"   Contrato #{fila['contrato_id']} | {fila['inquilino_nombre']} | "
              f"saldo ${fila['saldo_pendiente']:,.2f} | "
              f"vence {fila['fecha_vencimiento']} | {fila['dias_retraso']} día(s) de mora | "
              f"interés est. ${fila['interes_mora_estimado']:,.2f}")
    dnis_casos = {caso[2] for caso in CASOS_MORA}
    contratos_casos = {
        c.id for c in Contrato.query.filter_by(estado="activo").all()
        if c.inquilino is not None and c.inquilino.dni in dnis_casos
    }
    en_mora = [f for f in bandeja["pendientes"]
               if f["contrato_id"] in contratos_casos and f["dias_retraso"] > 0]
    estado_final = "OK" if len(en_mora) == len(contratos_casos) and contratos_casos else "AVISO"
    print(f"\n[{estado_final}] "
          f"{len(en_mora)}/{len(contratos_casos)} contrato(s) de prueba en mora.")
    db.session.remove()


if __name__ == "__main__":
    _verificar_guardia_entorno()
    app = create_app()
    with app.app_context():
        run_seed_mora()
