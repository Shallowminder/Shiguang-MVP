param([string]$Destination = [Environment]::GetFolderPath('DesktopDirectory'))
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$shell = New-Object -ComObject WScript.Shell
function Add-ShiguangShortcut([string]$Name, [string]$File) {
    $target = (Resolve-Path (Join-Path $root $File)).Path
    $path = Join-Path $Destination "$Name.lnk"
    $link = $shell.CreateShortcut($path)
    if ((Test-Path -LiteralPath $path) -and $link.TargetPath -ne $target) {
        Write-Warning "已有同名快捷方式，跳过 $Name"
        return
    }
    $link.TargetPath = $target
    $link.WorkingDirectory = $root
    $link.IconLocation = "$PSScriptRoot\orbit.ico,0"
    $link.WindowStyle = 7
    $link.Save()
    Write-Host "已创建 $path"
}
Add-ShiguangShortcut '拾光' 'Open-Shiguang.cmd'
if (Test-Path (Join-Path $root '.git')) {
    Add-ShiguangShortcut '拾光－更新并启动' 'Update-Start.cmd'
}
