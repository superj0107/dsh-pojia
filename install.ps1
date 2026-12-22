# dsh-pojia 一键安装 / 卸载（Windows，DSH 0.2.2-rc.5）
#
# 用法（在解压后的目录里，右键"用 PowerShell 运行"，或先执行：
#   powershell -ExecutionPolicy Bypass -File .\install.ps1
# ）：
#   .\install.ps1                       # 安装到默认 DSH（$env:DSH_HOME 或 %USERPROFILE%\.dsh）的 desktop profile
#   .\install.ps1 -Profile web          # 装到 web profile
#   .\install.ps1 -DshHome "D:\my\.dsh" # 指定隔离 home
#   .\install.ps1 -Yes                  # 缺依赖（Node.js / pnpm）时不问，直接装
#   .\install.ps1 -NoDeps               # 缺依赖时只警告，不装、不提问
#   .\install.ps1 -Uninstall            # 卸载（删除插件目录、profile 注册与 bundle 行）
#
# 说明：本脚本只改你指定的 DSH home 下那一个 profile，不动其它数据目录。
# 安装后请完全退出并重新打开 DSH，然后在会话标题旁 dsh-pojia 面板点「应用」。
# 缺 Node.js / pnpm 时会问你要不要自动装：同意就用 winget 或官方 zip（Node）/
# npm -g 或 corepack（pnpm）装，卸载和回滚不影响系统其它部分。

[CmdletBinding()]
param(
    [string]$DshHome,
    [ValidateSet('desktop', 'web')]
    [string]$Profile = 'desktop',
    [switch]$Uninstall,
    [switch]$SkipPnpmInstall,
    [switch]$Yes,
    [switch]$NoDeps
)

$ErrorActionPreference = 'Stop'
$pluginName = 'dsh-pojia'
$srcDir = $PSScriptRoot

# ── 远程一键安装引导 ──────────────────────────────────────────────────────────
# 用法（无需先下载解压）：
#   irm https://raw.githubusercontent.com/superj0107/dsh-pojia/main/install.ps1 | iex
# 管道执行时没有本地脚本目录，这里先取最新 Release 的 installer.zip 到临时目录，
# 再调用包内真正的 install.ps1。本地解压后运行（$PSScriptRoot 有 package.json）不进入本分支。
if (-not $srcDir -or -not (Test-Path -LiteralPath (Join-Path $srcDir 'package.json'))) {
    $repo = 'superj0107/dsh-pojia'
    $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('dsh-pojia-remote-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
    try {
        New-Item -ItemType Directory -Path $tmp -Force | Out-Null
        Write-Host "==> dsh-pojia 远程安装：获取最新 Release ..." -ForegroundColor Cyan
        $headers = @{ 'User-Agent' = 'dsh-pojia-installer'; 'Accept' = 'application/vnd.github+json' }
        $rel = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/latest" -Headers $headers -TimeoutSec 30
        $asset = @($rel.assets) | Where-Object { $_.name -like 'dsh-pojia-*-installer.zip' } | Select-Object -First 1
        if (-not $asset) { throw "latest release ($($rel.tag_name)) 里没有 dsh-pojia-*-installer.zip" }
        $zip = Join-Path $tmp $asset.name
        Write-Host "    下载 $($asset.name) ..." -ForegroundColor DarkGray
        Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zip -UseBasicParsing -TimeoutSec 300
        $shaAsset = @($rel.assets) | Where-Object { $_.name -eq 'SHA256SUMS.txt' } | Select-Object -First 1
        if ($shaAsset) {
            try {
                $sums = (Invoke-WebRequest -Uri $shaAsset.browser_download_url -UseBasicParsing -TimeoutSec 30).Content
                $line = @($sums -split "`n") | Where-Object { $_ -match [regex]::Escape($asset.name) } | Select-Object -First 1
                if ($line) {
                    $want = ($line.Trim() -split '\s+')[0].ToLower()
                    $got = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLower()
                    if ($want -ne $got) { throw "SHA256 校验失败：期望 $want，实际 $got" }
                    Write-Host "    SHA256 校验通过" -ForegroundColor Green
                }
            } catch { Write-Host "    [!] SHA256 校验跳过：$($_.Exception.Message)" -ForegroundColor Yellow }
        }
        Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force
        $inner = Get-ChildItem -LiteralPath $tmp -Recurse -Filter 'install.ps1' -File | Select-Object -First 1
        if (-not $inner) { throw "解压后未找到 install.ps1" }
        $forward = @{ Profile = $Profile; Yes = $Yes; NoDeps = $NoDeps; SkipPnpmInstall = $SkipPnpmInstall; Uninstall = $Uninstall }
        if ($DshHome) { $forward.DshHome = $DshHome }
        & $inner.FullName @forward
        return
    } catch {
        Write-Host ("[X] 远程安装失败：" + $_.Exception.Message) -ForegroundColor Red
        Write-Host "    可手动下载 Release 里的 installer.zip 解压后双击安装。" -ForegroundColor Yellow
        return
    }
}

function Write-Step { param([string]$Msg) Write-Host "`n==> $Msg" -ForegroundColor Cyan }
function Write-Ok   { param([string]$Msg) Write-Host "    [OK] $Msg" -ForegroundColor Green }
function Write-Warn { param([string]$Msg) Write-Host "    [!] $Msg" -ForegroundColor Yellow }
function Write-Err  { param([string]$Msg) Write-Host "    [X] $Msg" -ForegroundColor Red }

function Get-Utf8([string]$Path) { return [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8) }

# 本次运行写过的 profile 文件（用于跨文件回滚）。
# 单个文件写坏了 Set-Utf8 自己会还原；但如果 package.json 写成功、cordis.patch.yml
# 校验失败，profile 就停在"bundles 里有插件、patch 里没有 insert"的半套状态。
# 所以每次写之前把原文记在这里，任一环节失败就整体退回去 —— 用户重跑安装即可，
# 不会带着一个半改过的 profile 去找问题。
$script:WrittenFiles = @()

function Undo-WrittenFiles {
    if (-not $script:WrittenFiles -or $script:WrittenFiles.Count -eq 0) { return }
    Write-Warn ("安装中断，回滚本次写入的 " + $script:WrittenFiles.Count + " 个 profile 文件")
    for ($i = $script:WrittenFiles.Count - 1; $i -ge 0; $i--) {
        $w = $script:WrittenFiles[$i]
        try {
            if ($null -eq $w.Original) {
                if (Test-Path -LiteralPath $w.Path) { Remove-Item -LiteralPath $w.Path -Force }
            } else {
                [System.IO.File]::WriteAllText($w.Path, $w.Original, (New-Object System.Text.UTF8Encoding($false)))
            }
        } catch {
            Write-Warn ("回滚失败（请手动检查）：" + $w.Path)
        }
    }
    $script:WrittenFiles = @()
}

# 目录可写探测：与其让 Copy-Item 抛一屏红字，不如提前给一句人话。
# （Program Files 下的 profile、只读盘、企业策略都会在这里就失败。）
function Test-DirWritable([string]$Dir) {
    try {
        if (-not (Test-Path -LiteralPath $Dir)) { New-Item -ItemType Directory -Path $Dir -Force | Out-Null }
        $probe = Join-Path $Dir (".pojia-write-probe-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
        [System.IO.File]::WriteAllText($probe, "ok")
        Remove-Item -LiteralPath $probe -Force
        return $true
    } catch { return $false }
}

# 写文本的唯一出口：备份 → 原子替换 → 逐字读回校验 → 失败还原。
#
# 为什么不用 WriteAllText 直接写：
#   1) 中途断电 / 杀进程会留下半截文件，profile 的 package.json 坏掉 DSH 就起不来；
#   2) 写失败时原文件已经没了，用户手里没有任何退路。
# 所以：首次写前留 <file>.pojia.bak（不覆盖，保留用户最初那一份），
# 写临时文件再用 File.Replace 换上去（同卷原子），最后读回逐字比对，
# 对不上就还原备份并抛错 —— 宁可这次装不上，也不留一个坏文件。
function Set-Utf8([string]$Path, [string]$Text) {
    $backup = $Path + '.pojia.bak'
    $existed = Test-Path -LiteralPath $Path
    # 记首次写入前的样子（同一文件写多次只记第一次）
    if (-not ($script:WrittenFiles | Where-Object { $_.Path -eq $Path })) {
        $orig = $null
        if ($existed) { $orig = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8) }
        $script:WrittenFiles += [pscustomobject]@{ Path = $Path; Original = $orig }
    }
    if ($existed -and -not (Test-Path -LiteralPath $backup)) {
        Copy-Item -LiteralPath $Path -Destination $backup -Force -ErrorAction SilentlyContinue
    }
    $dir = Split-Path -Parent $Path
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $tmp = $Path + '.tmp-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
    try {
        [System.IO.File]::WriteAllText($tmp, $Text, (New-Object System.Text.UTF8Encoding($false)))
        if ($existed) {
            # File.Replace 要求目标存在且同卷；做不到就退回删+移（仍比原地写安全，至少临时文件已完整）
            try { [System.IO.File]::Replace($tmp, $Path, $null) }
            catch {
                Remove-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
                [System.IO.File]::Move($tmp, $Path)
            }
        } else {
            [System.IO.File]::Move($tmp, $Path)
        }
    } catch {
        if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
        throw
    }
    $back = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
    if ($back -cne $Text) {
        if ($existed -and (Test-Path -LiteralPath $backup)) {
            Copy-Item -LiteralPath $backup -Destination $Path -Force -ErrorAction SilentlyContinue
        }
        throw "写入校验失败（读回内容与预期不一致），已还原：$Path"
    }
}

# 块外指纹：摘掉自己写的标记块之后剩下的文本。尾部换行不算差异 ——
# 追加块时为保证 BEGIN 落在行首会补一个换行，那是块的一部分，不是用户内容。
#
# 空顶层数组的两种写法（仅注释/空白，或注释 + 一行 `[]`）视为同一份块外内容：
# 全新 profile 的 cordis.patch.yml 就是注释 + `[]`，而 YAML 不允许在 `[]` 后
# 再追加块序列 `- insert:`。安装时会摘掉这行 `[]`，卸载时按备份还原，两边
# 指纹口径必须一致，否则安全校验会误拦，或备份还原被错误跳过。
function Test-EmptyPatchBody([string]$Text) {
    foreach ($line in ($Text -split "`r?`n")) {
        $t = $line.Trim()
        if (-not $t -or $t.StartsWith('#')) { continue }
        if ($line -match '^\[\][ \t]*$') { continue }
        return $false
    }
    return $true
}

function Remove-EmptyRootList([string]$Text) {
    if (-not (Test-EmptyPatchBody $Text)) { return $Text }
    return [regex]::Replace($Text, '(?m)^\[\][ \t]*\r?\n?', '')
}

function Add-EmptyRootListIfNeeded([string]$Text) {
    if (-not (Test-EmptyPatchBody $Text)) { return $Text }
    if ($Text -match '(?m)^\[\][ \t]*$') { return $Text }
    if ($Text.Length -gt 0 -and -not $Text.EndsWith("`n")) { $Text += "`n" }
    return ($Text + "[]`n")
}

function Get-OutsideFingerprint([string]$Text) {
    $body = Remove-ManagedBlock $Text
    $body = Remove-EmptyRootList $body
    return (Get-TextSha256 ($body.TrimEnd("`r", "`n")))
}

# 并发锁：两个安装进程同时改同一份 profile 会互相覆盖（读-改-写竞态）。
# 用 CreateNew 原子创建（等价 POSIX 的 O_EXCL）；锁里记 pid + 时间，
# pid 不存活 / 内容损坏 / 超过 120 秒都算陈旧并回收 —— 与 lib/lock.js 同一套规则。
function Get-PojiaLock([string]$HomeDir) {
    $lockFile = Join-Path $HomeDir '.pojia-install.lock'
    $deadline = (Get-Date).AddSeconds(30)
    while ($true) {
        try {
            $fs = [System.IO.File]::Open($lockFile, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
            try {
                $payload = '{"pid":' + $PID + ',"host":"' + $env:COMPUTERNAME + '","at":"' + (Get-Date).ToString('o') + '"}'
                $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
                $fs.Write($bytes, 0, $bytes.Length)
            } finally { $fs.Close() }
            return $lockFile
        } catch [System.IO.IOException] {
            # 锁已存在：先判断是不是陈旧
            $stale = $false
            if (Test-Path -LiteralPath $lockFile) {
                try {
                    $raw = [System.IO.File]::ReadAllText($lockFile, [System.Text.Encoding]::UTF8)
                    $info = $raw | ConvertFrom-Json
                    $holderPid = [int]$info.pid
                    if (-not (Get-Process -Id $holderPid -ErrorAction SilentlyContinue)) { $stale = $true }
                } catch { $stale = $true }   # 内容损坏 = 写一半崩了
                $age = ((Get-Date) - (Get-Item -LiteralPath $lockFile).LastWriteTime).TotalSeconds
                if ($age -gt 120) { $stale = $true }
            } else { $stale = $true }
            if ($stale) {
                Remove-Item -LiteralPath $lockFile -Force -ErrorAction SilentlyContinue
                continue
            }
            if ((Get-Date) -gt $deadline) {
                throw ("另一个安装进程正在写 profile（" + $lockFile + "）。等它结束再试；确认没有在跑的话，删掉这个文件。")
            }
            Start-Sleep -Milliseconds 200
        }
    }
}

function Remove-PojiaLock([string]$LockFile) {
    if ($LockFile -and (Test-Path -LiteralPath $LockFile)) {
        Remove-Item -LiteralPath $LockFile -Force -ErrorAction SilentlyContinue
    }
}

function Get-TextSha256([string]$Text) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($Text)
        return ([System.BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '')
    } finally { $sha.Dispose() }
}

# --- 解析 home / profile ---
if (-not $DshHome) { $DshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' } }
$profileDir = Join-Path (Join-Path $DshHome 'profiles') $Profile
$pluginsDir = Join-Path $DshHome 'plugins'
$targetDir = Join-Path $pluginsDir $pluginName
$toolchainDir = Join-Path $DshHome 'toolchain'

# --- 依赖（Node.js / pnpm）探测与自动安装 ---------------------------------------
function Ask-Yes([string]$Prompt) {
    if ($Yes) { Write-Host "    $Prompt -> 直接装（-Yes）" -ForegroundColor Cyan; return $true }
    if ($NoDeps) { return $false }
    if ([Console]::IsInputRedirected) {
        Write-Warn "非交互环境，不自动装：$Prompt（加 -Yes 可自动装）"
        return $false
    }
    Write-Host -NoNewline "    $Prompt [Y/n] " -ForegroundColor Yellow
    try { $ans = Read-Host } catch { return $false }
    if ([string]::IsNullOrWhiteSpace($ans)) { return $true }
    return ($ans.Trim() -match '^(y|yes|是)$')
}

function Find-Node {
    if (Get-Command node -ErrorAction SilentlyContinue) { return $true }
    $dirs = New-Object System.Collections.ArrayList
    foreach ($p in @(
        $(if ($env:ProgramFiles) { Join-Path $env:ProgramFiles 'nodejs' }),
        $(if (${env:ProgramFiles(x86)}) { Join-Path ${env:ProgramFiles(x86)} 'nodejs' }),
        $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Programs\nodejs' }),
        $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Volta\bin' }),
        $toolchainDir
    )) {
        if ($p) { [void]$dirs.Add($p) }
    }
    foreach ($glob in @(
        $(if ($env:APPDATA) { Join-Path $env:APPDATA 'nvm\v*' }),
        $(Join-Path $toolchainDir 'node-v*')
    )) {
        if (-not $glob) { continue }
        Get-Item -Path $glob -ErrorAction SilentlyContinue | ForEach-Object { [void]$dirs.Add($_.FullName) }
    }
    foreach ($d in $dirs) {
        if (Test-Path -LiteralPath (Join-Path $d 'node.exe')) {
            $env:PATH = "$d;$env:PATH"
            return $true
        }
    }
    return $false
}

function Find-Pnpm {
    if (Get-Command pnpm -ErrorAction SilentlyContinue) { return $true }
    $dirs = New-Object System.Collections.ArrayList
    foreach ($p in @(
        $(if ($env:APPDATA) { Join-Path $env:APPDATA 'npm' }),
        $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'pnpm' }),
        $(if ($env:ProgramFiles) { Join-Path $env:ProgramFiles 'nodejs' }),
        $toolchainDir
    )) {
        if ($p) { [void]$dirs.Add($p) }
    }
    if (Get-Command npm -ErrorAction SilentlyContinue) {
        $prefix = (& npm prefix -g 2>$null | Out-String).Trim()
        if ($prefix) { [void]$dirs.Add($prefix) }
    }
    Get-Item -Path (Join-Path $toolchainDir 'node-v*') -ErrorAction SilentlyContinue |
        ForEach-Object { [void]$dirs.Add($_.FullName) }
    foreach ($d in $dirs) {
        foreach ($name in @('pnpm.cmd', 'pnpm.exe', 'pnpm.ps1')) {
            if (Test-Path -LiteralPath (Join-Path $d $name)) {
                $env:PATH = "$d;$env:PATH"
                return $true
            }
        }
    }
    return $false
}

function Install-NodeAuto {
    try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

    if (Get-Command winget -ErrorAction SilentlyContinue) {
        Write-Step "用 winget 安装 Node.js LTS"
        & winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements --disable-interactivity
        if ($env:ProgramFiles) {
            $std = Join-Path $env:ProgramFiles 'nodejs'
            if (Test-Path -LiteralPath (Join-Path $std 'node.exe')) { $env:PATH = "$std;$env:PATH" }
        }
        if (Find-Node) {
            Write-Ok "Node $(& node -v) 已就绪（winget）"
            return $true
        }
        Write-Warn "winget 没装成，改用官方 zip"
    }

    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'win-arm64' } else { 'win-x64' }
    Write-Step "下载 Node.js 官方 zip（$arch）"
    $sums = $null; $file = $null; $url = $null
    foreach ($base in @('latest-v22.x', 'latest-v24.x', 'latest')) {
        try {
            $sums = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 30 "https://nodejs.org/dist/$base/SHASUMS256.txt").Content
        } catch { continue }
        $m = [regex]::Match($sums, "node-v[0-9][0-9.]*-$arch\.zip")
        if ($m.Success) { $file = $m.Value; $url = "https://nodejs.org/dist/$base/$file"; break }
    }
    if (-not $url) {
        Write-Err "取不到 Node.js 下载地址（网络不通？）。手动装：https://nodejs.org/"
        return $false
    }

    $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("pojia-node-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Path $tmp -Force | Out-Null
    try {
        $zip = Join-Path $tmp $file
        Invoke-WebRequest -UseBasicParsing -TimeoutSec 600 -Uri $url -OutFile $zip
        $want = ($sums -split "`n" | Where-Object { $_ -match [regex]::Escape($file) } | ForEach-Object { ($_ -split '\s+')[0] } | Select-Object -First 1)
        $got = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLower()
        if ($want -and $want.ToLower() -ne $got) {
            Write-Err "sha256 校验失败，已中止（可能有中间人/下载损坏）"
            return $false
        }
        New-Item -ItemType Directory -Path $toolchainDir -Force | Out-Null
        Expand-Archive -LiteralPath $zip -DestinationPath $toolchainDir -Force
        $nodeDir = Join-Path $toolchainDir ([System.IO.Path]::GetFileNameWithoutExtension($file))
        if (-not (Test-Path -LiteralPath (Join-Path $nodeDir 'node.exe'))) {
            Write-Err "解压完成但找不到 node.exe：$nodeDir"
            return $false
        }
        $env:PATH = "$nodeDir;$env:PATH"
        $userPath = [Environment]::GetEnvironmentVariable('PATH', 'User')
        if ($userPath -notlike "*$nodeDir*") {
            [Environment]::SetEnvironmentVariable('PATH', "$nodeDir;$userPath", 'User')
            Write-Warn "已把 $nodeDir 写进用户 PATH（新开的终端生效）"
        }
        Write-Ok "Node $(& node -v) 已装到 $nodeDir"
        return $true
    } catch {
        Write-Err "下载/解压失败：$($_.Exception.Message)"
        return $false
    } finally {
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Ensure-Node {
    if (Find-Node) {
        $major = 0
        try { $major = [int]((& node -p "process.versions.node.split('.')[0]" 2>$null | Out-String).Trim()) } catch { $major = 0 }
        if ($major -ge 18) { Write-Ok "Node $(& node -v)"; return $true }
        Write-Warn "Node 版本偏低（$(& node -v)），DSH 需要 >= 18"
        if (-not (Ask-Yes "要我自动装一份 Node.js LTS 到 $toolchainDir 吗？")) { return $false }
        return (Install-NodeAuto)
    }
    Write-Warn "没检测到 Node.js（DSH 本身需要 >= 18）"
    if (-not (Ask-Yes "要我自动帮你装 Node.js 吗？")) { return $false }
    return (Install-NodeAuto)
}

function Install-PnpmAuto {
    if (Get-Command npm -ErrorAction SilentlyContinue) {
        Write-Step "用 npm 全局安装 pnpm"
        & npm install -g pnpm --no-fund --no-audit
        if ($LASTEXITCODE -eq 0 -and (Find-Pnpm)) {
            Write-Ok "pnpm $(& pnpm -v) 已就绪（npm）"
            return $true
        }
        Write-Warn "npm -g 没装成（常见原因：全局目录没有写权限）"
    }

    if (Get-Command corepack -ErrorAction SilentlyContinue) {
        Write-Step "用 corepack 启用 pnpm"
        & corepack enable pnpm 2>$null
        if ($LASTEXITCODE -ne 0) { & corepack prepare pnpm@latest --activate 2>$null }
        if (Find-Pnpm) {
            Write-Ok "pnpm $(& pnpm -v) 已就绪（corepack）"
            return $true
        }
        Write-Warn "corepack 没能启用 pnpm"
    }

    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        Write-Step "本机没有 npm，先装一份私有 Node.js（自带 npm）"
        if ((Install-NodeAuto) -and (Get-Command npm -ErrorAction SilentlyContinue)) {
            & npm install -g pnpm --no-fund --no-audit
            if ($LASTEXITCODE -eq 0 -and (Find-Pnpm)) {
                Write-Ok "pnpm $(& pnpm -v) 已就绪"
                return $true
            }
        }
    }

    Write-Err "pnpm 自动安装没成功。手动装：npm i -g pnpm（或见 https://pnpm.io/installation）"
    return $false
}

function Ensure-Pnpm {
    if (Find-Pnpm) {
        Write-Ok "pnpm $(& pnpm -v)"
        return $true
    }
    Write-Warn "没检测到 pnpm（安装 profile 依赖要用它）"
    if (-not (Ask-Yes "要我自动帮你装 pnpm 吗？")) { return $false }
    return (Install-PnpmAuto)
}


Write-Step "目标 home: $DshHome"
if (-not (Test-Path -LiteralPath (Join-Path $DshHome 'profiles') -PathType Container)) {
    Write-Err "目录里没有 profiles 子目录：$DshHome。请先启动一次 DSH 生成 profile。"
    exit 1
}
if (-not (Test-Path -LiteralPath $profileDir -PathType Container)) {
    Write-Err "profile 不存在：$profileDir"
    exit 1
}
Write-Ok "profile: $profileDir"

function Edit-ProfilePackage([bool]$Install) {
    $pkg = Join-Path $profileDir 'package.json'
    if (-not (Test-Path $pkg)) { Write-Err "缺少 package.json: $pkg"; exit 1 }
    $raw = Get-Utf8 $pkg
    $json = $raw | ConvertFrom-Json
    if (-not $json.dsh -or -not $json.dsh.profile) { Write-Err "profile 结构异常（缺 dsh.profile）: $pkg"; exit 1 }

    # 写入前给"不该动的部分"拍一张快照：这份 package.json 是用户 profile 的，
    # 我们只被授权改 dependencies.<plugin> 与 dsh.profile.bundles 两处。
    # 其余顶层键（devDependencies / pnpm / 其它 dsh 字段）必须原样活下来 ——
    # 整文件重新序列化最容易在这类地方悄悄丢东西，所以写完要逐个比回来。
    # 注意 @($null) 的长度是 1 不是 0：空对象取 Properties.Name 会返回 $null，
    # 不过滤就会把"没有依赖"误判成"丢了一个依赖"。
    $keysBefore = @($json.PSObject.Properties.Name | Where-Object { $_ })
    $snapshot = @{}
    foreach ($k in $keysBefore) {
        if ($k -eq 'dependencies') { continue }
        if ($k -eq 'dsh') {
            $dshCopy = $json.dsh | ConvertTo-Json -Depth 12 -Compress
            $snapshot['dsh'] = $dshCopy
            continue
        }
        $snapshot[$k] = ($json.$k | ConvertTo-Json -Depth 12 -Compress)
    }
    $bundlesBefore = @($json.dsh.profile.bundles)
    $depsBefore = if ($json.dependencies) { @($json.dependencies.PSObject.Properties.Name | Where-Object { $_ }) } else { @() }

    if ($Install) {
        if (-not $json.dependencies) { $json.dependencies = [ordered]@{} }
        $json.dependencies | Add-Member -NotePropertyName $pluginName -NotePropertyValue "file:../../plugins/$pluginName" -Force
        $bundles = @($json.dsh.profile.bundles | Where-Object { $_ -ne $pluginName }) + $pluginName
        $json.dsh.profile.bundles = $bundles
    } else {
        if ($json.dependencies.PSObject.Properties.Name -contains $pluginName) {
            $json.dependencies.PSObject.Properties.Remove($pluginName)
        }
        $json.dsh.profile.bundles = @($json.dsh.profile.bundles | Where-Object { $_ -ne $pluginName })
    }
    # 保留顺序：deps 用 OrderedDictionary 序列化
    $out = $json | ConvertTo-Json -Depth 12
    Set-Utf8 $pkg ($out + "`n")

    # --- 写后校验：结构没被改坏，且只动了该动的两处 ---
    $check = $null
    try { $check = (Get-Utf8 $pkg) | ConvertFrom-Json } catch {
        Write-Err "package.json 写入后无法解析，已从备份还原：$pkg"
        $bak = $pkg + '.pojia.bak'
        if (Test-Path -LiteralPath $bak) { Copy-Item -LiteralPath $bak -Destination $pkg -Force }
        Undo-WrittenFiles
        exit 1
    }
    $lost = @()
    foreach ($k in $keysBefore) {
        if ($k -eq 'dependencies' -or $k -eq 'dsh') { continue }
        if (-not ($check.PSObject.Properties.Name -contains $k)) { $lost += $k; continue }
        $now = ($check.$k | ConvertTo-Json -Depth 12 -Compress)
        if ($now -cne $snapshot[$k]) { $lost += $k }
    }
    if ($lost.Count -gt 0) {
        Write-Err ("package.json 其它字段被改动了（" + ($lost -join ', ') + "），已从备份还原")
        $bak = $pkg + '.pojia.bak'
        if (Test-Path -LiteralPath $bak) { Copy-Item -LiteralPath $bak -Destination $pkg -Force }
        Undo-WrittenFiles
        exit 1
    }
    # dsh 段除 profile.bundles 外也得原样：比的时候先把 bundles 归一化回原值
    $bundlesAfter = @($check.dsh.profile.bundles)
    $depsAfter = if ($check.dependencies) { @($check.dependencies.PSObject.Properties.Name | Where-Object { $_ }) } else { @() }
    if ($Install) {
        if (-not ($bundlesAfter -contains $pluginName)) {
            Write-Err "package.json 写入后 bundles 里没有 $pluginName，已从备份还原"
            $bak = $pkg + '.pojia.bak'
            if (Test-Path -LiteralPath $bak) { Copy-Item -LiteralPath $bak -Destination $pkg -Force }
            Undo-WrittenFiles
            exit 1
        }
        if (-not ($depsAfter -contains $pluginName)) {
            Write-Err "package.json 写入后 dependencies 里没有 $pluginName，已从备份还原"
            $bak = $pkg + '.pojia.bak'
            if (Test-Path -LiteralPath $bak) { Copy-Item -LiteralPath $bak -Destination $pkg -Force }
            Undo-WrittenFiles
            exit 1
        }
    } else {
        if ($bundlesAfter -contains $pluginName) {
            Write-Err "package.json 卸载后 bundles 里仍残留 $pluginName，已从备份还原"
            $bak = $pkg + '.pojia.bak'
            if (Test-Path -LiteralPath $bak) { Copy-Item -LiteralPath $bak -Destination $pkg -Force }
            Undo-WrittenFiles
            exit 1
        }
    }
    # 其它依赖一个都不能少（这是最容易在重新序列化时丢的东西）
    $lostDeps = @($depsBefore | Where-Object { $_ -and $_ -ne $pluginName -and -not ($depsAfter -contains $_) })
    if ($lostDeps.Count -gt 0) {
        Write-Err ("package.json 里有依赖丢失（" + ($lostDeps -join ', ') + "），已从备份还原")
        $bak = $pkg + '.pojia.bak'
        if (Test-Path -LiteralPath $bak) { Copy-Item -LiteralPath $bak -Destination $pkg -Force }
        Undo-WrittenFiles
        exit 1
    }
    Write-Ok "package.json 已更新（$pluginName）"
}

# 与 install.sh（macOS/Linux）共用同一对标记，两个脚本可互相幂等卸载。
$BEGIN = "# >>> dsh-pojia managed block - do not edit inside"
$BEGIN_LEGACY = "# >>> dsh-pojia managed block (install.ps1) - do not edit inside"
$END   = "# <<< dsh-pojia managed block"

function Remove-ManagedBlock([string]$Text) {
    foreach ($marker in @($BEGIN, $BEGIN_LEGACY)) {
        $i = $Text.IndexOf($marker)
        while ($i -ge 0) {
            $j = $Text.IndexOf($END, $i)
            if ($j -lt 0) { break }
            $j += $END.Length
            if ($j -lt $Text.Length -and $Text[$j] -eq "`r") { $j++ }
            if ($j -lt $Text.Length -and $Text[$j] -eq "`n") { $j++ }
            $Text = $Text.Substring(0, $i) + $Text.Substring($j)
            $i = $Text.IndexOf($marker)
        }
    }
    return $Text
}

function Edit-ProfilePatch([bool]$Install) {
    $patch = Join-Path $profileDir 'cordis.patch.yml'
    if (-not (Test-Path $patch)) { Write-Warn "cordis.patch.yml 不存在，跳过 patch 注册"; return }
    $text = Get-Utf8 $patch
    # 块外字节指纹：这份 patch 里还有模型、MCP、主题、预设覆盖等几十项配置，
    # 我们只被授权写自己那对标记之间的内容。摘掉块之后剩下的文本必须逐字节不变，
    # 否则就是动了别人的配置 —— 直接拒绝写入并还原。
    $outsideBefore = Get-OutsideFingerprint $text
    # 先移除旧块（幂等）
    $text = Remove-ManagedBlock $text
    # 卸载时：备份还在、且用户装完之后没动过这份 patch，就直接用备份逐字还原。
    # 只摘块会把当初为了对齐行首补的那个换行留在文件末尾，逐字还原才干净。
    if (-not $Install) {
        $bakFile = $patch + '.pojia.bak'
        if (Test-Path -LiteralPath $bakFile) {
            $bakRaw = Get-Utf8 $bakFile
            if ((Get-OutsideFingerprint $bakRaw) -eq $outsideBefore) {
                $text = Remove-ManagedBlock $bakRaw
            }
        }
    }
    # 全新 profile 的 cordis.patch.yml 是注释 + `[]`（空顶层数组）。YAML 不允许
    # 在流式 `[]` 后再接块序列，追加 `- insert:` 会让 DSH 启动时解析失败；
    # 安装时把空数组那行摘掉，块序列成为文档根；卸载后若文档为空则补回 `[]`。
    if ($Install) {
        $text = Remove-EmptyRootList $text
    } else {
        $text = Add-EmptyRootListIfNeeded $text
    }
    # 块外已有顶层 `- id: dsh-pojia`：用户手写的，或早期版本留下的无标记条目。
    # 这时再追加一块就是两条同 id 条目 —— cordis 对同 id 是按键整体替换，
    # 两条谁盖谁取决于顺序，行为不可预期。宁可不写，也不制造重复。
    if ($Install) {
        $dupe = @($text -split "`r?`n" | Where-Object { $_ -match '^- id:\s*[''"]?dsh-pojia[''"]?\s*(#.*)?$' })
        if ($dupe.Count -gt 0) {
            Write-Warn "cordis.patch.yml 里已有一条顶层 dsh-pojia 条目（不是本工具写的），本次不重复追加"
            Write-Warn "  它已经在生效；想让本工具接管，删掉那条再重跑安装"
            return
        }
    }
    if ($Install) {
        $block = ""
        if (-not $text.EndsWith("`n")) { $block += "`n" }
        $block += "$BEGIN`n" +
                  "- insert:`n" +
                  "    - id: dsh-pojia`n" +
                  "      name: 'dsh-pojia'`n" +
                  "`n$END`n"
        $text += $block
    }
    $outsideAfterWrite = Get-OutsideFingerprint $text
    if ($outsideAfterWrite -ne $outsideBefore) {
        Write-Err "cordis.patch.yml 块外内容会被改动，已放弃写入（原文件未动）"
        Undo-WrittenFiles
        exit 1
    }
    Set-Utf8 $patch $text
    # 落盘后再验一次：磁盘上的块外内容必须与写入前一致
    $outsideAfterDisk = Get-OutsideFingerprint (Get-Utf8 $patch)
    if ($outsideAfterDisk -ne $outsideBefore) {
        Write-Err "cordis.patch.yml 落盘后块外内容不一致，已从备份还原"
        $bak = $patch + '.pojia.bak'
        if (Test-Path -LiteralPath $bak) { Copy-Item -LiteralPath $bak -Destination $patch -Force }
        Undo-WrittenFiles
        exit 1
    }
    Write-Ok "cordis.patch.yml 已更新"
}

if ($Uninstall) {
    Write-Step "卸载 $pluginName"
    $lockFile = Get-PojiaLock $DshHome
    try {
        Edit-ProfilePackage $false
        Edit-ProfilePatch $false
    } catch {
        Write-Err ("写入 profile 失败：" + $_.Exception.Message)
        Undo-WrittenFiles
        exit 1
    } finally {
        Remove-PojiaLock $lockFile
    }
    # 清掉 fallback 建的 node_modules 链接 / 副本（只删这一项，不碰别的依赖）
    $linkPath = Join-Path $profileDir "node_modules\$pluginName"
    if (Test-Path -LiteralPath $linkPath) {
        $item = Get-Item -LiteralPath $linkPath -Force
        if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
            # junction：用 rmdir 只删链接，绝不动目标目录内容
            & cmd /c rmdir "$linkPath" 2>$null | Out-Null
            if (-not (Test-Path -LiteralPath $linkPath)) { Write-Ok "已删除 node_modules\$pluginName 链接" }
        } else {
            Remove-Item -LiteralPath $linkPath -Recurse -Force -ErrorAction SilentlyContinue
            Write-Ok "已删除 node_modules\$pluginName 副本"
        }
    }
    if (Test-Path -LiteralPath $targetDir) {
        Remove-Item -LiteralPath $targetDir -Recurse -Force
        Write-Ok "已删除 $targetDir"
    } else {
        Write-Warn "插件目录不存在：$targetDir"
    }
    Write-Host "`n卸载完成。请完全退出并重新打开 DSH。" -ForegroundColor Green
    exit 0
}

# --- 安装 ---
if (-not (Test-Path -LiteralPath (Join-Path $srcDir 'package.json'))) {
    Write-Err "当前目录不像插件包（缺 package.json）：$srcDir"
    exit 1
}
# 提前确认两个目录都写得进去：插件目录放代码，profile 目录放注册。
# 装在 Program Files、只读盘、或企业策略锁目录时，这里就给出人话，
# 而不是让后面的 Copy-Item 抛一屏红色堆栈。
foreach ($dir in @($pluginsDir, $profileDir)) {
    if (-not (Test-DirWritable $dir)) {
        Write-Err "没有写权限：$dir"
        Write-Err "  用管理员身份重跑，或把 DSH home 换到可写位置（-DshHome）。"
        exit 1
    }
}

Write-Step "复制插件到 $targetDir"
if (-not (Test-Path -LiteralPath $pluginsDir)) { New-Item -ItemType Directory -Path $pluginsDir -Force | Out-Null }
if (Test-Path -LiteralPath $targetDir) { Remove-Item -LiteralPath $targetDir -Recurse -Force }
Copy-Item -LiteralPath $srcDir -Destination $targetDir -Recurse -Force
# 不把安装脚本自身和压缩包带进插件目录
foreach ($junk in @('install.ps1', 'install.sh')) {
    Remove-Item -LiteralPath (Join-Path $targetDir $junk) -Force -ErrorAction SilentlyContinue
}
Remove-Item -Path (Join-Path $targetDir '*.zip') -Force -ErrorAction SilentlyContinue
Remove-Item -Path (Join-Path $targetDir '*.tgz') -Force -ErrorAction SilentlyContinue
Remove-Item -Path (Join-Path $targetDir 'dsh-pojia-*-installer') -Recurse -Force -ErrorAction SilentlyContinue
Write-Ok "插件已复制"

$lockFile = Get-PojiaLock $DshHome
try {
    Edit-ProfilePackage $true
    Edit-ProfilePatch $true
} catch {
    Write-Err ("写入 profile 失败：" + $_.Exception.Message)
    Undo-WrittenFiles
    exit 1
} finally {
    Remove-PojiaLock $lockFile
}

# --- 依赖检查：Node.js / pnpm（缺了会问你要不要自动装）---
$nodeReady = Ensure-Node
if (-not $nodeReady) {
    Write-Warn "缺 Node.js：注册已经写好，但 DSH 跑插件需要 Node.js >= 18，装好后重启 DSH。"
}

# --- 装 profile 依赖（装失败要如实报告，并保证插件至少能被 DSH 加载）---
function Ensure-PluginLink {
    $nm = Join-Path $profileDir 'node_modules'
    $link = Join-Path $nm $pluginName
    New-Item -ItemType Directory -Path $nm -Force | Out-Null
    if (Test-Path -LiteralPath $link) {
        Remove-Item -LiteralPath $link -Recurse -Force -ErrorAction SilentlyContinue
    }
    try {
        New-Item -ItemType Junction -Path $link -Target $targetDir -ErrorAction Stop | Out-Null
        Write-Ok "已手动链接 node_modules\$pluginName → $targetDir"
        return $true
    } catch {
        try {
            Copy-Item -LiteralPath $targetDir -Destination $link -Recurse -Force -ErrorAction Stop
            Write-Ok "已复制插件到 node_modules\$pluginName（junction 不可用时退回复制）"
            return $true
        } catch {
            Write-Warn "手动链接插件也失败了：$($_.Exception.Message)"
            return $false
        }
    }
}

function Show-PnpmHint([string]$Text) {
    if ($Text -match 'ERR_PNPM_INVALID_VERSION_UNION') {
        Write-Warn "profile 里有一条 URL / tarball 形式的依赖，当前 pnpm 不接受这种写法（与本插件无关）。"
        Write-Warn "处理办法：把 package.json 里的 https://…/tar.gz/<sha> 改成 github:owner/repo#<sha>，或临时用 pnpm 9（npm i -g pnpm@9）再装。"
    } elseif ($Text -match 'ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED') {
        Write-Warn "profile 里从 GitHub 拉下来的包要跑构建脚本，pnpm 要求显式放行（与本插件无关）。"
        Write-Warn "处理办法：在 $profileDir\pnpm-workspace.yaml 加 onlyBuiltDependencies（例如 - ""dsh-providers-hub""），或跑 pnpm approve-builds。"
    } elseif ($Text -match 'ERR_PNPM_') {
        Write-Warn "pnpm 报错了，完整输出在上面；profile 里原有的依赖问题需要单独修。"
    }
}

function Add-BuiltDependency([string]$Pkg) {
    $ws = Join-Path $profileDir 'pnpm-workspace.yaml'
    if (-not (Test-Path -LiteralPath $ws)) {
        Set-Utf8 $ws ("onlyBuiltDependencies:`n  - `"$Pkg`"`n")
        return $true
    }
    $text = Get-Utf8 $ws
    if ($text -match [regex]::Escape($Pkg)) { return $true }
    if ($text -match '(?m)^onlyBuiltDependencies:') {
        $text = [regex]::Replace($text, '(?m)^onlyBuiltDependencies:', "onlyBuiltDependencies:`n  - `"$Pkg`"")
    } else {
        if (-not $text.EndsWith("`n")) { $text += "`n" }
        $text += "`nonlyBuiltDependencies:`n  - `"$Pkg`"`n"
    }
    Set-Utf8 $ws $text
    return $true
}

$depsOk = $true
if (-not $SkipPnpmInstall) {
    if (Ensure-Pnpm) {
        Write-Step "安装 profile 依赖（pnpm install）"
        $outText = ''
        $code = 0
        Push-Location $profileDir
        try {
            $outText = (& pnpm install --config.confirmModulesPurge=false 2>&1 | Out-String)
            $code = $LASTEXITCODE
        }
        finally { Pop-Location }
        Write-Host $outText
        $errHit = ($outText -match 'ERR_PNPM_|ERR_[A-Z][A-Z_]+_|ELIFECYCLE')
        if (($code -eq 0) -and (-not $errHit)) {
            Write-Ok "pnpm install 完成"
        } else {
            $depsOk = $false
            Write-Warn "pnpm install 失败（退出码 $code），这一步的报错不是安装脚本能替你修的。"
            Show-PnpmHint $outText

            # pnpm 自己给了修法的那种（GitHub 包要跑构建脚本）：问一句，替用户改配置再重试
            if ($outText -match 'ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED') {
                $m = [regex]::Match($outText, 'The git-hosted package "([^"]+)"')
                $blocked = ''
                if ($m.Success) { $blocked = $m.Groups[1].Value -replace '@[^@]*$', '' }
                if ($blocked -and (Ask-Yes "要不要把 ""$blocked"" 加进 pnpm-workspace.yaml 的 onlyBuiltDependencies 再重试一次？")) {
                    if (Add-BuiltDependency $blocked) {
                        Write-Ok "已写入 onlyBuiltDependencies: $blocked"
                        Push-Location $profileDir
                        try {
                            $outText = (& pnpm install --config.confirmModulesPurge=false 2>&1 | Out-String)
                            $code = $LASTEXITCODE
                        }
                        finally { Pop-Location }
                        Write-Host $outText
                        if (($code -eq 0) -and (-not ($outText -match 'ERR_PNPM_|ERR_[A-Z][A-Z_]+_|ELIFECYCLE'))) {
                            $depsOk = $true
                            Write-Ok "重试后 pnpm install 完成"
                        }
                    }
                }
            }

            if (-not $depsOk) {
                if (Ensure-PluginLink) {
                    Write-Warn "插件已手动链接进 node_modules，DSH 能加载它；profile 里其它依赖修好后，在 $profileDir 重跑一次 pnpm install。"
                }
            }
        }
    } else {
        Write-Warn "跳过 pnpm install（没有 pnpm：按你的选择或当前环境）。"
        [void](Ensure-PluginLink)
    }
}

Write-Host ""
if ($depsOk -and $nodeReady) {
    Write-Host "安装完成。请完全退出并重新打开 DSH，然后在 dsh-pojia 面板点「应用」。" -ForegroundColor Green
    Write-Host "  之后用 /pojia doctor 看结论（全绿 exit 0 / 有待办 1 / 有阻断 2），或双击「点我检查是否生效-Windows.bat」。" -ForegroundColor Green
} else {
    Write-Host "安装动作做完了，但有依赖没弄好（看上面的 [!]）。" -ForegroundColor Yellow
    Write-Host "  插件本身已就位；把依赖问题修掉后，在 $profileDir 里重跑 pnpm install，再重启 DSH 点「应用」。" -ForegroundColor Yellow
    Write-Host "  只想先装插件的话，下次可以直接用 -SkipPnpmInstall（脚本会手动链接插件）。" -ForegroundColor Yellow
    exit 2
}
