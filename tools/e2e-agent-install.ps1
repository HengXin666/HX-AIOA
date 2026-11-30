# install.ps1 模拟安装 (Windows, CI: .github/workflows/agent-xplat.yml):
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools/e2e-agent-install.ps1
# 不连服务端, 不真注册计划任务: LOCALAPPDATA 指到临时目录; 同名函数盖住 New-Object Net.WebClient (从仓库拷文件),
# Register / Start / Stop / Unregister-ScheduledTask 与 Start-Process (只记下调用); New-ScheduledTask* 用真的 (参数照样校验)
# 照用户的方式运行: 按 UTF-8 读脚本, [scriptblock]::Create 带参数调用
# 注意: 本文件的字符串只用 ASCII (Windows PowerShell 5.1 按 ANSI 读无 BOM 的 .ps1)
$ErrorActionPreference = "Stop"
Set-StrictMode -Version 2
$Root = Split-Path -Parent $PSScriptRoot
$T = Join-Path ([IO.Path]::GetTempPath()) ("xplat-install-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Force -Path $T | Out-Null
$env:LOCALAPPDATA = Join-Path $T "local"
$Dir = Join-Path $env:LOCALAPPDATA "hx-aioa-probe"
$Server = "https://xplat.invalid"
$Key = "k_xplat_test"
$global:XCalls = New-Object System.Collections.ArrayList
$global:XRoot = $Root
$global:XTask = $null
$script:Fail = 0

function Check([string] $what, [bool] $ok, [string] $got = "") {
  if ($ok) { Write-Output "PASS: $what" } else { Write-Output "FAIL: $what $got"; $script:Fail = 1 }
}

function Resolve-Src([string] $url) {
  $f = $url.Substring($url.LastIndexOf("/") + 1)
  $p = Join-Path (Join-Path $global:XRoot "tools") $f
  if (-not (Test-Path $p)) { $p = Join-Path (Join-Path (Join-Path $global:XRoot "server") "public") $f }
  return $p
}

function New-Object {
  param([Parameter(Position = 0)] [string] $TypeName, [Parameter(Position = 1)] [object[]] $ArgumentList)
  if ($TypeName -eq "Net.WebClient") {
    $w = [pscustomobject]@{ Headers = @{}; Encoding = $null }
    $w | Add-Member ScriptMethod DownloadString { param($u) [void]$global:XCalls.Add("get $u"); [IO.File]::ReadAllText((Resolve-Src $u), [Text.Encoding]::UTF8) }
    $w | Add-Member ScriptMethod DownloadFile { param($u, $d) [void]$global:XCalls.Add("get $u"); Copy-Item -Force (Resolve-Src $u) $d }
    return $w
  }
  if ($PSBoundParameters.ContainsKey("ArgumentList")) { return Microsoft.PowerShell.Utility\New-Object -TypeName $TypeName -ArgumentList $ArgumentList }
  return Microsoft.PowerShell.Utility\New-Object -TypeName $TypeName
}
# ScheduledTasks 模块先导进全局: 不然 install.ps1 第一次用 New-ScheduledTaskAction 时自动导入到它自己的作用域, 盖住下面的桩 (第一次 CI 就这样真注册了任务)
Import-Module ScheduledTasks -Scope Global
function Register-ScheduledTask { [void]$global:XCalls.Add("register $($args -join ' ')"); $i = [array]::IndexOf($args, "-Action:"); if ($i -lt 0) { $i = [array]::IndexOf($args, "-Action") }; $global:XTask = $args[$i + 1] }
function Start-ScheduledTask { [void]$global:XCalls.Add("start-task $($args -join ' ')") }
function Stop-ScheduledTask { [void]$global:XCalls.Add("stop-task $($args -join ' ')") }
function Unregister-ScheduledTask { [void]$global:XCalls.Add("unregister $($args -join ' ')") }
function Start-Process { [void]$global:XCalls.Add("start-process $($args -join ' ')") }

$text = [IO.File]::ReadAllText((Join-Path $Root "server\public\install.ps1"), [Text.Encoding]::UTF8)
function Install { & ([scriptblock]::Create($text)) @args }

Write-Output "PowerShell $($PSVersionTable.PSVersion), temp $T"
Install -Server $Server -Key $Key -Name xplat -Agent

$sh = [IO.File]::ReadAllText((Join-Path $Root "server\public\install.sh"))
$line = ($sh -split "`n" | Where-Object { $_ -match 'AGENT_ON' -and $_ -match 'FILES=' } | Select-Object -First 1)
$want = @("probe.mjs", "probe-term.mjs", "probe-agent-platform.mjs") + @([regex]::Matches($line, 'probe-agent[\w-]*\.mjs') | ForEach-Object { $_.Value })
$missing = @($want | Where-Object { -not (Test-Path (Join-Path $Dir $_)) })
Check "files downloaded ($($want.Count))" ($missing.Count -eq 0) ($missing -join ",")
$imp = "Promise.all(['probe-agent.mjs','probe-term.mjs'].map((f)=>import(require('node:url').pathToFileURL(require('node:path').join(process.argv[1],f)).href))).then(()=>process.exit(0),(e)=>{console.error(e);process.exit(1)})"
& node -e $imp $Dir
Check "downloaded modules import" ($LASTEXITCODE -eq 0)
$envFile = Join-Path $Dir "env"
$envText = [IO.File]::ReadAllText($envFile)
Check "env has key and agent" (($envText -match "(?m)^AIOA_TOKEN=$Key\r?$") -and ($envText -match "(?m)^AIOA_AGENT=1\r?$")) $envText
Check "env acl not inherited" ((Get-Acl $envFile).AreAccessRulesProtected)
$run = Join-Path $Dir "run.ps1"
$bytes = [IO.File]::ReadAllBytes($run)
Check "run.ps1 has UTF-8 BOM" ($bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
$errs = $null
[void][System.Management.Automation.Language.Parser]::ParseFile($run, [ref]$null, [ref]$errs)
Check "run.ps1 parses" ($errs.Count -eq 0) ($errs -join ";")
$node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
Check "run.ps1 runs this node" ([IO.File]::ReadAllText($run).Contains($node)) $node
Check "scheduled task registered (stub)" (@($global:XCalls | Where-Object { $_ -like "register*HX-AIOA*" }).Count -eq 1) ($global:XCalls -join " | ")
Check "task action: powershell -File run.ps1" ($null -ne $global:XTask -and $global:XTask.Execute -like "*WindowsPowerShell*powershell.exe" -and $global:XTask.Arguments.Contains($run)) "$($global:XTask | Out-String)"
Check "task started (stub)" (@($global:XCalls | Where-Object { $_ -like "start-task*" }).Count -eq 1)
Check "no real scheduled task registered" ($null -eq (Get-ScheduledTask -TaskName "HX-AIOA*" -ErrorAction SilentlyContinue))

# 计划任务是桩, 探针不会真起: 补一次 probe.mjs 的语法检查
& node --check (Join-Path $Dir "probe.mjs")
Check "probe.mjs syntax" ($LASTEXITCODE -eq 0)

# 真机拉起: 用装好的文件与 env 真起一次探针 (服务端不可达, Agent 数据放临时目录), 直连端口能连上, 几秒内不退出
& node (Join-Path $Root "tools\e2e-agent-launch.mjs") $Dir
Check "probe launches from install dir" ($LASTEXITCODE -eq 0)

# 已装主机补开 Agent: 不带 -Key, 沿用 env, 自定义变量保留
Add-Content -Path $envFile -Value "AIOA_CUSTOM=1"
Install -Agent
$envText = [IO.File]::ReadAllText($envFile)
Check "reinstall keeps key and custom vars" (($envText -match "(?m)^AIOA_TOKEN=$Key\r?$") -and ($envText -match "(?m)^AIOA_CUSTOM=1\r?$")) $envText

Install -Uninstall
Check "uninstall removes dir" (-not (Test-Path $Dir))
Check "uninstall unregisters task (stub)" (@($global:XCalls | Where-Object { $_ -like "unregister*" }).Count -ge 1)

Write-Output "--- stubbed calls ---"
$global:XCalls | ForEach-Object { Write-Output $_ }
Remove-Item -Recurse -Force $T -ErrorAction SilentlyContinue
exit $script:Fail
