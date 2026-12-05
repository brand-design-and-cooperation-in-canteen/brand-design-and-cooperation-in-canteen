$ErrorActionPreference = 'Stop'
$projectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $projectDir

Write-Host '盐火 AI 视频工作台' -ForegroundColor DarkRed
if (-not $env:OPENAI_API_KEY -and $env:YANHU_AI_MOCK -ne '1') {
    Write-Host '提示：未配置 OPENAI_API_KEY，将只使用浏览器本地视觉分析。' -ForegroundColor Yellow
    Write-Host '如需真实语义识别，请先在当前终端设置：$env:OPENAI_API_KEY="你的密钥"' -ForegroundColor DarkGray
}
Write-Host '浏览器地址：http://127.0.0.1:4173' -ForegroundColor Green
python .\server.py
