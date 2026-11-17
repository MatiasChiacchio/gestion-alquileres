# Diagnóstico de PRs de Dependabot (noviembre 2026)

Ramas revisadas localmente contra `main` (`8ec9762`): PR #6, PR #8 y PR #9.
El objetivo fue distinguir fallos reales de regresiones del baseline y dejar cada
rama en condiciones de mergearse o con un motivo técnico documentado para cerrarla.

## Resumen ejecutivo

| PR | Rama | Resultado | Acción |
| --- | --- | --- | --- |
| #6 | `dependabot/pip/backend/deprecated-3.0.0` | Incompatible con CI (Python 3.11) | **Cerrar** |
| #8 | `dependabot/npm_and_yarn/frontend/npm-parches-11c1300a7c` | Corregido y verde en build/audit | **Mergear** |
| #9 | `dependabot/pip/backend/python-parches-6403ae193e` | Corregido y verde en pytest/pip-audit/audit | **Mergear** |

> Nota: la suite real del backend colecciona y pasa **281 tests**, no 279.
> El número 279 no coincide con el estado actual de `main`.

## PR #6 — `Deprecated` 1.3.1 → 3.0.0

### Diagnóstico

`Deprecated` no se importa directamente en el backend: llega como dependencia
transitiva de `limits` (usado por Flask-Limiter). La v3.0.0 publica en PyPI:

```text
Requires-Python: >=3.12
```

En cambio, el workflow `security-audit.yml` ejecuta `pip-audit` con
`actions/setup-python@v5` y `python-version: '3.11'`. El job falla al resolver
las dependencias, antes de auditar:

```text
ERROR: Ignored the following versions that require a different python version:
3.0.0 Requires-Python >=3.12
ERROR: No matching distribution found for Deprecated==3.0.0
##[error]Process completed with exit code 1.
```

Referencia del run: job `pip-audit (backend)` del 2026-10-23
(`actions/runs/39886140077`).

### Por qué `pytest` local no lo detecta

El venv de desarrollo corre Python 3.14.7, por lo que instala la v3.0.0 y los
281 tests pasan. Ese resultado no representa al CI, que corre 3.11. La
incompatibilidad es de plataforma, no de API: no alcanza con corregir un import.

### Decisión

**Cerrar el PR #6.** No conviene subir el runtime ni el CI a Python 3.12 sólo
para una dependencia transitiva de un decorador de deprecaciones. `Deprecated`
1.3.1 no tiene vulnerabilidades conocidas y `pip-audit` pasa con esa versión
(ver PR #9). Si en el futuro se migra el backend a Python 3.12+, el bump puede
reabrirse.

## PR #9 — grupo `python-parches` (13 actualizaciones)

### Diagnóstico

- `pytest`: **281 passed** con las 13 dependencias actualizadas.
- `pip-audit --strict`: **sin vulnerabilidades**.
- El fallo real del CI no era `pytest`: era el job `npm audit (frontend)`, que
  corre también en este PR por el filtro `paths` del workflow y fallaba por
  avisos preexistentes en `main`.
- No hubo una dependencia Python conflictiva que degradar. Todas las versiones
  actualizadas soportan Python 3.11 (`SQLAlchemy 2.1.6` y `pycparser 3.12`
  declaran `>=3.11`; el resto `>=3.9`/`>=3.10`). El propio job `pip-audit` del
  PR pasó en el runner 3.11.17.
- El bump de `brotli` 1.2.0 → 1.2.1 de este PR es justamente el que elimina el
  CVE que hacía fallar `pip-audit` en `main` y en el PR #8
  (`PYSEC-2026-4322` / `CVE-2026-111497`).

### Corrección aplicada

Se actualizaron sólo las transitivas de npm que disparaban los dos avisos altos
del job de frontend:

- `follow-redirects` 1.16.1 → 1.16.2 (`GHSA-mrwp-f3q8-3g9p`, vía `axios`).
- `zod` 4.6.5 → 4.6.7 (`GHSA-mrhx-c7xc-m3w5`, vía `eslint-plugin-react-hooks`).

No se modificó `package.json` ni código de la aplicación. `npm audit
--audit-level=high` pasa (quedan 4 avisos moderados de `minimatch`/ESLint, por
debajo del umbral del CI). `npm run build` pasa.

## PR #8 — grupo `npm-parches` (frontend)

### Diagnóstico de los tres comandos

- `npm run build`: **pasa** (Vite 8.3.5, 2149 módulos, sin errores).
- `npm run lint`: **falla con 17 errores y 1 warning en 8 archivos**. El
  resultado es idéntico al baseline de `main` con `eslint@10.10.0`; no lo
  introduce el bump de Dependabot. Son reglas nuevas de `eslint-plugin-react-hooks`
  (`set-state-in-effect`, `refs`) y `react-refresh/only-export-components`.
- Los checks reales que fallaban en GitHub eran:
  - `npm audit (frontend)`: `follow-redirects` 1.16.1 (alto) y `zod` 4.6.5 (alto).
  - `pip-audit (backend)`: `brotli` 1.2.0 con `CVE-2026-111497`.

### Corrección aplicada

- `frontend/package-lock.json`: `follow-redirects` 1.16.2, `zod` 4.6.7 y
  `eslint` 10.14.0 (dentro de `^10.13.0`), resueltos con `npm audit fix`.
- `backend/requirements.txt`: `brotli` 1.2.0 → 1.2.1, alineado con el PR #9.

`pytest`: **281 passed**. `npm run build`: pasa. `npm audit --audit-level=high`:
pasa (sólo quedan moderados). No se tocó ninguno de los 8 archivos con deuda de
ESLint.

### Sobre el lint

No conviene corregir el lint dentro de un PR de dependencias: son 8 archivos y
reglas de React Compiler que requieren revisar comportamiento, no sólo estilo.
Además el workflow de CI actual no ejecuta `npm run lint`; el fallo reportado
era de auditoría. Se recomienda un PR aparte de refactor/limpieza de hooks.

Archivos con deuda de lint (idénticos en `main`):

```text
src/components/ModalComprobante.jsx
src/components/PropietarioModal.jsx
src/components/RendicionMensualModal.jsx
src/pages/InquilinosPage.jsx
src/pages/PagosHistorialPage.jsx
src/pages/PagosPage.jsx
src/pages/PropietariosPage.jsx
src/pages/UsuariosPage.jsx
```

## Orden de merge sugerido

1. **PR #9** primero: deja `brotli` 1.2.1 (fix del CVE) y las transitivas npm
   sanas.
2. Rebase automático de **PR #8** sobre `main`; el diff de `brotli` quedará
   vacío y el lockfile puede requerir resolver el conflicto trivial de las
   mismas líneas de `follow-redirects`/`zod`.
3. **PR #6**: cerrar sin merge.

## Comandos de verificación usados

```powershell
# Backend (siempre con el venv del proyecto)
cd backend
.\venv\Scripts\python.exe -m pip install -r requirements.txt
.\venv\Scripts\python.exe -m pytest -q
.\venv\Scripts\python.exe -m pip_audit --requirement requirements.txt --strict

# Frontend
cd frontend
npm ci
npm run build
npm run lint
npm audit --audit-level=high
```

## Actualización — 14 de noviembre de 2026

Segunda tanda de PRs (creados el 2026-11-09). `main` avanzó con los commits de
perfil y privacidad, por lo que la suite del backend ya colecciona **308 tests**
(los 281 anteriores correspondían a la base de `8ec9762`).

| PR | Rama | Resultado | Acción |
| --- | --- | --- | --- |
| #10 | `dependabot/pip/backend/python-parches-7c9b5274e1` | 281 tests verdes en su base, `pip-audit` OK | **Mergeado** (squash `7fd599f`) |
| #12 | `dependabot/npm_and_yarn/frontend/npm-parches-10e9bbb5cc` | `npm ci` + build OK, audit con 3 moderados | **Mergeado** (squash `12565fc`) |
| #11 | `dependabot/pip/backend/deprecated-3.0.1` | `pip-audit` falla al resolver | **Cerrado** |

### PR #10 — `python-parches` (3 actualizaciones)

`cloudinary` 1.46.3 → 1.47.0, `resend` 2.50.1 → 2.52.0 y `SQLAlchemy`
2.1.6 → 2.1.8. Las tres soportan Python 3.11 y `resend` 2.52.0 requiere
`requests >= 2.33.0`, que el proyecto ya cumplía con 2.34.2. Verificado con
`pytest -q` en un worktree sobre la base del PR: **281 passed**. No toca
`Deprecated`, así que no arrastra el problema del #11.

### PR #12 — `npm-parches` (6 actualizaciones)

`@tailwindcss/vite`, `tailwindcss` (4.3.4), `vite` (8.3.6),
`@vitejs/plugin-react` (6.2.1), `globals` (17.14.0) y `lucide-react`
(1.65.0 → 1.70.0). Verificado con `npm ci` + `npm run build` en worktree:
build correcto. `npm audit --audit-level=high` pasa con **3 moderados** de
`minimatch` vía ESLint. `eslint` sigue con **17 errores + 1 warning**, la misma
deuda preexistente de `main`; el bump no la modifica.

`lucide-react` 1.68 renombró `*-warning`/`*-alert` a `*-exclamation-point`, y en
1.70.0 los nombres canónicos son `TriangleExclamationPoint`,
`CircleExclamationPoint` y `OctagonExclamationPoint` (`TriangleAlert`,
`CircleAlert` y `OctagonAlert` ya son alias deprecados). Se migraron las 15
exportaciones deprecadas que usaba el frontend, sin cambios de glifo ni de
comportamiento:

| Alias deprecado | Nombre canónico |
| --- | --- |
| `AlertCircle`, `CircleAlert` | `CircleExclamationPoint` |
| `AlertTriangle` | `TriangleExclamationPoint` |
| `OctagonAlert` | `OctagonExclamationPoint` |
| `CheckCircle2` | `CircleCheck` |
| `XCircle` | `CircleX` |
| `PlusCircle` | `CirclePlus` |
| `Trash2` | `Trash` |
| `Edit` | `SquarePen` |
| `Home` | `House` |
| `History` | `RotateCcwClock` |
| `Loader2` | `LoaderCircle` |
| `MoreVertical` | `EllipsisVertical` |
| `Building2` | `BuildingComplex` |
| `FileQuestion` | `FileQuestionMark` |

Se mantuvo el literal `'Home'` de `ActionMenu.jsx` (`evento.key === 'Home'`),
que es una tecla del DOM y no un icono. Verificado con `npm run build` y
`eslint` (17 errores + 1 warning, sin cambios respecto del baseline).

### PR #11 — `Deprecated` 1.3.1 → 3.0.1

Mismo diagnóstico que el #6: `Deprecated` 3.x declara `Requires-Python: >=3.12`
y el job `pip-audit` usa Python 3.11, así que falla antes de auditar. Es
transitiva de `limits` (Flask-Limiter) y la 1.3.1 no tiene CVEs.

Para cortar el ruido recurrente, `.github/dependabot.yml` ahora ignora la
**major 3** de `deprecated` en el ecosistema `pip`; los patches y minors siguen
llegando agrupados. Reabrir el bump si se migra el backend y el CI a 3.12+.

### Validación posterior al merge

- Backend: `pip check` sin conflictos y `pytest -q` → **308 passed**.
- Frontend: `npm ci` + `npm run build` → OK; `npm audit --audit-level=high` → exit 0.
- Sin PRs abiertos de `dependabot[bot]` al cierre de esta revisión.

## Actualización — 16 de noviembre de 2026

Tercera tanda (PRs #13 a #17, creados el 2026-11-14). Los cinco se mergearon
con squash y las ramas se eliminaron:

| PR | Cambio | Validación |
| --- | --- | --- |
| #15 | `axios` 1.21.1, `vite` 8.3.8, `@vitejs/plugin-react` 6.3.0, `tailwindcss`/`@tailwindcss/vite` 4.3.5, `lucide-react` 1.72.0 | `npm run build` OK |
| #16 | `click` 8.5.1, `PyMySQL` 1.2.4, `resend` 2.53.2 | `pytest -q` → 311 passed |
| #14 | `actions/upload-artifact` v4 → v7 | tag `v7` del action existe |
| #13 | `actions/setup-python` v6 → v7 | el workflow de auditoría ya corre en verde con `v7` |
| #17 | `gunicorn` 26.2.0 → 27.0.0 (mayor, afecta Render) | import + `create_app()` OK |

`gunicorn 27` es un salto mayor, pero sus *breaking changes* son de
endurecimiento HTTP (rechazo de `Transfer-Encoding` inválido, `Content-Length`
no numérico, etc.); el WSGI de Flask no se ve afectado.

### Red de seguridad nueva: workflow `Tests`

Hasta esta tanda, un PR de dependencias sólo se validaba con `pip-audit`,
`npm audit` y el build de Vercel: había CVE pero no regresiones de código. Se
agregó `.github/workflows/tests.yml` (jobs `pytest (backend)` y
`build (frontend)`) y `backend/requirements-dev.txt` para que el CI no dependa
del venv local. Corre en PRs y pushes que toquen `backend/**` o `frontend/**`.

`npm run lint` sigue fuera del CI a propósito, por la deuda de 17 errores de
React Compiler documentada arriba.

### Pendientes detectados

- **`Dependabot alerts` y `automated security fixes` están desactivados** en el
  repo: hoy llegan actualizaciones de versión, pero no PRs disparados por un
  CVE puntual. Activarlos en Settings → Code security and analysis.
- `main` no tiene protección de rama: el repo es privado en plan Free, GitHub
  responde 403 a `branch protection` y `rulesets`. Sin eso no se pueden exigir
  checks obligatorios ni usar auto-merge condicionado.
