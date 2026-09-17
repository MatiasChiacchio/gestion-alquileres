import os

from app import create_app

app = create_app()

if __name__ == "__main__":
    # En producción servir con waitress; nunca debug con FLASK_ENV=production o FLASK_DEBUG=0.
    es_produccion = os.getenv("FLASK_ENV", "development").lower() == "production"
    debug_apagado = os.getenv("FLASK_DEBUG", "") == "0"
    app.run(debug=not (es_produccion or debug_apagado), port=5000)