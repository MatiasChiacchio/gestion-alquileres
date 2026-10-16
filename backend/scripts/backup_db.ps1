<#
.SYNOPSIS
    Volcado de contingencia local de la base de datos de RentaSimple.

.DESCRIPTION
    Estrategia desacoplada de backups del proyecto:
      1. Offsite automatizado: .github/workflows/backup-database.yml genera un
         volcado diario de TiDB Serverless a las 03:00 UTC y lo conserva como
         artefacto (30 días de retención).
      2. Contingencia local: este script, para volcar la base a mano si el
         workflow falla o la base quedó inaccesible desde la nube.

    La conexión se lee de backend/.env (DATABASE_URL) y puede sobreescribirse
    por CLI (-Host, -Port, -User, -Database). La contraseña nunca se imprime
    ni viaja en la línea de comandos: si no está en el .env se solicita de
    forma segura (Read-Host -AsSecureString) y se inyecta vía MYSQL_PWD.

    El volcado usa banderas compatibles con TiDB Serverless y seguras para
    producción: --ssl-mode=REQUIRED y --quick, sin LOCK TABLES (no interrumpe
    la operatoria concurrente). No se usa --single-transaction: en ese modo
    mysqldump ejecuta UNLOCK TABLES apenas abre la transacción y TiDB la
    finaliza con un commit implícito, dejando huérfano al SAVEPOINT; el volcado
    entonces aborta con el error 1305 ("SAVEPOINT sp does not exist"). No
    existe bandera de cliente para desactivar ese mecanismo.

.PARAMETER Servidor
    Host de la base (alias: -Host). Por defecto: el del .env o localhost.

.PARAMETER Puerto
    Puerto TCP (alias: -Port). Por defecto: el del .env o 3306.

.PARAMETER Usuario
    Usuario de la base (alias: -User). Por defecto: el del .env o root.

.PARAMETER Base
    Nombre de la base (alias: -Database). Por defecto: el del .env o
    gestion_alquileres_db.

.EXAMPLE
    .\backup_db.ps1
    Volcado usando la conexión de backend/.env; solicita la contraseña solo si
    el .env no la define.

.EXAMPLE
    .\backup_db.ps1 -Host <host-tidb> -Port 4000 -User <usuario> -Database gestion_alquileres_db
    Volcado contra TiDB Serverless indicando la conexión explícitamente.

.NOTES
    Requiere mysqldump (cliente MySQL 8.x) disponible en el PATH. Con Laragon
    el binario está en C:\laragon\bin\mysql\mysql-8.4.3-winx64\bin.
#>

[CmdletBinding()]
param(
    [Alias('Host')]
    [string]$Servidor,

    [Alias('Port')]
    [int]$Puerto,

    [Alias('User')]
    [string]$Usuario,

    [Alias('Database')]
    [string]$Base
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# ---------------------------------------------------------------------------
# Rutas del proyecto y valores por defecto
# ---------------------------------------------------------------------------
$RaizBackend = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$ArchivoEnv  = Join-Path $RaizBackend '.env'
$DirBackups  = Join-Path $RaizBackend 'backups'

$servidorEnv = $null
$puertoEnv   = $null
$usuarioEnv  = $null
$baseEnv     = $null
$claveEnv    = $null

# ---------------------------------------------------------------------------
# Lectura de backend/.env (si existe) y parseo de DATABASE_URL
# ---------------------------------------------------------------------------
if (Test-Path -LiteralPath $ArchivoEnv) {
    $variables = @{}
    foreach ($linea in (Get-Content -LiteralPath $ArchivoEnv -Encoding UTF8)) {
        $texto = $linea.Trim()
        if (-not $texto -or $texto.StartsWith('#')) { continue }

        $partes = $texto.Split('=', 2)
        if ($partes.Count -ne 2) { continue }

        $variables[$partes[0].Trim()] = $partes[1].Trim().Trim('"').Trim("'")
    }

    $url = $variables['DATABASE_URL']
    if ($url) {
        # Formato esperado: mysql+pymysql://usuario:clave@host:puerto/base
        if ($url -match '^\s*[a-zA-Z0-9+.-]+://(?<credenciales>.+)@(?<servidor>[^@/:?#]+)(?::(?<puerto>\d+))?/(?<base>[^?#]+)') {
            $credenciales = $Matches['credenciales']
            $parCredencial = $credenciales.Split(':', 2)

            $usuarioEnv = [System.Uri]::UnescapeDataString($parCredencial[0])
            $claveEnv   = [System.Uri]::UnescapeDataString(($parCredencial + @(''))[1])
            $servidorEnv = $Matches['servidor']
            $baseEnv     = $Matches['base']
            if ($Matches['puerto']) { $puertoEnv = [int]$Matches['puerto'] }
        }
        else {
            Write-Warning "DATABASE_URL de $ArchivoEnv no tiene el formato esperado; se usarán los valores por CLI o por defecto."
        }
    }
}

# ---------------------------------------------------------------------------
# Resolución final de la conexión: CLI > .env > valores por defecto
# ---------------------------------------------------------------------------
$ServidorFinal = if ($PSBoundParameters.ContainsKey('Servidor')) { $Servidor } elseif ($servidorEnv) { $servidorEnv } else { 'localhost' }
$PuertoFinal   = if ($PSBoundParameters.ContainsKey('Puerto'))   { $Puerto }   elseif ($puertoEnv)   { $puertoEnv }   else { 3306 }
$UsuarioFinal  = if ($PSBoundParameters.ContainsKey('Usuario'))  { $Usuario }  elseif ($usuarioEnv)  { $usuarioEnv }  else { 'root' }
$BaseFinal     = if ($PSBoundParameters.ContainsKey('Base'))     { $Base }     elseif ($baseEnv)     { $baseEnv }     else { 'gestion_alquileres_db' }

# La contraseña nunca se pasa por parámetro: viaja por MYSQL_PWD.
if (-not $claveEnv) {
    Write-Host "No se encontró la contraseña en $ArchivoEnv; se solicitará de forma segura." -ForegroundColor Yellow
    $claveSegura = Read-Host -Prompt "Contraseña para '$UsuarioFinal@$ServidorFinal'" -AsSecureString
    $puntero = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($claveSegura)
    try {
        $claveEnv = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($puntero)
    }
    finally {
        [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($puntero)
    }
}

# ---------------------------------------------------------------------------
# Validaciones de entorno
# ---------------------------------------------------------------------------
$mysqldump = Get-Command -Name mysqldump -CommandType Application -ErrorAction SilentlyContinue
if (-not $mysqldump) {
    Write-Host ''
    Write-Host 'ERROR: no se encontró mysqldump en el PATH.' -ForegroundColor Red
    Write-Host 'Instalá el cliente MySQL 8.x (incluye mysqldump) y agregá su carpeta bin al PATH.'
    Write-Host 'Con Laragon el binario ya está disponible en:'
    Write-Host '    C:\laragon\bin\mysql\mysql-8.4.3-winx64\bin'
    Write-Host 'Podés agregarla a la sesión actual con:'
    Write-Host '    $env:Path += '';C:\laragon\bin\mysql\mysql-8.4.3-winx64\bin'''
    exit 1
}

if (-not (Test-Path -LiteralPath $DirBackups -PathType Container)) {
    New-Item -ItemType Directory -Path $DirBackups -Force | Out-Null
    Write-Host "Directorio de backups creado: $DirBackups"
}

# ---------------------------------------------------------------------------
# Construcción del comando (mismas banderas que el workflow de GitHub Actions)
# ---------------------------------------------------------------------------
$marcaTiempo = Get-Date -Format 'yyyy-MM-dd_HH-mm'
$archivo     = Join-Path $DirBackups "backup_rentasimple_$marcaTiempo.sql"

$banderas = @(
    "--host=$ServidorFinal"
    "--port=$PuertoFinal"
    "--user=$UsuarioFinal"
    '--ssl-mode=REQUIRED'
    '--quick'
    '--skip-lock-tables'
    '--set-gtid-purged=OFF'
    '--no-tablespaces'
    '--default-character-set=utf8mb4'
)

# Los clientes MySQL 8.x todavía consultan information_schema.COLUMN_STATISTICS
# (histogramas) que TiDB no usa; se omite con --skip-column-statistics cuando
# el cliente soporta la bandera.
$ayuda = (& $mysqldump.Source --help 2>&1 | Out-String)
if ($ayuda -match '--column-statistics') {
    $banderas += '--skip-column-statistics'
}

Write-Host ''
Write-Host "Backup RentaSimple - $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
Write-Host "  Cliente : $($mysqldump.Source)"
Write-Host "  Destino : $UsuarioFinal@$ServidorFinal`:$PuertoFinal/$BaseFinal"
Write-Host "  Archivo : $archivo"
Write-Host ''

# ---------------------------------------------------------------------------
# Ejecución del volcado
# ---------------------------------------------------------------------------
$codigoSalida = 0
$env:MYSQL_PWD = $claveEnv
try {
    & $mysqldump.Source @banderas '--databases' $BaseFinal "--result-file=$archivo"
    $codigoSalida = $LASTEXITCODE
}
catch {
    Write-Host "ERROR: no se pudo ejecutar mysqldump: $_" -ForegroundColor Red
    $codigoSalida = 1
}
finally {
    Remove-Item Env:\MYSQL_PWD -ErrorAction SilentlyContinue
}

# ---------------------------------------------------------------------------
# Verificación del resultado (no se conservan volcados incompletos)
# ---------------------------------------------------------------------------
if ($codigoSalida -ne 0) {
    if (Test-Path -LiteralPath $archivo) {
        Remove-Item -LiteralPath $archivo -Force -ErrorAction SilentlyContinue
    }
    Write-Host "ERROR: mysqldump finalizó con código $codigoSalida. No se conservó ningún archivo incompleto." -ForegroundColor Red
    exit $codigoSalida
}

if (-not (Test-Path -LiteralPath $archivo -PathType Leaf)) {
    Write-Host 'ERROR: mysqldump terminó sin errores pero no generó el archivo de volcado.' -ForegroundColor Red
    exit 1
}

$info = Get-Item -LiteralPath $archivo
if ($info.Length -le 0) {
    Remove-Item -LiteralPath $archivo -Force -ErrorAction SilentlyContinue
    Write-Host 'ERROR: el volcado quedó vacío; se eliminó el archivo.' -ForegroundColor Red
    exit 1
}

$tamanoMb = [math]::Round($info.Length / 1MB, 2)
Write-Host ''
Write-Host "OK: backup generado ($tamanoMb MB): $archivo" -ForegroundColor Green
