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
$BackgroundBinary = Join-Path $InstallDir "wzrank-background.exe"
$AssetBase = $AssetBaseUrl.TrimEnd('/')

$OsArchitecture = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()
if ($OsArchitecture -eq "Arm64") {
  $Arch = "arm64"
  $CollectorExpected = "c9898e221d7b9a21fe2d2bd92bc525f7c379105972fe7a680535268f334c366d" # __SHA_WINDOWS_ARM64__
  $BackgroundExpected = "85ea946a7eb8dd53dd8c7d79d22c457cc5ae937ea961fa4e3327b9c749eba1a9" # __SHA_WINDOWS_BACKGROUND_ARM64__
} else {
  $Arch = "amd64"
  $CollectorExpected = "8fe164506962ea0a684564d54c0bd4b51b65a31084a7dc87527ca21613fda4b0" # __SHA_WINDOWS_AMD64__
  $BackgroundExpected = "060092e44830a7805a91478ae478c03290fc660fd9ab970889f1c7505bf358da" # __SHA_WINDOWS_BACKGROUND_AMD64__
}

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Write-Host "正在安装温州 Token Rank 独立采集器（v1.0.0）…"
function Install-CollectorFile($Uri, $Destination, $Expected) {
  if ((Test-Path -LiteralPath $Destination) -and
      (Get-FileHash -Algorithm SHA256 -LiteralPath $Destination).Hash -eq $Expected) {
    return
  }
  $Temp = "$Destination.$([guid]::NewGuid()).download"
  try {
    Invoke-WebRequest -UseBasicParsing -Uri $Uri -OutFile $Temp
    if ((Get-Item -LiteralPath $Temp).Length -lt 1000000 -or
        (Get-FileHash -Algorithm SHA256 -LiteralPath $Temp).Hash -ne $Expected) {
      throw "采集器完整性校验失败，安装已停止。"
    }
    Move-Item -Force -LiteralPath $Temp -Destination $Destination
  } finally {
    Remove-Item -Force -LiteralPath $Temp -ErrorAction SilentlyContinue
  }
}
Install-CollectorFile "$AssetBase/bin/wzrank-windows-$Arch.exe" $Binary $CollectorExpected
Install-CollectorFile "$AssetBase/bin/wzrank-background-windows-$Arch.exe" $BackgroundBinary $BackgroundExpected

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
$Action = New-ScheduledTaskAction -Execute $BackgroundBinary -Argument "upload"
$Trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 30)
$Settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Description "温州 Token Rank 每 30 分钟自动同步" -Force | Out-Null
& $Binary upload
if ($LASTEXITCODE -ne 0) { throw "历史同步未成功，请查看上方错误后重试。" }
Write-Host ""
Write-Host "✓ 接入完成。以后每 30 分钟自动同步，无需每天填写。" -ForegroundColor Green
Write-Host "  查看状态: & `"$Binary`" status"
