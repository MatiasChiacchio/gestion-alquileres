"""Centraliza las exportaciones de la capa de servicios."""
from app.services import contrato_service, inquilino_service, pago_service, pdf_service, propiedad_service

__all__ = [
    "contrato_service",
    "inquilino_service",
    "pago_service",
    "pdf_service",
    "propiedad_service",
]
