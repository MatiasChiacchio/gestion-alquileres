from pathlib import Path
from dotenv import load_dotenv

# Carga explícita del archivo .env en la raíz de backend
env_path = Path(__file__).resolve().parent / ".env"
load_dotenv(dotenv_path=env_path)

from app import create_app

app = create_app()

if __name__ == "__main__":
    app.run(debug=True, port=5000)