"""Centraliza las exportaciones de la capa de servicios."""
from app.services import alerta_service, auth_service, contrato_service, cuenta_service, demo_service, email_service, inquilino_service, mercadopago_service, pago_service, pdf_service, propiedad_service

__all__ = [
    "alerta_service",
    "auth_service",
    "contrato_service",
    "cuenta_service",
    "demo_service",
    "email_service",
    "inquilino_service",
    "mercadopago_service",
    "pago_service",
    "pdf_service",
    "propiedad_service",
]
