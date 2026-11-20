# scripts/agent-reach-bridge.ps1
#
# M-238 — Roda a ponte Agent-Reach -> radar (scripts/agent-reach-bridge.mjs)
# com o node do PATH, a partir da RAIZ do repo (o script lê o .env da raiz e
# o pool de queries de src/intelligence/viral-radar.ts).
#
# Uso manual:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\agent-reach-bridge.ps1            # dry-run
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\agent-reach-bridge.ps1 --send     # dispara a task
#
# AGENDAMENTO (NÃO registrado automaticamente — o dono decide). Sugestão, 2x/dia
# (09:00 e 18:00), com o PC ligado e o X logado no Agent-Reach:
#
#   schtasks /Create /TN "PostadorAgentReachBridge-manha" /SC DAILY /ST 09:00 /TR "powershell -NoProfile -ExecutionPolicy Bypass -File \"C:\Users\Rodrigo Felix\Desktop\postador-automatico\scripts\agent-reach-bridge.ps1\" --send"
#   schtasks /Create /TN "PostadorAgentReachBridge-noite" /SC DAILY /ST 18:00 /TR "powershell -NoProfile -ExecutionPolicy Bypass -File \"C:\Users\Rodrigo Felix\Desktop\postador-automatico\scripts\agent-reach-bridge.ps1\" --send"
#
# Para remover: schtasks /Delete /TN "PostadorAgentReachBridge-manha" /F (idem -noite).
# Log de cada execução: %LOCALAPPDATA%\postador-automatico\agent-reach-bridge.log
# (fora do repo de propósito — não suja o git status).

$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
Set-Location $raiz

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) {
  Write-Error 'node não encontrado no PATH — instale o Node 20+ ou ajuste o PATH do usuário.'
  exit 1
}

$logDir = Join-Path $env:LOCALAPPDATA 'postador-automatico'
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }
$log = Join-Path $logDir 'agent-reach-bridge.log'

"===== $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') =====" | Out-File -FilePath $log -Append -Encoding utf8
& $node (Join-Path $raiz 'scripts\agent-reach-bridge.mjs') @args 2>&1 | Tee-Object -FilePath $log -Append
exit $LASTEXITCODE
