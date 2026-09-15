from decimal import Decimal
from app import create_app, db
from app.models import Propiedad, Inquilino, Contrato, Pago
from app.services import (
    propiedad_service,
    inquilino_service,
    contrato_service,
    pago_service
)

app = create_app()

def run_seed():
    with app.app_context():
        print("🌱 Iniciando carga de datos iniciales...")

        # 0. Limpieza previa para evitar colisiones por DNI único o IDs
        Pago.query.delete()
        Contrato.query.delete()
        Propiedad.query.delete()
        Inquilino.query.delete()
        db.session.commit()
        print("🧹 Tablas limpiadas.")

        # 1. Crear Propiedades (recibe diccionario data)
        p1 = propiedad_service.crear_propiedad({
            "direccion": "Av. 25 de Mayo 450, Dpto 3B",
            "tipo": "Departamento",
            "precio_base": Decimal("280000.00")
        })
        p2 = propiedad_service.crear_propiedad({
            "direccion": "Calle España 1120",
            "tipo": "Casa",
            "precio_base": Decimal("450000.00")
        })
        p3 = propiedad_service.crear_propiedad({
            "direccion": "Av. Gutnisky 2100, Local 4",
            "tipo": "Local Comercial",
            "precio_base": Decimal("350000.00")
        })
        print("✅ 3 propiedades creadas.")

        # 2. Crear Inquilinos (recibe diccionario data)
        i1 = inquilino_service.crear_inquilino({
            "nombre": "Carlos",
            "apellido": "Fernández",
            "dni": "34567890",
            "telefono": "3704123456",
            "email": "carlos.fernandez@example.com"
        })
        i2 = inquilino_service.crear_inquilino({
            "nombre": "Laura",
            "apellido": "Gómez",
            "dni": "38901234",
            "telefono": "3704987654",
            "email": "laura.gomez@example.com"
        })
        print("✅ 2 inquilinos creados.")

        # 3. Crear Contrato (recibe parámetros individuales)
        c1 = contrato_service.crear_contrato(
            propiedad_id=p1.id,
            inquilino_id=i1.id,
            fecha_inicio="2026-08-01",
            fecha_fin="2028-07-31",
            monto_mensual=Decimal("280000.00")
        )
        print(f"✅ Contrato #{c1.id} creado (Propiedad #{p1.id} pasó a alquilada).")

        # 4. Registrar Pagos (recibe parámetros individuales)
        pago_service.registrar_pago(
            contrato_id=c1.id,
            monto=Decimal("280000.00"),
            fecha_pago="2026-08-05",
            periodo="2026-08",
            medio_pago="transferencia"
        )
        pago_service.registrar_pago(
            contrato_id=c1.id,
            monto=Decimal("280000.00"),
            fecha_pago="2026-09-04",
            periodo="2026-09",
            medio_pago="transferencia"
        )
        print(f"✅ 2 pagos registrados para el contrato #{c1.id}.")
        print("🚀 Carga completada con éxito.")

if __name__ == "__main__":
    run_seed()