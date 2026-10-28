param([switch]$SkipModelPull, [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$stateDir = Join-Path $taskRoot '.local-state'
$runtimeDir = Join-Path $taskRoot '.runtime'
$ollamaExe = Join-Path $runtimeDir 'ollama\ollama.exe'
$nodeExe = (Get-Command node -ErrorAction Stop).Source
New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
Set-Location -LiteralPath $taskRoot
if (-not (Test-Path -LiteralPath (Join-Path $taskRoot 'dist\vendor\pdfjs\pdf.mjs'))) {
    if (-not (Test-Path -LiteralPath (Join-Path $taskRoot 'node_modules\pdfjs-dist\package.json'))) {
        & npm.cmd ci
        if ($LASTEXITCODE -ne 0) { throw 'Application dependency installation failed.' }
    }
    & $nodeExe (Join-Path $PSScriptRoot 'vendor.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'PDF/OCR resource preparation failed.' }
}
if (-not (Test-Path -LiteralPath $ollamaExe)) {
    Write-Host 'Downloading the official portable Ollama runtime...'
    & $nodeExe (Join-Path $PSScriptRoot 'install-ollama-portable.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Ollama runtime preparation failed.' }
}
$signature = Get-AuthenticodeSignature -LiteralPath $ollamaExe
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Ollama') { throw 'Official Ollama executable signature is not valid.' }
$env:OLLAMA_HOST = '127.0.0.1:11434'
$env:OLLAMA_MODELS = Join-Path $runtimeDir 'models'
$env:OLLAMA_NO_CLOUD = '1'
$env:OLLAMA_NUM_PARALLEL = '1'
$env:OLLAMA_CONTEXT_LENGTH = '4096'
$env:OLLAMA_KEEP_ALIVE = '15m'
$env:LLM_PROVIDER = 'ollama'
$env:OLLAMA_BASE_URL = 'http://127.0.0.1:11434'
$env:OLLAMA_MODEL = 'qwen3.5:4b'
$env:OLLAMA_VISION_MODEL = 'qwen3.5:4b'
function Get-LocalJson([string]$Url) {
    try { return Invoke-RestMethod -Uri $Url -TimeoutSec 3 } catch { return $null }
}
$processes = @{}
if (-not (Get-LocalJson 'http://127.0.0.1:11434/api/version')) {
    $process = Start-Process -FilePath $ollamaExe -ArgumentList @('serve') -WorkingDirectory $taskRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $stateDir 'ollama.stdout.log') -RedirectStandardError (Join-Path $stateDir 'ollama.stderr.log')
    $processes.ollama = $process.Id
    $ready = $false
    for ($attempt=0; $attempt -lt 30; $attempt++) {
        if (Get-LocalJson 'http://127.0.0.1:11434/api/version') { $ready=$true;break }
        Start-Sleep -Milliseconds 1000
    }
    if (-not $ready) { throw 'Ollama did not become ready. See .local-state\ollama.stderr.log.' }
}
if (-not $SkipModelPull) {
    $models = Get-LocalJson 'http://127.0.0.1:11434/api/tags'
    if (-not ($models.models | Where-Object { $_.name -eq 'qwen3.5:4b' })) {
        & $nodeExe (Join-Path $PSScriptRoot 'pull-local-model.mjs')
        if ($LASTEXITCODE -ne 0) { throw 'Local model download failed. Run this launcher again to resume.' }
    }
}
$health = Get-LocalJson 'http://127.0.0.1:4173/api/health'
if ($health -and -not $health.localAvailable) { throw 'Port 4173 is occupied by a different application.' }
if (-not $health) {
    $process = Start-Process -FilePath $nodeExe -ArgumentList @('--env-file-if-exists=.env', 'server.mjs') -WorkingDirectory $taskRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $stateDir 'app.stdout.log') -RedirectStandardError (Join-Path $stateDir 'app.stderr.log')
    $processes.app = $process.Id
    for ($attempt=0; $attempt -lt 15; $attempt++) {
        $health = Get-LocalJson 'http://127.0.0.1:4173/api/health'
        if ($health) { break }
        Start-Sleep -Milliseconds 700
    }
    if (-not $health) { throw 'Application did not become ready. See .local-state\app.stderr.log.' }
}
if ($processes.Count) { $processes | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $stateDir 'processes.json') -Encoding utf8 }
Write-Host 'Zhixing Bridge: http://127.0.0.1:4173'
Write-Host 'Local Qwen model: qwen3.5:4b (no API key).'
if (-not $NoBrowser) { Start-Process 'http://127.0.0.1:4173' -WindowStyle Hidden }
