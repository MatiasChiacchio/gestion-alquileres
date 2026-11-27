import os
import sys
from decimal import Decimal
from urllib.parse import urlparse

from app import create_app, db
from app.models import Propiedad, Inquilino, Contrato, Pago
from app.services import (
    propiedad_service,
    inquilino_service,
    contrato_service,
    pago_service
)

BANDERA_FORZAR_PRODUCTIVO = "--force-production"
BANDERA_SIN_CONFIRMAR = "--yes"
HOSTS_LOCALES = {"localhost", "127.0.0.1", "::1"}


def _host_base_datos() -> str:
    """Extrae el host de DATABASE_URL (vacío si es SQLite local)."""
    try:
        return (urlparse(os.getenv("DATABASE_URL", "")).hostname or "").lower()
    except ValueError:
        return ""


def _verificar_guardia_entorno() -> None:
    """Bloquea el semillado destructivo fuera del entorno local de desarrollo."""
    forzar = BANDERA_FORZAR_PRODUCTIVO in sys.argv
    if os.getenv("FLASK_ENV", "development").lower() == "production" and not forzar:
        print("Abortado: seed.py no se ejecuta en producción sin --force-production.")
        raise SystemExit(1)
    host = _host_base_datos()
    if host and host not in HOSTS_LOCALES and not forzar:
        print(f"Abortado: host de base de datos no local ({host}); use --force-production para continuar.")
        raise SystemExit(1)
    if BANDERA_SIN_CONFIRMAR not in sys.argv and not forzar:
        try:
            respuesta = input("ADVERTENCIA: Esto borrará la base de datos. ¿Continuar? (s/N): ")
        except EOFError:
            respuesta = "n"
        if respuesta.strip().lower() not in ("s", "sí", "si", "y", "yes"):
            print("Operación cancelada.")
            raise SystemExit(1)

app = None

def run_seed():
    with app.app_context():
        print("🌱 Iniciando carga de datos iniciales (sugerido en multi-tenant: flask poblar-demo)...")

        # 0. Limpieza previa para evitar colisiones por DNI único o IDs
        Pago.query.delete()
        Contrato.query.delete()
        Propiedad.query.delete()
        Inquilino.query.delete()
        db.session.commit()
        print("🧹 Tablas limpiadas.")

        # 1. Crear Propiedades (recibe diccionario data)
        p1 = propiedad_service.crear_propiedad({
            "provincia": "Formosa",
            "localidad": "Formosa",
            "direccion": "Av. 25 de Mayo 450",
            "tipo": "Departamento",
            "piso": "3",
            "numero_depto": "B",
            "torre": "1",
            "expensas": Decimal("35000.00"),
            "precio_base": Decimal("280000.00")
        }, cuenta_id=1)
        p2 = propiedad_service.crear_propiedad({
            "provincia": "Formosa",
            "localidad": "Formosa",
            "direccion": "Calle España 1120",
            "tipo": "Casa",
            "precio_base": Decimal("450000.00")
        }, cuenta_id=1)
        p3 = propiedad_service.crear_propiedad({
            "provincia": "Formosa",
            "localidad": "Clorinda",
            "direccion": "Av. Gutnisky 2100, Local 4",
            "tipo": "Local Comercial",
            "precio_base": Decimal("350000.00")
        }, cuenta_id=1)
        print("✅ 3 propiedades creadas.")

        # 2. Crear Inquilinos (recibe diccionario data)
        i1 = inquilino_service.crear_inquilino({
            "nombre": "Carlos",
            "apellido": "Fernández",
            "dni": "34567890",
            "telefono": "3704123456",
            "email": "carlos.fernandez@example.com"
        }, cuenta_id=1)
        i2 = inquilino_service.crear_inquilino({
            "nombre": "Laura",
            "apellido": "Gómez",
            "dni": "38901234",
            "telefono": "3704987654",
            "email": "laura.gomez@example.com"
        }, cuenta_id=1)
        print("✅ 2 inquilinos creados.")

        # 3. Crear Contrato (recibe parámetros individuales)
        c1 = contrato_service.crear_contrato(
            propiedad_id=p1.id,
            inquilino_id=i1.id,
            fecha_inicio="2026-08-01",
            fecha_fin="2028-07-31",
            monto_mensual=Decimal("280000.00"),
            cuenta_id=1,
        )
        print(f"✅ Contrato #{c1.id} creado (Propiedad #{p1.id} pasó a alquilada).")

        # 4. Registrar Pagos (recibe parámetros individuales)
        pago_service.registrar_pago(
            contrato_id=c1.id,
            monto=Decimal("280000.00"),
            fecha_pago="2026-08-05",
            periodo="2026-08",
            medio_pago="transferencia",
            cuenta_id=1,
        )
        pago_service.registrar_pago(
            contrato_id=c1.id,
            monto=Decimal("280000.00"),
            fecha_pago="2026-09-04",
            periodo="2026-09",
            medio_pago="transferencia",
            cuenta_id=1,
        )
        print(f"✅ 2 pagos registrados para el contrato #{c1.id}.")
        print("🚀 Carga completada con éxito.")

if __name__ == "__main__":
    _verificar_guardia_entorno()
    app = create_app()
    run_seed()