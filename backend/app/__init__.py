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
    CORS(app, resources={r"/api/*": {"origins": "*"}})

    from app.routes import registrar_rutas

    registrar_rutas(app)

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