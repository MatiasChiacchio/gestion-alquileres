"""Exporta los modelos de dominio del sistema."""
from app.models.propiedad import Propiedad
from app.models.inquilino import Inquilino
from app.models.contrato import Contrato
from app.models.pago import Pago

__all__ = ["Propiedad", "Inquilino", "Contrato", "Pago"]
