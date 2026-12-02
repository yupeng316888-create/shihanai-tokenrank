param(
  [string]$Server,
  [string]$AssetBaseUrl,
  [string]$MemberId,
  [string]$ApiKey,
  [string]$GatewayKey,
  [switch]$Upgrade
)
$ErrorActionPreference = "Stop"
if (-not $AssetBaseUrl -or (-not $Upgrade -and (-not $Server -or -not $MemberId -or -not $ApiKey -or -not $GatewayKey))) {
  throw "接入参数不完整，请回到榜单复制命令。"
}
if ($Upgrade -and -not (Test-Path (Join-Path $env:USERPROFILE ".wenzhou-token-rank/config.json"))) {
  throw "没有找到已接入账户，请在榜单使用原账户的专属接入命令。"
}
$InstallDir = Join-Path $env:LOCALAPPDATA "WenzhouTokenRank"
$Binary = Join-Path $InstallDir "wzrank.exe"
$BinaryTemp = "$Binary.download"
$Engine = Join-Path $InstallDir "opentoken-engine.exe"
$AssetBase = $AssetBaseUrl.TrimEnd('/')

$OsArchitecture = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()
if ($OsArchitecture -ne "X64") {
  throw "当前暂支持 Windows x64；Windows ARM64 尚未完成真机验证，本次不会安装或上报。"
}
$Arch = "amd64"
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Write-Host "正在安装温州 Token Rank 自动采集器…"
$CollectorExpected = "97f43636861a70e400002cdaa69342024e35e0aeda841c5347277a79212f178c"
try {
  Invoke-WebRequest -UseBasicParsing -Uri "$AssetBase/bin/wzrank-windows-$Arch.exe" -OutFile $BinaryTemp
  if ((Get-Item $BinaryTemp).Length -lt 1000000) {
    throw "采集器文件大小异常，安装已停止。"
  }
  $CollectorActual = (Get-FileHash -Algorithm SHA256 $BinaryTemp).Hash.ToLowerInvariant()
  if ($CollectorActual -ne $CollectorExpected) {
    throw "采集器完整性校验失败，安装已停止。"
  }
  Move-Item -Force $BinaryTemp $Binary
} finally {
  Remove-Item -Force $BinaryTemp -ErrorAction SilentlyContinue
}
Write-Host "正在安装经过验证的 Token 统计引擎…"
$EngineTemp = "$Engine.download"
$EngineExpected = "5c7aed2509bc8426f8b022f539d9f04a15041dc66f41350c22f7b2674571e3b7"
try {
  try {
    Invoke-WebRequest -UseBasicParsing -Uri "$AssetBase/bin/opentoken.exe" -OutFile $EngineTemp
  } catch {
    Invoke-WebRequest -UseBasicParsing -Uri "https://scys.com/tokenrank/dl/v0.3.34/opentoken.exe" -OutFile $EngineTemp
  }
  if ((Get-Item $EngineTemp).Length -lt 1000000) {
    throw "统计引擎文件大小异常，安装已停止。"
  }
  $EngineStream = [System.IO.File]::OpenRead($EngineTemp)
  try {
    $MagicFirst = $EngineStream.ReadByte()
    $MagicSecond = $EngineStream.ReadByte()
  } finally {
    $EngineStream.Dispose()
  }
  if ($MagicFirst -ne 0x4d -or $MagicSecond -ne 0x5a) {
    throw "统计引擎不是有效的 Windows 可执行文件，安装已停止。"
  }
  $EngineActual = (Get-FileHash -Algorithm SHA256 $EngineTemp).Hash.ToLowerInvariant()
  if ($EngineActual -ne $EngineExpected) {
    throw "统计引擎完整性校验失败，安装已停止。"
  }
  Move-Item -Force $EngineTemp $Engine
} finally {
  Remove-Item -Force $EngineTemp -ErrorAction SilentlyContinue
}
if ($Upgrade) {
  if ($Server -and $GatewayKey) {
    $Cfg = Get-Content -Raw (Join-Path $env:USERPROFILE ".wenzhou-token-rank/config.json") | ConvertFrom-Json
    if (-not $Cfg.memberId -or -not $Cfg.apiKey) {
      throw "未能读取现有账户配置，请在榜单使用原账户的专属接入命令。"
    }
    & $Binary connect --server $Server --member-id $Cfg.memberId --api-key $Cfg.apiKey --gateway-key $GatewayKey
  } else {
    & $Binary status
  }
} else {
  & $Binary connect --server $Server --member-id $MemberId --api-key $ApiKey --gateway-key $GatewayKey
}
if ($LASTEXITCODE -ne 0) { throw "账户配置读取失败，未完成接入。" }

$TaskName = "WenzhouTokenRank"
$Action = New-ScheduledTaskAction -Execute $Binary -Argument "upload"
$Trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 30)
$Settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Description "温州 Token Rank 每 30 分钟自动同步" -Force | Out-Null
& $Binary upload
if ($LASTEXITCODE -ne 0) { throw "历史同步未成功，请查看上方错误后重试。" }
Write-Host ""
Write-Host "✓ 接入完成。以后每 30 分钟自动同步，无需每天填写。" -ForegroundColor Green
Write-Host "  查看状态: & `"$Binary`" status"
