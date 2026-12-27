# HX-AIOA 探针 Windows 安装 (命令由 App "资源 → 添加主机" 生成, PowerShell 5.1+ / pwsh 7 都行, 不要管理员):
#   $w = New-Object Net.WebClient; $w.Headers['User-Agent'] = 'hx-aioa-agent/1'; $w.Encoding = [Text.Encoding]::UTF8
#   & ([scriptblock]::Create($w.DownloadString('<服务端>/install.ps1'))) -Server <服务端> -Key <key> -Name <名字> [-Shell] [-Agent] [-AgentListen <地址:端口>]
# 已装主机开启 Agent / 原地更新: 同一行去掉 -Key 与 -Name (沿用已装配置), 开 Agent 加 -Agent
# 卸载: 同一行只带 -Uninstall
# 做法 (对齐 t3code apps/server/src/cloud/bootService.ts 的 schtasks 管理): 文件装在 %LOCALAPPDATA%\hx-aioa-probe,
#   计划任务 "HX-AIOA 探针" 在登录时以当前用户 (最低权限) 运行 run.ps1; run.ps1 读 env 后循环拉起 node probe.mjs (退出 5 秒后重起, 远程更新靠它),
#   计划任务不可用时退到 "启动" 文件夹里的 .cmd。终端 (-Shell) 需要 node-pty (ConPTY), 装在探针目录。
param(
  [string] $Server = "",
  [string] $Key = "",
  [string] $Name = "",
  [switch] $Shell,
  [switch] $Agent,
  [string] $AgentListen = "",
  [switch] $Uninstall
)
$ErrorActionPreference = "Stop"
Set-StrictMode -Version 2
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { Write-Verbose "$_" }

$UA = "hx-aioa-agent/1"
$Unit = "hx-aioa-probe"
$TaskName = "HX-AIOA 探针"
$Dir = Join-Path $env:LOCALAPPDATA $Unit
$EnvFile = Join-Path $Dir "env"
$RunFile = Join-Path $Dir "run.ps1"
$LogFile = Join-Path $Dir "probe.log"
$Startup = Join-Path ([Environment]::GetFolderPath("Startup")) "$Unit.cmd"
$Utf8 = New-Object Text.UTF8Encoding($false)
$EnvKeys = @("AIOA_SERVER", "AIOA_TOKEN", "AIOA_SUBJECT", "AIOA_SHELL", "AIOA_AGENT", "AIOA_AGENT_LISTEN")

# 经 [scriptblock]::Create 运行: exit 会关掉用户的 PowerShell 窗口, 出错一律 throw, 正常结束用 return
function Fail([string] $msg) {
  throw $msg
}

# 停掉已在跑的探针: 计划任务, 守护循环 (run.ps1) 与 node probe.mjs, 整棵进程树 (taskkill /T, 同 t3code)
function Stop-Probe {
  try { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue } catch { Write-Verbose "$_" }
  $taskkill = Join-Path $env:SystemRoot "System32\taskkill.exe"
  $procs = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($Dir) -and ($_.CommandLine.Contains("run.ps1") -or $_.CommandLine.Contains("probe.mjs")) })
  foreach ($p in $procs) { & $taskkill /PID $p.ProcessId /T /F 2>&1 | Out-Null }
}

function Remove-Autostart {
  try { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue } catch { Write-Verbose "$_" }
  if (Test-Path $Startup) { Remove-Item -Force $Startup }
}

if ($Uninstall) {
  Stop-Probe
  Remove-Autostart
  if (Test-Path $Dir) { Remove-Item -Recurse -Force $Dir }
  Write-Output "已卸载。记得在 App 里删掉这台主机 (主机卡片右键, 或详情里的删除主机)。"
  return
}

# 已装主机补开 Agent: 不带 -Key 时沿用已装的 env, 其它自定义变量原样保留
$Extra = @()
$ShellOn = [bool] $Shell
$AgentOn = [bool] $Agent -or ($AgentListen -ne "")
if (-not $Key -and (Test-Path $EnvFile)) {
  $old = @{}
  foreach ($line in [IO.File]::ReadAllLines($EnvFile)) {
    $i = $line.IndexOf("=")
    if ($i -le 0) { continue }
    $k = $line.Substring(0, $i)
    if ($EnvKeys -contains $k) { $old[$k] = $line.Substring($i + 1) } else { $Extra += $line }
  }
  if (-not $Server -and $old.ContainsKey("AIOA_SERVER")) { $Server = $old["AIOA_SERVER"] }
  if ($old.ContainsKey("AIOA_TOKEN")) { $Key = $old["AIOA_TOKEN"] }
  if (-not $Name -and $old.ContainsKey("AIOA_SUBJECT")) { $Name = $old["AIOA_SUBJECT"] }
  if ($old["AIOA_SHELL"] -eq "1") { $ShellOn = $true }
  if ($old["AIOA_AGENT"] -eq "1") { $AgentOn = $true }
  if (-not $AgentListen -and $old.ContainsKey("AIOA_AGENT_LISTEN")) { $AgentListen = $old["AIOA_AGENT_LISTEN"] }
  Write-Output "沿用已装配置: $Name ($Server)"
}
if (-not $Server.StartsWith("https://")) { Fail "-Server 必须是 https 地址" }
if (-not $Key -or -not $Name) { Fail "需要 -Key 和 -Name (已装过的主机可只给 -Agent)" }
if ($AgentListen) {
  if ($AgentListen -notmatch ':[0-9]+$') { Fail "-AgentListen 需要 地址:端口, 如 0.0.0.0:7841" }
  if ($AgentListen -match '[^0-9A-Za-z.:\[\]-]') { Fail "-AgentListen 含非法字符" }
}

$Node = (Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1)
if (-not $Node) { Fail "需要 Node.js 22 或更新版本 (https://nodejs.org)" }
$Node = $Node.Source
$major = [int] ((& $Node -p "process.versions.node.split('.')[0]") | Out-String).Trim()
if ($major -lt 22) { Fail "Node 版本太旧, 需要 22+" }

New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$web = New-Object Net.WebClient
$web.Headers["User-Agent"] = $UA
$web.Encoding = $Utf8
# 文件清单以 install.sh 为准 (服务端测试守着它), 这里从它解析, 不另抄一份
$sh = $web.DownloadString("$Server/install.sh")
$files = @("probe.mjs", "probe-link.mjs", "probe-update.mjs", "probe-state.mjs", "probe-alert.mjs", "probe-term.mjs", "probe-term-ring.mjs", "probe-fs.mjs", "probe-docker.mjs", "probe-docker-compose.mjs", "probe-agent-platform.mjs")
if ($AgentOn) {
  $line = ($sh -split "`n" | Where-Object { $_ -match 'AGENT_ON' -and $_ -match 'FILES=' } | Select-Object -First 1)
  if (-not $line) { Fail "从 install.sh 读不到 Agent 文件清单" }
  $files += @([regex]::Matches($line, 'probe-agent[\w-]*\.mjs') | ForEach-Object { $_.Value })
}
foreach ($f in ($files | Select-Object -Unique)) {
  $dest = Join-Path $Dir $f
  $web.DownloadFile("$Server/$f", "$dest.new")
  Move-Item -Force "$dest.new" $dest
}

if ($ShellOn) {
  # Windows 终端走 ConPTY, 要 node-pty; 装不上不影响探针, 只是终端打不开 (会写明原因)
  $npm = Get-Command npm -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  $ok = $false
  if ($npm) {
    Push-Location $Dir
    try {
      & $npm.Source install --no-save --no-package-lock --no-audit --no-fund node-pty@1 2>&1 | Out-Null
      $ok = ($LASTEXITCODE -eq 0)
    } catch { Write-Verbose "$_" } finally { Pop-Location }
  }
  if (-not $ok) { Write-Warning "node-pty 没装上, 终端暂不可用: 装好 Visual Studio 生成工具后在 $Dir 运行 npm i node-pty" }
}

# 配置里有 key: 只给当前用户读写 (去掉继承)
$lines = @("AIOA_SERVER=$Server", "AIOA_TOKEN=$Key", "AIOA_SUBJECT=$Name", "AIOA_SHELL=$([int]$ShellOn)", "AIOA_AGENT=$([int]$AgentOn)")
if ($AgentListen) { $lines += "AIOA_AGENT_LISTEN=$AgentListen" }
$lines += $Extra
[IO.File]::WriteAllLines($EnvFile, [string[]] $lines, $Utf8)
& icacls $EnvFile /inheritance:r /grant:r "$($env:USERNAME):(R,W)" 2>&1 | Out-Null

# 守护循环: 读 env, AIOA_SUPERVISED=1 (远程更新后探针直接退出, 由这里拉起), 日志超过 10MB 轮转一次
$run = @'
$ErrorActionPreference = "Continue"
$dir = $PSScriptRoot
$log = Join-Path $dir "probe.log"
while ($true) {
  foreach ($line in [IO.File]::ReadAllLines((Join-Path $dir "env"))) {
    $i = $line.IndexOf("=")
    if ($i -gt 0) { [Environment]::SetEnvironmentVariable($line.Substring(0, $i), $line.Substring($i + 1), "Process") }
  }
  $env:AIOA_SUPERVISED = "1"
  if ((Test-Path $log) -and (Get-Item $log).Length -gt 10MB) { Move-Item -Force $log "$log.1" }
  # Windows PowerShell 5.1 的 >> 写 UTF-16, 日志统一走 Out-File utf8
  & "__NODE__" (Join-Path $dir "probe.mjs") 2>&1 | ForEach-Object { "$_" } | Out-File -Append -Encoding utf8 $log
  Start-Sleep -Seconds 5
}
'@
# 带 BOM: powershell.exe 5.1 -File 按 ANSI 读无 BOM 的文件, 用户名带中文时 node 路径会读错
[IO.File]::WriteAllText($RunFile, $run.Replace("__NODE__", $Node), (New-Object Text.UTF8Encoding($true)))

Stop-Probe
Remove-Autostart
$ps = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
$psArgs = "-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$RunFile`""
$user = "$env:USERDOMAIN\$env:USERNAME"
try {
  $action = New-ScheduledTaskAction -Execute $ps -Argument $psArgs -WorkingDirectory $Dir
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description "HX-AIOA 探针 ($Name)" -Force | Out-Null
  Start-ScheduledTask -TaskName $TaskName
  Write-Output "已安装并启动: 计划任务 $TaskName (日志 $LogFile)"
} catch {
  # 没有 ScheduledTasks 模块或被策略拦下: 放进 "启动" 文件夹, 登录后运行, 现在先起一个
  [IO.File]::WriteAllText($Startup, "@chcp 65001 >nul`r`n@start `"`" /min `"$ps`" $psArgs`r`n", $Utf8)
  Start-Process -WindowStyle Hidden -FilePath $ps -ArgumentList $psArgs
  Write-Output "计划任务不可用 ($($_.Exception.Message)), 已放进启动文件夹并在后台运行 (日志 $LogFile)"
}
Write-Output "登录 Windows 后自动运行; 注销后探针停止。"
