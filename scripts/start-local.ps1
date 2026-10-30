param([switch]$SkipModelPull, [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$stateDir = Join-Path $taskRoot '.local-state'
$runtimeDir = Join-Path $taskRoot '.runtime'
$modelsDir = Join-Path $runtimeDir 'models'
$ollamaExe = Join-Path $runtimeDir 'ollama\ollama.exe'
$nodeExe = (Get-Command node -ErrorAction Stop).Source
$runtimeStatePath = Join-Path $stateDir 'runtime.json'
New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
Set-Location -LiteralPath $taskRoot

function ConvertFrom-LocalEnv([string[]]$Lines) {
    $settings = @{}
    foreach ($line in $Lines) {
        if ($line -notmatch '^\s*(?:export\s+)?(OLLAMA_BASE_URL|OLLAMA_MODEL|OLLAMA_VISION_MODEL|PORT)\s*=\s*(.*?)\s*$') { continue }
        $key = $matches[1]; $value = $matches[2]
        if ($value -match '^("|\x27)(.*)\1\s*(?:#.*)?$') { $value = $matches[2] }
        else { $value = ($value -replace '\s+#.*$', '').Trim() }
        $settings[$key] = $value
    }
    return $settings
}
function Get-Setting([hashtable]$Settings, [string]$Name, [string]$Default) {
    $processValue = [Environment]::GetEnvironmentVariable($Name, 'Process')
    if (-not [string]::IsNullOrWhiteSpace($processValue)) { return $processValue.Trim() }
    if ($Settings.ContainsKey($Name) -and -not [string]::IsNullOrWhiteSpace($Settings[$Name])) { return $Settings[$Name].Trim() }
    return $Default
}
function Get-LoopbackBase([string]$Value) {
    if ($Value -notmatch '^http://(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?(?:/(?:v1/?)?)?$') { throw 'OLLAMA_BASE_URL must be an HTTP loopback root, such as http://127.0.0.1:11435.' }
    $uri = [Uri]$Value
    if ($uri.Port -lt 1 -or $uri.Port -gt 65535 -or $uri.UserInfo -or $uri.Query -or $uri.Fragment) { throw 'OLLAMA_BASE_URL has an invalid port or unexpected URL fields.' }
    return $uri.GetLeftPart([UriPartial]::Authority)
}
function Get-LocalJson([string]$Url) {
    try { return Invoke-RestMethod -Uri $Url -TimeoutSec 3 } catch { return $null }
}
function Read-State([string]$Path) {
    try { if (Test-Path -LiteralPath $Path) { return Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json } } catch { }
    return $null
}
function Get-EndpointState([string]$Base, [string[]]$RequiredModels) {
    $version = Get-LocalJson "$Base/api/version"
    $tags = if ($version -and $version.version) { Get-LocalJson "$Base/api/tags" } else { $null }
    $missing = @($RequiredModels | Where-Object { $wanted = $_; -not @($tags.models | Where-Object { $_.name -eq $wanted -or $_.model -eq $wanted }).Count })
    return [pscustomobject]@{ Healthy = [bool]($version -and $version.version -and $tags); MissingModels = $missing; Version = $version.version }
}
function Test-LoopbackPortAvailable([int]$Port) {
    $listener = $null
    try { $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port); $listener.Start(); return $true }
    catch { return $false }
    finally { if ($listener) { $listener.Stop() } }
}
function Test-LocalModelManifest([string]$Directory, [string]$Model) {
    if ($Model -notmatch '^[A-Za-z0-9][A-Za-z0-9._:/-]*$' -or $Model -match '(^|/)\.\.?(/|$)') { return $false }
    $parts = @($Model.Split('/'))
    $leaf = $parts[-1]; $colon = $leaf.LastIndexOf(':')
    $tag = if ($colon -ge 0) { $leaf.Substring($colon + 1) } else { 'latest' }
    $modelName = if ($colon -ge 0) { $leaf.Substring(0, $colon) } else { $leaf }
    if (-not $tag -or -not $modelName) { return $false }
    $registry = 'registry.ollama.ai'; $namespace = 'library'
    if ($parts.Count -eq 2) { $namespace = $parts[0] }
    elseif ($parts.Count -eq 3) { $registry = $parts[0]; $namespace = $parts[1] }
    elseif ($parts.Count -gt 3) { return $false }
    $manifest = Join-Path $Directory "manifests\$registry\$namespace\$modelName\$tag"
    try {
        $root = [IO.Path]::GetFullPath($Directory).TrimEnd('\') + '\'
        if (-not ([IO.Path]::GetFullPath($manifest)).StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { return $false }
        $data = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
        foreach ($item in @($data.config) + @($data.layers)) {
            if (-not $item -or $item.digest -notmatch '^sha256:[a-fA-F0-9]{64}$') { return $false }
            $blob = Get-Item -LiteralPath (Join-Path $Directory ('blobs\' + $item.digest.Replace(':', '-'))) -ErrorAction Stop
            if ($blob.Length -le 0 -or ($item.size -and $blob.Length -ne $item.size)) { return $false }
        }
        return [bool]($data.layers.Count)
    } catch { return $false }
}
function Ensure-OfficialRuntime {
    if (-not (Test-Path -LiteralPath $ollamaExe)) {
        Write-Host 'Preparing the official portable Ollama runtime...'
        & $nodeExe (Join-Path $PSScriptRoot 'install-ollama-portable.mjs')
        if ($LASTEXITCODE -ne 0) { throw 'Ollama runtime preparation failed.' }
    }
    $signature = Get-AuthenticodeSignature -LiteralPath $ollamaExe
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Ollama') { throw 'Official Ollama executable signature is not valid.' }
}

$envPath = Join-Path $taskRoot '.env'
$settings = if (Test-Path -LiteralPath $envPath) { ConvertFrom-LocalEnv @(Get-Content -LiteralPath $envPath) } else { @{} }
$explicitBase = -not [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable('OLLAMA_BASE_URL', 'Process')) -or ($settings.ContainsKey('OLLAMA_BASE_URL') -and -not [string]::IsNullOrWhiteSpace($settings['OLLAMA_BASE_URL']))
$model = Get-Setting $settings 'OLLAMA_MODEL' 'qwen3.5:4b'
$visionModel = Get-Setting $settings 'OLLAMA_VISION_MODEL' $model
$requiredModels = @(@($model, $visionModel) | Select-Object -Unique)
foreach ($requiredModel in $requiredModels) {
    if ($requiredModel -notmatch '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,149}$' -or $requiredModel -match '(^|/)\.\.?(/|$)') { throw 'OLLAMA_MODEL and OLLAMA_VISION_MODEL must be valid model identifiers.' }
}
$appPortText = Get-Setting $settings 'PORT' '4173'
$appPort = 0
if (-not [int]::TryParse($appPortText, [ref]$appPort) -or $appPort -lt 1 -or $appPort -gt 65535) { throw 'PORT must be between 1 and 65535.' }
$appBase = "http://127.0.0.1:$appPort"
$savedRuntime = Read-State $runtimeStatePath
$sameProject = $false
try { $sameProject = $savedRuntime -and ([IO.Path]::GetFullPath($savedRuntime.projectRoot) -eq $taskRoot) } catch { }
$localModelsReady = @($requiredModels | Where-Object { -not (Test-LocalModelManifest $modelsDir $_) }).Count -eq 0
$base = $null; $startRuntime = $false; $runtimeOwned = $false; $runtimePID = $null

if ($explicitBase) {
    $base = Get-LoopbackBase (Get-Setting $settings 'OLLAMA_BASE_URL' '')
} else {
    if ($sameProject -and $savedRuntime.baseURL) {
        try {
            $savedBase = Get-LoopbackBase $savedRuntime.baseURL
            $savedEndpoint = Get-EndpointState $savedBase $requiredModels
            if ($savedEndpoint.Healthy -and $savedEndpoint.MissingModels.Count -eq 0) { $base = $savedBase; $runtimeOwned = [bool]$savedRuntime.owned; $runtimePID = $savedRuntime.pid }
            elseif (-not $savedEndpoint.Healthy -and $localModelsReady -and (Test-LoopbackPortAvailable ([Uri]$savedBase).Port)) { $base = $savedBase; $startRuntime = $true }
        } catch { }
    }
    if (-not $base) {
        $defaultBase = 'http://127.0.0.1:11434'
        $defaultEndpoint = Get-EndpointState $defaultBase $requiredModels
        if ($defaultEndpoint.Healthy -and $defaultEndpoint.MissingModels.Count -eq 0) { $base = $defaultBase }
        elseif (-not $defaultEndpoint.Healthy -and (Test-LoopbackPortAvailable 11434)) { $base = $defaultBase; $startRuntime = $true }
        else {
            foreach ($candidatePort in 11435..11439) {
                if (Test-LoopbackPortAvailable $candidatePort) { $base = "http://127.0.0.1:$candidatePort"; $startRuntime = $true; break }
            }
            if (-not $base) { throw 'No free project Ollama port in 11435-11439. Set an explicit loopback OLLAMA_BASE_URL in .env.' }
            Write-Host "The default runtime cannot serve the selected models. Using a separate project runtime at $base."
        }
    }
}

$endpoint = Get-EndpointState $base $requiredModels
if ($sameProject -and $savedRuntime.baseURL -eq $base -and $endpoint.Healthy) { $runtimeOwned = [bool]$savedRuntime.owned; $runtimePID = $savedRuntime.pid }
if (-not $endpoint.Healthy) {
    if (-not (Test-LoopbackPortAvailable ([Uri]$base).Port)) { throw "Configured runtime address $base is occupied but is not a healthy Ollama service. No service was stopped." }
    $startRuntime = $true
}
if ($SkipModelPull -and (($startRuntime -and -not $localModelsReady) -or (-not $startRuntime -and $endpoint.MissingModels.Count))) { throw "Selected Ollama runtime $base does not have the required models ($($requiredModels -join ', ')); model download was skipped. Configure the intended service or prepare its models explicitly." }

$env:OLLAMA_HOST = ([Uri]$base).Authority
$env:OLLAMA_MODELS = $modelsDir
$env:OLLAMA_NO_CLOUD = '1'
$env:OLLAMA_NUM_PARALLEL = '1'
$env:OLLAMA_CONTEXT_LENGTH = '4096'
$env:OLLAMA_KEEP_ALIVE = '15m'
$env:LLM_PROVIDER = 'ollama'
$env:OLLAMA_BASE_URL = $base
$env:OLLAMA_MODEL = $model
$env:OLLAMA_VISION_MODEL = $visionModel
$env:PORT = [string]$appPort
$processes = @{}
$priorProcesses = Read-State (Join-Path $stateDir 'processes.json')
if ($priorProcesses) { foreach ($property in $priorProcesses.PSObject.Properties) { $processes[$property.Name] = $property.Value } }
if ($startRuntime) {
    Ensure-OfficialRuntime
    $runtimePort = ([Uri]$base).Port
    $process = Start-Process -FilePath $ollamaExe -ArgumentList @('serve') -WorkingDirectory $taskRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $stateDir "ollama-$runtimePort.stdout.log") -RedirectStandardError (Join-Path $stateDir "ollama-$runtimePort.stderr.log")
    $runtimePID = $process.Id; $runtimeOwned = $true; $processes.ollama = $process.Id
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        $endpoint = Get-EndpointState $base $requiredModels
        if ($endpoint.Healthy) { break }
        Start-Sleep -Milliseconds 500
    }
    if (-not $endpoint.Healthy) { throw "Project Ollama at $base did not become ready. Check .local-state/ollama-$runtimePort.stderr.log. No existing service was stopped." }
}
if ($endpoint.MissingModels.Count) {
    if ($SkipModelPull) { throw "Selected Ollama at $base is missing $($endpoint.MissingModels -join ', '); download was skipped." }
    Ensure-OfficialRuntime
    foreach ($missingModel in $endpoint.MissingModels) {
        & $ollamaExe pull $missingModel
        if ($LASTEXITCODE -ne 0) { throw "Model preparation failed for $missingModel at $base." }
    }
    $endpoint = Get-EndpointState $base $requiredModels
    if (-not $endpoint.Healthy -or $endpoint.MissingModels.Count) { throw "The selected runtime at $base still cannot serve the required models." }
}
$runtimeRecord = @{ projectRoot = $taskRoot; baseURL = $base; model = $model; visionModel = $visionModel; owned = $runtimeOwned; pid = $runtimePID; updatedAt = [DateTime]::UtcNow.ToString('o') }
if ($sameProject -and $savedRuntime.baseURL -eq $base -and $savedRuntime.appPID) { $runtimeRecord.appPID = $savedRuntime.appPID }
$runtimeRecord | ConvertTo-Json | Set-Content -LiteralPath $runtimeStatePath -Encoding utf8

if (-not (Test-Path -LiteralPath (Join-Path $taskRoot 'dist\vendor\pdfjs\pdf.mjs'))) {
    if (-not (Test-Path -LiteralPath (Join-Path $taskRoot 'node_modules\pdfjs-dist\package.json'))) {
        & npm.cmd ci
        if ($LASTEXITCODE -ne 0) { throw 'Application dependency installation failed.' }
    }
    & $nodeExe (Join-Path $PSScriptRoot 'vendor.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'PDF/OCR resource preparation failed.' }
}
$health = Get-LocalJson "$appBase/api/health"
if ($health) {
    $mapped = $sameProject -and $savedRuntime.baseURL -eq $base -and $savedRuntime.appPID
    $discovery = Get-LocalJson "$appBase/api/local/models"
    $modelList = @($discovery.models | ForEach-Object { $_.name })
    if (-not $health.localAvailable -or $health.provider -ne 'ollama' -or $health.model -ne $model -or $health.visionModel -ne $visionModel -or -not $mapped -or -not $discovery.runtimeAvailable -or @($requiredModels | Where-Object { $_ -notin $modelList }).Count) {
        throw "An app is already running at $appBase, but its mapping to $base cannot be confirmed. Restart this project's app and run the launcher again. No existing process was stopped."
    }
    $runtimeRecord.appPID = $savedRuntime.appPID
} else {
    if (-not (Test-LoopbackPortAvailable $appPort)) { throw "Application port $appPort is occupied. No existing process was stopped." }
    $serverPath = Join-Path $taskRoot 'server.mjs'
    $process = Start-Process -FilePath $nodeExe -ArgumentList @('--env-file-if-exists=.env', ('"{0}"' -f $serverPath)) -WorkingDirectory $taskRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $stateDir 'app.stdout.log') -RedirectStandardError (Join-Path $stateDir 'app.stderr.log')
    $processes.app = $process.Id; $runtimeRecord.appPID = $process.Id
    for ($attempt = 0; $attempt -lt 15; $attempt++) {
        $health = Get-LocalJson "$appBase/api/health"
        if ($health) { break }
        Start-Sleep -Milliseconds 700
    }
    $discovery = Get-LocalJson "$appBase/api/local/models"
    $modelList = @($discovery.models | ForEach-Object { $_.name })
    if (-not $health -or -not $health.localAvailable -or $health.provider -ne 'ollama' -or $health.model -ne $model -or $health.visionModel -ne $visionModel -or -not $discovery.runtimeAvailable -or @($requiredModels | Where-Object { $_ -notin $modelList }).Count) { throw 'Application or its selected local model service did not become ready. See .local-state logs.' }
}
$runtimeRecord | ConvertTo-Json | Set-Content -LiteralPath $runtimeStatePath -Encoding utf8
$processes | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $stateDir 'processes.json') -Encoding utf8
Write-Host "Zhixing Bridge: $appBase"
Write-Host "Local runtime: $base; verified installed models: $($requiredModels -join ', ') (no API key)."
if (-not $NoBrowser) { Start-Process $appBase -WindowStyle Hidden }
