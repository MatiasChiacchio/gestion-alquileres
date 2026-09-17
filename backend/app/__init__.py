from flask import Flask, jsonify
from flask_sqlalchemy import SQLAlchemy
from flask_cors import CORS
from sqlalchemy import text
from app.config import Config

db = SQLAlchemy()

def create_app(config_class=Config):
    app = Flask(__name__)
    app.config.from_object(config_class)

    db.init_app(app)
    CORS(
        app,
        resources={
            r"/api/*": {
                "origins": app.config["CORS_ORIGINS"],
                "methods": ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
                "allow_headers": ["Content-Type", "Authorization"],
            }
        },
    )

    from app.routes import registrar_rutas

    registrar_rutas(app)

    with app.app_context():
        try:
            db.create_all()
            from app.services import auth_service

            auth_service.asegurar_esquema_usuarios()
            auth_service.asegurar_usuario_inicial()
        except Exception as exc:
            print(f"Aviso: no se pudo inicializar la base de datos: {exc}")

    @app.route("/api/health", methods=["GET"])
    def health_check():
        try:
            db.session.execute(text("SELECT 1"))
            db_status = "conectada"
        except Exception as e:
            return jsonify({
                "status": "error",
                "backend": "activo",
                "database": "desconectada",
                "error": str(e)
            }), 500

        return jsonify({
            "status": "ok",
            "backend": "activo",
            "database": db_status,
            "message": "Servidor Flask y MariaDB conectados exitosamente"
        }), 200

    return app