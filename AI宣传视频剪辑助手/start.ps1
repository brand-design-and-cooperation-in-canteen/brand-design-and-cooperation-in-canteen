# 盐火 AI 宣传视频工作台 · 一键启动
# 依赖：Python 3.10+（标准库即可）；ffmpeg 用于语义分析与 MP4 渲染（可选但推荐）。
$ErrorActionPreference = 'Stop'
$projectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $projectDir

Write-Host ''
Write-Host '  盐火 · AI 宣传视频剪辑工作台  v0.4.1' -ForegroundColor DarkRed
Write-Host '  ------------------------------------------------------------' -ForegroundColor DarkGray

# 1) 找 Python
$python = $null
$pythonArgs = @()
foreach ($candidate in @('python', 'py')) {
    $command = Get-Command $candidate -ErrorAction SilentlyContinue
    if ($command) {
        $python = $command.Source
        if ($candidate -eq 'py') { $pythonArgs = @('-3') }
        break
    }
}
if (-not $python) {
    Write-Host '  未找到 Python。请安装 Python 3.10+ 并在安装时勾选 Add Python to PATH。' -ForegroundColor Red
    exit 1
}

# 3) 找 ffmpeg
$ffmpeg = (Get-Command ffmpeg -ErrorAction SilentlyContinue).Source
if (-not $ffmpeg -and (Test-Path -LiteralPath '.\.tools\ffmpeg\bin\ffmpeg.exe')) {
    $ffmpeg = (Resolve-Path -LiteralPath '.\.tools\ffmpeg\bin\ffmpeg.exe').Path
}
if (-not $ffmpeg) {
    $desktopRoot = Split-Path -Parent (Split-Path -Parent $projectDir)
    $focusFfmpeg = Join-Path $desktopRoot 'FocuSee_Offline_MiaoMiao\app\FFmpeg\ffmpeg.exe'
    if (Test-Path -LiteralPath $focusFfmpeg) { $ffmpeg = $focusFfmpeg }
}
if ($ffmpeg) {
    Write-Host "  ffmpeg：$ffmpeg" -ForegroundColor Green
} else {
    Write-Host '  ffmpeg：未找到 —— MP4 渲染与语义分析不可用，其余功能正常' -ForegroundColor Yellow
}

$focusRoot = Join-Path (Split-Path -Parent (Split-Path -Parent $projectDir)) 'FocuSee_Offline_MiaoMiao'
$focusWhisper = Join-Path $focusRoot 'app\FFmpeg\Fs_whisper.exe'
$focusModels = Join-Path $focusRoot 'app\config-data\iMobie\FocuSee\SubtitleModel'
if ((Test-Path -LiteralPath $focusWhisper) -and (Test-Path -LiteralPath (Join-Path $focusModels 'Nano.bin'))) {
    $modelNames = @('Nano', 'Basic', 'Pro') | Where-Object {
        Test-Path -LiteralPath (Join-Path $focusModels ($_.ToString() + '.bin'))
    }
    Write-Host "  离线字幕：FocuSee 本地组件（$($modelNames -join ' / ')）" -ForegroundColor Green
}

Write-Host '  浏览器地址：http://127.0.0.1:4173' -ForegroundColor Cyan
Write-Host '  ------------------------------------------------------------' -ForegroundColor DarkGray
Write-Host ''

& $python @pythonArgs server.py --open
