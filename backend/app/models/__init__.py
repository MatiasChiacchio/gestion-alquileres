"""Exporta los modelos de dominio del sistema."""
from app.models.cuenta import Cuenta
from app.models.propietario import Propietario
from app.models.propiedad import Propiedad
from app.models.inquilino import Inquilino
from app.models.contrato import Contrato
from app.models.pago import Pago
from app.models.usuario import Usuario

__all__ = ["Cuenta", "Propietario", "Propiedad", "Inquilino", "Contrato", "Pago", "Usuario"]
