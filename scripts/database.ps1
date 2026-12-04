[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('Backup', 'RestoreCopy')]
    [string] $Action,
    [Parameter(Mandatory)]
    [string] $File
)

$ErrorActionPreference = 'Stop'
$filePath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($File)
$transferId = [guid]::NewGuid().ToString('N')
$containerFile = "/tmp/tropa-$transferId.dump"

function Invoke-Compose {
    & docker compose @args
    if ($LASTEXITCODE -ne 0) { throw "Команда Docker Compose завершилась с кодом $LASTEXITCODE." }
}

if ($Action -eq 'Backup') {
    if (Test-Path -LiteralPath $filePath) { throw 'Выберите новый файл для резервной копии.' }
    if (-not (Test-Path -LiteralPath (Split-Path -Parent $filePath))) { throw 'Каталог для резервной копии не найден.' }
    try {
        Invoke-Compose exec -T db pg_dump -U tourist -d tourist -Fc --file=$containerFile
        Invoke-Compose cp "db:$containerFile" $filePath
        Write-Output "Резервная копия сохранена: $filePath"
    } finally {
        & docker compose exec -T db rm -f -- $containerFile
    }
} else {
    if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) { throw 'Файл резервной копии не найден.' }
    $testDatabase = "tourist_restore_$($transferId.Substring(0, 12))"
    try {
        Invoke-Compose cp $filePath "db:$containerFile"
        Invoke-Compose exec -T db createdb -U tourist $testDatabase
        Invoke-Compose exec -T db pg_restore -U tourist --single-transaction --exit-on-error --no-owner "--dbname=$testDatabase" $containerFile
        Invoke-Compose exec -T db psql -U tourist "--dbname=$testDatabase" -v ON_ERROR_STOP=1 -c 'SELECT version FROM schema_migrations ORDER BY version; SELECT count(*) AS trips FROM trips;'
        Write-Output "Копия восстановлена в отдельную базу: $testDatabase"
    } finally {
        & docker compose exec -T db rm -f -- $containerFile
    }
}
