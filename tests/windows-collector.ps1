# This integration test owns a disposable runner's profile and Task Scheduler.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'Use a disposable GitHub-hosted Windows runner.'
}
$taskName = 'WenzhouTokenRank'
$configDir = Join-Path $env:USERPROFILE '.wenzhou-token-rank'
$fixture = Join-Path $env:USERPROFILE '.codex/sessions/tokenrank-qa.jsonl'
if ((Test-Path $fixture) -or (Test-Path $configDir) -or (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue)) {
  throw 'The test needs a clean profile.'
}
$base = 'http://127.0.0.1:3100/tokenrank'
$assets = if ($env:TEST_LIVE_ASSETS -eq 'true') { 'https://www.shihanai.com/tokenrank' } else { $base }
$env:TOKENRANK_DB_PATH = Join-Path $env:RUNNER_TEMP 'rank.db'
$service = Start-Process node -ArgumentList 'server/index.mjs' -PassThru
function Write-Usage([int]$tokens) {
  $row = @{ type = 'event_msg'; timestamp = [DateTime]::UtcNow.ToString('o'); payload = @{
    type = 'token_count'; info = @{ last_token_usage = @{ input_tokens = $tokens; output_tokens = 0 } }
  } } | ConvertTo-Json -Compress -Depth 6
  [IO.File]::WriteAllText($fixture, $row)
}
try {
  for ($i = 0; $i -lt 30; $i++) {
    try { $setup = Invoke-RestMethod "$base/api/setup"; break } catch { Start-Sleep 1 }
  }
  if (!$setup) { throw 'Test server did not start.' }
  $account = Invoke-RestMethod "$base/openapi/members" -Method Post -ContentType 'application/json' -Body '{"displayName":"Windows QA","manifesto":"Scheduled sync"}'
  $argsForInstall = @{ Server = $base; AssetBaseUrl = $assets; GatewayKey = $setup.gatewayKey }
  $installer = Join-Path $env:RUNNER_TEMP 'rank-install.ps1'
  Invoke-WebRequest -UseBasicParsing "$assets/install.ps1" -OutFile $installer
  New-Item -Force -ItemType Directory (Split-Path $fixture) | Out-Null
  Write-Usage 41
  & $installer @argsForInstall -MemberId $account.memberId -ApiKey $account.apiKey
  $config = Get-Content -Raw "$configDir/config.json" | ConvertFrom-Json
  $statsUrl = "$base/openapi/members/$($account.memberId)/stats"
  if ((Invoke-RestMethod $statsUrl).summary.totalTokens -ne 41) { throw 'First upload failed.' }

  # Reproduce the previous installer's console action on the same registered task.
  $cli = Join-Path $env:LOCALAPPDATA 'WenzhouTokenRank/wzrank.exe'
  Set-ScheduledTask -TaskName $taskName -Action (New-ScheduledTaskAction -Execute $cli -Argument upload) | Out-Null
  & $installer @argsForInstall -Upgrade
  $after = Get-Content -Raw "$configDir/config.json" | ConvertFrom-Json
  foreach ($key in 'memberId','apiKey','deviceId') {
    if (!$after.$key -or $config.$key -ne $after.$key) { throw "Upgrade changed $key." }
  }
  $task = Get-ScheduledTask -TaskName $taskName
  $action = $task.Actions[0]
  if ($task.Actions.Count -ne 1 -or $action.Arguments -ne 'upload' -or $task.Triggers[0].Repetition.Interval -ne 'PT30M') {
    throw 'Unexpected task action or repeat interval.'
  }
  # Windows uses the PE subsystem at process creation, before Go main runs.
  $pe = [IO.File]::ReadAllBytes($action.Execute)
  $header = [BitConverter]::ToInt32($pe, 0x3c)
  if ([BitConverter]::ToUInt16($pe, $header + 24 + 68) -ne 2) { throw 'Scheduled program would create a console.' }
  Write-Usage 73
  $deadline = (Get-Date).AddMinutes(3)
  do {
    Start-Sleep 2
    $stats = Invoke-RestMethod $statsUrl
  } until ($stats.summary.totalTokens -eq 73 -or (Get-Date) -ge $deadline)
  $result = Get-ScheduledTaskInfo -TaskName $taskName
  if ($stats.summary.totalTokens -ne 73 -or $stats.collection.deviceCount -ne 1 -or $result.LastTaskResult -ne 0) {
    throw "Scheduled upload failed (task result $($result.LastTaskResult), total $($stats.summary.totalTokens))."
  }
  Write-Host 'Fresh install and upgrade retained one device. The GUI subsystem task fired on schedule, returned zero, and updated 41 to 73 tokens.'
} finally {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
  Stop-Process -Id $service.Id -ErrorAction SilentlyContinue
}
