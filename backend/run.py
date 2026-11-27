import os
from pathlib import Path
from dotenv import load_dotenv

# Carga explícita del archivo .env en la raíz de backend
env_path = Path(__file__).resolve().parent / ".env"
load_dotenv(dotenv_path=env_path)

from app import create_app

app = create_app()

if __name__ == "__main__":
    debug_activo = os.getenv("FLASK_DEBUG", "0").strip().lower() in ("1", "true", "yes")
    app.run(debug=debug_activo, port=5000)