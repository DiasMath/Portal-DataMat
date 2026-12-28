param(
    [string]$Portal = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path,
    [string]$NodeExe = (Get-Command node -ErrorAction Stop).Source,
    [string]$PythonExe = (Get-Command python -ErrorAction Stop).Source,
    [string]$JavaExe = (Get-Command java -ErrorAction Stop).Source,
    [string]$FirestoreJar = $env:PIPELINE_TEST_FIRESTORE_JAR,
    [string]$FirebaseToolsRoot = $env:PIPELINE_TEST_FIREBASE_TOOLS_ROOT
)

$ErrorActionPreference = 'Stop'
$authHarness = Join-Path $Portal 'scripts\fixtures\start-pipeline-auth-emulator.cjs'
if (-not $FirestoreJar) {
    $cache = Join-Path $env:USERPROFILE '.cache\firebase\emulators'
    $FirestoreJar = Get-ChildItem -LiteralPath $cache -Filter 'cloud-firestore-emulator-v*.jar' -File -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $FirebaseToolsRoot) {
    $npmCmd = Join-Path (Split-Path -Parent $NodeExe) 'npm.cmd'
    if (-not (Test-Path -LiteralPath $npmCmd)) { $npmCmd = (Get-Command npm.cmd -ErrorAction Stop).Source }
    $FirebaseToolsRoot = (& $npmCmd root -g).Trim()
}
$fakeRoot = Join-Path ([IO.Path]::GetTempPath()) ('pipeline-sql-http-' + [guid]::NewGuid().ToString('N'))
$stdout = Join-Path $fakeRoot 'next.stdout.log'
$stderr = Join-Path $fakeRoot 'next.stderr.log'
$next = $null
$auth = $null
$java = $null

try {
    foreach ($port in @(3499, 8080, 9099)) {
        if ((netstat -ano -p tcp) -match "^\s*TCP\s+\S+:$port\s+\S+\s+LISTENING\s+\d+\s*$") {
            throw "A porta $port está ocupada; nenhum processo existente foi interrompido."
        }
    }
    foreach ($file in @($NodeExe, $PythonExe, $JavaExe, $authHarness, $FirestoreJar,
            (Join-Path $FirebaseToolsRoot 'firebase-tools\lib\emulator\auth\index.js'))) {
        if (-not (Test-Path -LiteralPath $file)) { throw "Pré-requisito local ausente: $file" }
    }
    New-Item -ItemType Directory -Path $fakeRoot | Out-Null
    & $PythonExe -B -m venv --without-pip (Join-Path $fakeRoot '.venv')
    if ($LASTEXITCODE -ne 0) { throw 'Não foi possível preparar o venv de teste.' }
    $fakePython = Join-Path $fakeRoot '.venv\Scripts\python.exe'
    $sitePackages = (& $fakePython -B -c 'import site; print(site.getsitepackages()[0])').Trim()
    if ($LASTEXITCODE -ne 0) { throw 'Não foi possível localizar o site-packages de teste.' }
    if (-not $sitePackages.StartsWith((Join-Path $fakeRoot '.venv'), [StringComparison]::OrdinalIgnoreCase)) {
        throw 'O site-packages sintético ficou fora do venv de teste.'
    }
    Copy-Item -LiteralPath (Join-Path $Portal 'scripts\fixtures\pipeline-fake-pymysql.py') -Destination (Join-Path $sitePackages 'pymysql.py')
    New-Item -ItemType File -Path (Join-Path $fakeRoot 'fixture.marker') | Out-Null

    $env:FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080'
    $env:FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099'
    $env:NEXT_PUBLIC_FIREBASE_PROJECT_ID = 'datamat-60194'
    $rsa = [System.Security.Cryptography.RSA]::Create(2048)
    try {
        $env:FIREBASE_SERVICE_ACCOUNT_KEY = (@{
            project_id = 'datamat-60194'
            client_email = 'test@datamat-60194.iam.gserviceaccount.com'
            private_key = $rsa.ExportPkcs8PrivateKeyPem()
        } | ConvertTo-Json -Compress)
    } finally { $rsa.Dispose() }
    $env:PIPELINE_DRAFT_TENANTS = 'DEMO_ISOLADA'
    $env:PIPELINE_LOCAL_PREVIEW_ROOT = $fakeRoot
    $env:PIPELINE_SQL_SOURCE_METADATA_ENABLED = 'yes'
    $env:PIPELINE_SQL_SOURCE_ALLOWLIST = '{"DEMO_ISOLADA":{"Pedidos SQL":{"connectionRef":"OLTP_RO","table":"crm.Pedidos"},"Fonte Falha":{"connectionRef":"OLTP_RO","table":"crm.Falha"},"Fonte Lenta":{"connectionRef":"OLTP_RO","table":"crm.Lenta"}}}'
    $env:PIPELINE_SQL_SOURCE_RO_HOST = 'localhost'
    $env:PIPELINE_SQL_SOURCE_RO_PORT = '3306'
    $env:PIPELINE_SQL_SOURCE_RO_USER = 'fixture_ro'
    $env:PIPELINE_SQL_SOURCE_RO_PASSWORD = 'synthetic-fixture-only'
    $env:PIPELINE_TEST_FIREBASE_TOOLS_ROOT = $FirebaseToolsRoot

    $java = Start-Process -FilePath $JavaExe -ArgumentList @('-jar', $FirestoreJar, '--host', '127.0.0.1', '--port', '8080') -WindowStyle Hidden -PassThru
    $auth = Start-Process -FilePath $NodeExe -ArgumentList @($authHarness) -WindowStyle Hidden -PassThru
    foreach ($port in @(8080, 9099)) {
        $ready = $false
        for ($attempt = 0; $attempt -lt 40; $attempt++) {
            try {
                $null = Invoke-WebRequest -Uri "http://127.0.0.1:$port/" -TimeoutSec 2 -SkipHttpErrorCheck
                $ready = $true
                break
            } catch {
                if ($java.HasExited -or $auth.HasExited) { throw "Emulator encerrou antes do teste (porta $port)." }
                Start-Sleep -Milliseconds 500
            }
        }
        if (-not $ready) { throw "Emulator não iniciou na porta $port." }
    }
    $next = Start-Process -FilePath $NodeExe -ArgumentList @('node_modules/next/dist/bin/next', 'dev', '--webpack', '-H', 'localhost', '-p', '3499') -WorkingDirectory $Portal -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
    $ready = $false
    for ($attempt = 0; $attempt -lt 120; $attempt++) {
        try {
            $null = Invoke-WebRequest -Uri 'http://localhost:3499/api/pipelines/local-sql-source' -TimeoutSec 2 -SkipHttpErrorCheck
            $ready = $true
            break
        } catch {
            if ($next.HasExited) { throw "Next encerrou antes do teste (código $($next.ExitCode))." }
            Start-Sleep -Milliseconds 500
        }
    }
    if (-not $ready) { throw 'Next não iniciou na porta 3499.' }
    Push-Location $Portal
    try {
        & $NodeExe --experimental-strip-types scripts/test-pipeline-local-sql-source-http-emulator.mjs
        if ($LASTEXITCODE -ne 0) { throw "Teste HTTP falhou (código $LASTEXITCODE)." }
    } finally { Pop-Location }
} catch {
    if (Test-Path -LiteralPath $stderr) {
        $diagnostic = Get-Content -LiteralPath $stderr -Raw
        foreach ($pattern in @('EADDRINUSE', 'Unable to acquire lock', 'Module not found', 'Cannot find module', 'Firebase', 'Turbopack', 'EPERM', 'TypeError')) {
            if ($diagnostic.Contains($pattern)) { Write-Output "Next diagnostic category: $pattern" }
        }
    }
    throw
} finally {
    if ($next -and -not $next.HasExited) { Stop-Process -Id $next.Id -Force }
    if ($auth -and -not $auth.HasExited) { Stop-Process -Id $auth.Id -Force }
    if ($java -and -not $java.HasExited) { Stop-Process -Id $java.Id -Force }
    Remove-Item Env:FIRESTORE_EMULATOR_HOST,Env:FIREBASE_AUTH_EMULATOR_HOST,Env:FIREBASE_SERVICE_ACCOUNT_KEY,Env:PIPELINE_DRAFT_TENANTS,Env:PIPELINE_LOCAL_PREVIEW_ROOT,Env:PIPELINE_SQL_SOURCE_METADATA_ENABLED,Env:PIPELINE_SQL_SOURCE_ALLOWLIST,Env:PIPELINE_SQL_SOURCE_RO_HOST,Env:PIPELINE_SQL_SOURCE_RO_PORT,Env:PIPELINE_SQL_SOURCE_RO_USER,Env:PIPELINE_SQL_SOURCE_RO_PASSWORD,Env:PIPELINE_TEST_FIREBASE_TOOLS_ROOT -ErrorAction SilentlyContinue
    $resolvedTemp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    $resolvedRoot = [IO.Path]::GetFullPath($fakeRoot)
    $safeTarget = $resolvedRoot.StartsWith($resolvedTemp, [StringComparison]::OrdinalIgnoreCase) -and ((Split-Path -Leaf $resolvedRoot) -match '^pipeline-sql-http-[0-9a-f]{32}$') -and (Test-Path -LiteralPath $resolvedRoot)
    if ($safeTarget) {
        Remove-Item -LiteralPath $resolvedRoot -Recurse -Force
    }
}
