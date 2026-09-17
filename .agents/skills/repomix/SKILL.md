---
name: repomix
description: "Empaqueta repositorios o subdirectorios en un único archivo estructurado optimizado para LLMs."
---

# Repomix Skill

Usa repomix para compilar el código del proyecto en un solo archivo respetando las exclusiones de .gitignore.

### Comandos de ejecución:
- Empaquetar todo el repositorio:
  repomix
- Empaquetar solo el backend:
  repomix --include "backend/**"
- Empaquetar solo componentes frontend:
  repomix --include "frontend/src/**"
- Generar salida en formato Markdown:
  repomix --style markdown
