[CmdletBinding()]
param([switch]$NoBrowser, [switch]$UpdateOnly, [switch]$LocalApp)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$homeUrl = 'http://127.0.0.1:3000/'
$env:GIT_TERMINAL_PROMPT = '0'

function Invoke-ProjectGit {
    & git @args
    if ($LASTEXITCODE -ne 0) { throw "Git 操作失败，请查看上面的提示。工作目录没有被强制重置。" }
}
function Sync-Shiguang {
    if ((Invoke-ProjectGit branch --show-current) -ne 'main') {throw '当前分支不是 main，请先确认本地分支。'}
    if (Invoke-ProjectGit status --porcelain --untracked-files=no) {
        throw '检测到本地文件已修改。请先保存到 Git 或联系协作者处理，本次未更新。'
    }
    $before = Invoke-ProjectGit rev-parse HEAD
    $remote = Invoke-ProjectGit remote get-url origin
    $options = @('-c','http.lowSpeedLimit=100','-c','http.lowSpeedTime=30')
    $proxy = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
    if ($remote -like 'https://github.com/*' -and $proxy.ProxyEnable -and $proxy.ProxyServer -match '^127\.0\.0\.1:\d+$') {
        $options += @('-c', "http.proxy=http://$($proxy.ProxyServer)")
    }
    Write-Host '正在检查 GitHub 的 main 分支，请稍候…'
    & git @options fetch --no-tags origin refs/heads/main:refs/remotes/origin/main
    if ($LASTEXITCODE -ne 0) {
        Write-Warning '同步失败，请检查网络和 GitHub 授权。此次使用本地版本。'
        return
    }
    $target = Invoke-ProjectGit rev-parse refs/remotes/origin/main
    if ($before -eq $target) {Write-Host '本地代码已经是最新版。'; return}
    & git merge-base --is-ancestor $before $target
    if ($LASTEXITCODE -ne 0) {throw '本地有单独的提交或分支历史已变化，已停止同步。'}
    $changed = @(Invoke-ProjectGit diff --name-only $before $target)
    if ($changed -contains '.env') {throw '远端提交涉及 .env，已停止同步。'}
    Invoke-ProjectGit merge --ff-only --no-overwrite-ignore $target | Out-Host
    Write-Host "已更新到 $($target.Substring(0,7))，共 $($changed.Count) 个文件。"
}
function Wait-ShiguangDocker {
    $desktop = @("$env:LOCALAPPDATA\Programs\DockerDesktop","$env:ProgramFiles\Docker\Docker") |
        Where-Object {Test-Path "$_\resources\bin\docker.exe"} | Select-Object -First 1
    if ($desktop) {$env:Path="$desktop\resources\bin;$env:Path"}
    if (!(Get-Command docker.exe -ErrorAction SilentlyContinue)) {throw '未找到 Docker Desktop，请先安装。'}
    for ($n=0; $n -lt 60; $n++) {
        try {
            & docker.exe info --format '{{.ServerVersion}}' 2>$null | Out-Null
            if ($LASTEXITCODE -eq 0) {return}
        } catch [System.Management.Automation.RemoteException] {}
        if ($n -eq 0) {
            Write-Host '等待 Docker Desktop 启动…'
            if ($desktop -and !(Get-Process -Name 'Docker Desktop' -ErrorAction SilentlyContinue)) {
                Start-Process -FilePath "$desktop\Docker Desktop.exe" -WindowStyle Hidden
            }
        }
        Start-Sleep 2
    }
    throw 'Docker 尚未就绪，请打开 Docker Desktop 后重试。'
}
function Test-ShiguangReady {
    try {
        $mode=Invoke-RestMethod -Uri ($homeUrl+'api/mode') -TimeoutSec 5
        return ($mode.provider -in @('mock','deepseek') -and (Invoke-WebRequest -UseBasicParsing -Uri $homeUrl -TimeoutSec 8).StatusCode -eq 200)
    } catch {return $false}
}
function Get-ShiguangProcesses {
    $ports = @(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $_.LocalPort -in @(3000,8000) })
    foreach ($port in $ports) {
        $proc=Get-CimInstance Win32_Process -Filter "ProcessId=$($port.OwningProcess)"
        $parent=Get-CimInstance Win32_Process -Filter "ProcessId=$($proc.ParentProcessId)"
        $front=Join-Path $PSScriptRoot 'frontend\node_modules\'
        $python=Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
        if ($port.LocalPort -eq 3000 -and $proc.Name -eq 'node.exe' -and $proc.CommandLine.Contains($front+'next\dist\server\lib\start-server.js') -and $parent.Name -eq 'node.exe' -and $parent.CommandLine.Contains($front) -and $parent.CommandLine -match 'next"?.* dev ') {
            $parent
        } elseif ($port.LocalPort -eq 8000 -and $parent.ExecutablePath -eq $python -and $proc.CommandLine -match 'uvicorn app\.main:app .*--port 8000') {
            # The Windows virtualenv launcher is the parent of the actual server.
        } else { throw "端口 $($port.LocalPort) 被其他程序占用，未关闭该程序。请先检查端口。" }
        $proc
    }
}
function Open-ShiguangPage {
    Write-Host "拾光已就绪 $homeUrl" -ForegroundColor Green
    if ($NoBrowser) {return}
    $edge="${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
    if ($LocalApp -and (Test-Path $edge)) {
        Start-Process -FilePath $edge -ArgumentList "--app=$homeUrl" -WindowStyle Normal
    } else {Start-Process $homeUrl}
}
$mutex = [Threading.Mutex]::new($false,'Local\ShiguangMVPUpdate3000')
$locked=$false
try {
    try {$locked=$mutex.WaitOne(0)} catch [Threading.AbandonedMutexException] {$locked=$true}
    if (!$locked) {Write-Host '已有启动任务，请稍候。'; exit 0}
    if ($LocalApp -and (Test-ShiguangReady) -and @(Get-ShiguangProcesses).Count -ge 3) {
        Open-ShiguangPage
        exit 0
    }
    $files=@()
    $stamp=$null
    if ((Test-Path -LiteralPath '.git') -and (Get-Command git -ErrorAction SilentlyContinue)) {
        $previous=Invoke-ProjectGit rev-parse HEAD
        $stamp=Invoke-ProjectGit rev-parse --git-path shiguang-running-version
        if (!(Test-Path $stamp)) {Set-Content $stamp $previous -Encoding ascii}
        if (!$LocalApp) {Sync-Shiguang}
        if ($UpdateOnly) {exit 0}
        $head=Invoke-ProjectGit rev-parse HEAD
        if (Test-Path $stamp) {$previous=Get-Content -LiteralPath $stamp -First 1}
        $files=@(Invoke-ProjectGit diff --name-only $previous $head)
    } elseif (!$LocalApp) {
        throw '自动更新需要 Git 和克隆的仓库。ZIP 解压版请使用 Open-Shiguang.cmd。'
    }
    $setup= [bool]($files -match '^(frontend/package(-lock)?\.json|backend/requirements[^/]*\.txt)$')
    Wait-ShiguangDocker
    $services=@(Get-ShiguangProcesses)
    $restartFiles = @($files | Where-Object { $_ -notmatch '^(frontend/(app|public)/|qa/|.*\.md$)' })
    if ($services.Count -ge 3 -and !$restartFiles.Count -and (Test-ShiguangReady)) {
        if ($stamp) {Set-Content $stamp $head -Encoding ascii}
        Open-ShiguangPage
        exit 0
    }
    if ($services.Count) {
        Write-Host '正在重新启动本项目的服务…'
        foreach ($s in $services) {
            $current=Get-CimInstance Win32_Process -Filter "ProcessId=$($s.ProcessId)"
            if ($current -and $current.CreationDate -eq $s.CreationDate) {Stop-Process -Id $s.ProcessId -ErrorAction SilentlyContinue}
        }
        Start-Sleep 2
    }
    $arguments=@('-NoProfile','-ExecutionPolicy','Bypass','-File','.\Start.ps1')
    if ($setup) { $arguments+='-Setup'; Write-Host '依赖有变化，正在安装…' }
    Write-Host '正在启动拾光，使用期间请保持此窗口打开。'
    $runner=Start-Process powershell.exe -ArgumentList $arguments -WorkingDirectory $PSScriptRoot -NoNewWindow -PassThru
    for ($n=0;$n -lt 600;$n++) {
        if ($runner.HasExited) {throw '启动失败，请查看上面的日志。'}
        Start-Sleep 2
        if (Test-ShiguangReady) {
            if ($stamp) {Set-Content $stamp $head -Encoding ascii}
            Open-ShiguangPage
            break
        }
    }
    if ($n -ge 600) {throw '启动超时，请检查服务日志。'}
} catch {
    $reason=$_.Exception.Message
    Write-Host $reason -ForegroundColor Red
    if ($LocalApp -and !$NoBrowser) {
        (New-Object -ComObject WScript.Shell).Popup($reason,0,'拾光启动失败',16) | Out-Null
    }
    exit 1
} finally {
    if ($locked) {$mutex.ReleaseMutex()}
    $mutex.Dispose()
}
if ($runner) { $runner.WaitForExit(); exit $runner.ExitCode }
