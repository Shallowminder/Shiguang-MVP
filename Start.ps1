param([switch]$Setup)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Command failed: $Program" }
}
if (!(Test-Path ".env")) {
    $secret = [guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N")
    $contents = (Get-Content -Raw ".env.example").Replace("replace_with_a_random_string", $secret)
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot ".env"), $contents, [Text.UTF8Encoding]::new($false))
    Write-Host "Created .env in local Mock mode."
}
Invoke-Checked "docker" @("compose","up","-d","--wait")
$python = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
if (!(Test-Path $python)) {
    Invoke-Checked "py" @("-3.12","-m","venv",".venv")
    $Setup = $true
}
if ($Setup) {
    Invoke-Checked $python @("-m","pip","install","-r","backend/requirements.txt")
    Invoke-Checked $python @("-m","pip","install","torch==2.8.0","--index-url","https://download.pytorch.org/whl/cpu")
    Invoke-Checked $python @("-m","pip","install","-r","backend/requirements-ml.txt")
}
if ($Setup -or !(Test-Path "frontend/node_modules/next")) {
    Invoke-Checked "npm.cmd" @("--prefix","frontend","ci")
}
Push-Location backend
try { Invoke-Checked $python @("-m","alembic","upgrade","head") } finally { Pop-Location }
$api = Start-Process -FilePath $python -ArgumentList @("-m","uvicorn","app.main:app","--host","127.0.0.1","--port","8000","--no-access-log") -WorkingDirectory (Join-Path $PSScriptRoot "backend") -PassThru -NoNewWindow
try {
    Write-Host "Open http://127.0.0.1:3000 after Next is ready. Ctrl+C to stop."
    Invoke-Checked "npm.cmd" @("--prefix","frontend","run","dev")
} finally {
    if (!$api.HasExited) { Stop-Process -Id $api.Id }
}
