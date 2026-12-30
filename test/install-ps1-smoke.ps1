# install.ps1 冒烟测试（Windows / PowerShell 5.1 与 7 都要能跑）
#
# 为什么要有这个文件：
#   install.ps1 是用户双击的第一个东西，它改的是 profile 里的 package.json 与
#   cordis.patch.yml —— 那两份文件里有用户自己的模型、MCP、主题、其它插件。
#   改坏了 DSH 直接起不来，而且 Linux CI 上完全看不见（那里只跑 install.sh）。
#   所以这里用「假 home」把真实脚本完整跑一遍，断言只动该动的地方。
#
# 断言口径：
#   · 块外内容逐字不变（SHA256，摘掉自己写的标记块之后比）
#   · package.json 里除 dependencies.<plugin> / dsh.profile.bundles 外一个字段都不能少
#   · 首次写入前留 <file>.pojia.bak，卸载时按它逐字还原
#   · 重复安装幂等（只有一份块）
#   · 真机 ~/.dsh 前后零改动（这条最重要：测试绝不能碰用户真实 profile）
#
# 用法： powershell -ExecutionPolicy Bypass -File test\install-ps1-smoke.ps1

$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$InstallPs1 = Join-Path $RepoRoot 'install.ps1'
$PluginName = 'dsh-pojia'

$script:Failures = @()
$script:PassCount = 0

function Assert-True {
    param([bool]$Condition, [Parameter(Mandatory)][string]$Name, [string]$Detail = '')
    if ($Condition) {
        Write-Host ("  [PASS] " + $Name) -ForegroundColor Green
        $script:PassCount++
    } else {
        Write-Host ("  [FAIL] " + $Name + $(if ($Detail) { ' :: ' + $Detail } else { '' })) -ForegroundColor Red
        $script:Failures += $Name
    }
}

function Get-Sha256([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return '<missing>' }
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
}

function Get-OutsideText([string]$Text) {
    $begin = '# >>> dsh-pojia managed block - do not edit inside'
    $beginOld = '# >>> dsh-pojia managed block (install.ps1) - do not edit inside'
    $end = '# <<< dsh-pojia managed block'
    foreach ($marker in @($begin, $beginOld)) {
        $i = $Text.IndexOf($marker)
        while ($i -ge 0) {
            $j = $Text.IndexOf($end, $i)
            if ($j -lt 0) { break }
            $j += $end.Length
            if ($j -lt $Text.Length -and $Text[$j] -eq "`r") { $j++ }
            if ($j -lt $Text.Length -and $Text[$j] -eq "`n") { $j++ }
            $Text = $Text.Substring(0, $i) + $Text.Substring($j)
            $i = $Text.IndexOf($marker)
        }
    }
    return $Text.TrimEnd("`r", "`n")
}

# ---------------------------------------------------------------
# A. 脚本自身契约
# ---------------------------------------------------------------
Write-Host ''
Write-Host '=== A. 脚本自身契约 ===' -ForegroundColor Cyan

Assert-True (Test-Path -LiteralPath $InstallPs1) 'install.ps1 存在' $InstallPs1
$bytes = [System.IO.File]::ReadAllBytes($InstallPs1)
$hasBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
Assert-True $hasBom 'install.ps1 带 UTF-8 BOM（PS 5.1 中文依赖它）'
$installText = [System.IO.File]::ReadAllText($InstallPs1, [System.Text.Encoding]::UTF8)
Assert-True ($installText -match 'function Get-OutsideFingerprint') 'install.ps1 有块外指纹函数'
Assert-True ($installText -match '\.pojia\.bak') 'install.ps1 会留 .pojia.bak 备份'

# ---------------------------------------------------------------
# B. 假 home 全链路（真实调用 install.ps1，不碰真机）
# ---------------------------------------------------------------
Write-Host ''
Write-Host '=== B. 假 home 全链路 ===' -ForegroundColor Cyan

$root = Join-Path ([System.IO.Path]::GetTempPath()) ('pojia-smoke-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$srcDir = Join-Path $root 'src'
$fakeHome = Join-Path $root 'home'
$fakeDsh = Join-Path $fakeHome '.dsh'
$profileDir = Join-Path $fakeDsh 'profiles\desktop'
New-Item -ItemType Directory -Force -Path $srcDir, $profileDir, (Join-Path $fakeDsh 'plugins') | Out-Null

# 插件包最小副本（install.ps1 只要求 package.json 在）
Copy-Item -LiteralPath $InstallPs1 -Destination $srcDir -Force
[System.IO.File]::WriteAllText((Join-Path $srcDir 'package.json'),
    '{"name":"dsh-pojia","version":"0.0.0","main":"lib/index.js"}',
    (New-Object System.Text.UTF8Encoding($false)))
New-Item -ItemType Directory -Force -Path (Join-Path $srcDir 'lib') | Out-Null
[System.IO.File]::WriteAllText((Join-Path $srcDir 'lib\index.js'), 'export default {}', (New-Object System.Text.UTF8Encoding($false)))

# 假 profile：故意用 4 空格缩进、带用户自己的依赖与自定义字段、patch 里带中文
$pkgPath = Join-Path $profileDir 'package.json'
$patchPath = Join-Path $profileDir 'cordis.patch.yml'
$pkgOrig = @'
{
    "name": "dsh-profile-desktop",
    "private": true,
    "devDependencies": {
        "typescript": "^5.4.0"
    },
    "dependencies": {
        "@deepseek-ai/dsh-web-app": "0.2.2-rc.5",
        "dsh-providers-hub": "github:someone/hub#abc123"
    },
    "dsh": {
        "profile": {
            "bundles": [
                "@deepseek-ai/dsh-web-app",
                "dsh-providers-hub"
            ]
        },
        "otherField": { "keep": true, "nested": [1, 2, 3] }
    }
}
'@
$patchOrig = @'
# my own patch
- id: agent-default-model
  name: '@deepseek-ai/dsh-agent-default-model'
  config:
    provider: a2a
    model: 我自己选的模型

- id: agent-preset-registry
  config:
    default: standard
    selectedDefault: cordis
'@
[System.IO.File]::WriteAllText($pkgPath, $pkgOrig, (New-Object System.Text.UTF8Encoding($false)))
[System.IO.File]::WriteAllText($patchPath, $patchOrig, (New-Object System.Text.UTF8Encoding($false)))

# 真机零改动基线（存在才比）
$realHome = $env:USERPROFILE
$realPatch = if ($realHome) { Join-Path $realHome '.dsh\profiles\desktop\cordis.patch.yml' } else { '' }
$realPkg = if ($realHome) { Join-Path $realHome '.dsh\profiles\desktop\package.json' } else { '' }
$realPatchBefore = if ($realPatch) { Get-Sha256 $realPatch } else { '' }
$realPkgBefore = if ($realPkg) { Get-Sha256 $realPkg } else { '' }

$patchOutsideBefore = Get-OutsideText $patchOrig
$patchOutsideHashBefore = (Get-FileHash -InputStream ([System.IO.MemoryStream]::new([System.Text.Encoding]::UTF8.GetBytes($patchOutsideBefore))) -Algorithm SHA256).Hash

try {
    $runInstall = {
        $out = & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $srcDir 'install.ps1') `
            -DshHome $fakeDsh -SkipPnpmInstall -NoDeps 2>&1
        return [pscustomobject]@{ Code = $LASTEXITCODE; Text = (($out | ForEach-Object { $_.ToString() }) -join "`n") }
    }
    $runUninstall = {
        $out = & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $srcDir 'install.ps1') `
            -DshHome $fakeDsh -Uninstall -Profile desktop 2>&1
        return [pscustomobject]@{ Code = $LASTEXITCODE; Text = (($out | ForEach-Object { $_.ToString() }) -join "`n") }
    }

    # --- B1. 首次安装 ---
    $r1 = & $runInstall
    Assert-True ($r1.Code -eq 0) '首次安装退出码 0' $r1.Text

    $patchAfter1 = [System.IO.File]::ReadAllText($patchPath, [System.Text.Encoding]::UTF8)
    Assert-True (([regex]::Matches($patchAfter1, [regex]::Escape('# >>> dsh-pojia managed block')).Count) -eq 1) 'patch 里写入且仅写入一份标记块'
    Assert-True (([regex]::Matches($patchAfter1, '(?m)^\s*- id: dsh-pojia\s*$')).Count -eq 1) 'patch 里恰好一条 dsh-pojia 条目'
    $patchOutsideHashAfter1 = (Get-FileHash -InputStream ([System.IO.MemoryStream]::new([System.Text.Encoding]::UTF8.GetBytes((Get-OutsideText $patchAfter1)))) -Algorithm SHA256).Hash
    Assert-True ($patchOutsideHashAfter1 -eq $patchOutsideHashBefore) 'patch 块外内容逐字未变（SHA256）'

    Assert-True (Test-Path -LiteralPath ($patchPath + '.pojia.bak')) 'patch 留了 .pojia.bak 备份'
    Assert-True (Test-Path -LiteralPath ($pkgPath + '.pojia.bak')) 'package.json 留了 .pojia.bak 备份'
    $bakPatch = [System.IO.File]::ReadAllText($patchPath + '.pojia.bak', [System.Text.Encoding]::UTF8)
    Assert-True ($bakPatch -ceq $patchOrig) 'patch 备份是原始内容（逐字）'

    $pkgAfter1 = [System.IO.File]::ReadAllText($pkgPath, [System.Text.Encoding]::UTF8)
    $j1 = $pkgAfter1 | ConvertFrom-Json
    Assert-True ($j1.dependencies.'dsh-pojia' -eq 'file:../../plugins/dsh-pojia') 'package.json dependencies 加了本插件'
    Assert-True (@($j1.dsh.profile.bundles) -contains 'dsh-pojia') 'package.json bundles 加了本插件'
    Assert-True (@($j1.dsh.profile.bundles) -contains '@deepseek-ai/dsh-web-app') '原有 bundle 没被冲掉'
    Assert-True (@($j1.dependencies.PSObject.Properties.Name) -contains 'dsh-providers-hub') '原有依赖没被冲掉'
    Assert-True (@($j1.dependencies.PSObject.Properties.Name) -contains '@deepseek-ai/dsh-web-app') '原有 web-app 依赖没被冲掉'
    Assert-True ($j1.devDependencies.typescript -eq '^5.4.0') 'devDependencies 保住'
    Assert-True ($j1.dsh.otherField.keep -eq $true) 'dsh 段的自定义字段保住'
    Assert-True (@($j1.dsh.otherField.nested).Count -eq 3) 'dsh 段的自定义数组保住'

    # --- B2. 幂等：再装一次 ---
    $r2 = & $runInstall
    Assert-True ($r2.Code -eq 0) '重复安装退出码 0' $r2.Text
    $patchAfter2 = [System.IO.File]::ReadAllText($patchPath, [System.Text.Encoding]::UTF8)
    Assert-True (([regex]::Matches($patchAfter2, [regex]::Escape('# >>> dsh-pojia managed block')).Count) -eq 1) '重复安装不叠加标记块'
    Assert-True (([regex]::Matches($patchAfter2, '(?m)^\s*- id: dsh-pojia\s*$')).Count -eq 1) '重复安装不叠加条目'
    Assert-True ($patchAfter2 -ceq $patchAfter1) '重复安装后 patch 逐字不变'
    $pkgAfter2 = [System.IO.File]::ReadAllText($pkgPath, [System.Text.Encoding]::UTF8)
    Assert-True (([regex]::Matches($pkgAfter2, '"dsh-pojia"').Count) -eq 2) '重复安装后 package.json 里仍只有两处提及'

    # --- B3. 卸载 ---
    $r3 = & $runUninstall
    Assert-True ($r3.Code -eq 0) '卸载退出码 0' $r3.Text
    $patchAfter3 = [System.IO.File]::ReadAllText($patchPath, [System.Text.Encoding]::UTF8)
    Assert-True ($patchAfter3 -ceq $patchOrig) '卸载后 patch 逐字回到原文'
    Assert-True (-not ($patchAfter3 -match 'dsh-pojia')) '卸载后 patch 里没有本插件痕迹'

    $pkgAfter3 = [System.IO.File]::ReadAllText($pkgPath, [System.Text.Encoding]::UTF8)
    $j3 = $pkgAfter3 | ConvertFrom-Json
    Assert-True (-not (@($j3.dependencies.PSObject.Properties.Name) -contains 'dsh-pojia')) '卸载后 dependencies 摘干净'
    Assert-True (-not (@($j3.dsh.profile.bundles) -contains 'dsh-pojia')) '卸载后 bundles 摘干净'
    Assert-True (@($j3.dsh.profile.bundles) -contains 'dsh-providers-hub') '卸载后其它 bundle 仍在'
    Assert-True ($j3.dsh.otherField.keep -eq $true) '卸载后 dsh 自定义字段仍在'

    # --- B4. 块外已有手写条目：不许重复追加 ---
    $manualLines = @(
        '- id: agent-default-model',
        '  config:',
        '    provider: a2a',
        '',
        '- id: dsh-pojia',
        '  name: ''dsh-pojia'''
    )
    [System.IO.File]::WriteAllText($patchPath, ($manualLines -join "`n"), (New-Object System.Text.UTF8Encoding($false)))
    Remove-Item -LiteralPath ($patchPath + '.pojia.bak') -Force -ErrorAction SilentlyContinue
    $rManual = & $runInstall
    Assert-True ($rManual.Code -eq 0) '块外已有手写条目时安装不报错' $rManual.Text
    $patchManualAfter = [System.IO.File]::ReadAllText($patchPath, [System.Text.Encoding]::UTF8)
    Assert-True (([regex]::Matches($patchManualAfter, '(?m)^- id: dsh-pojia\s*$')).Count -eq 1) '手写条目仍只有一条（没被重复追加）'
    Assert-True (-not ($patchManualAfter -match 'managed block')) '没有追加托管块'
    Assert-True ($rManual.Text -match '不重复追加') '提示里说明了不重复追加'

    # --- B5. 卸载后再装一次（备份已存在，不得因此少写东西）---
    [System.IO.File]::WriteAllText($patchPath, $patchOrig, (New-Object System.Text.UTF8Encoding($false)))
    Remove-Item -LiteralPath ($patchPath + '.pojia.bak') -Force -ErrorAction SilentlyContinue
    $r4 = & $runInstall
    Assert-True ($r4.Code -eq 0) '卸载后重装退出码 0' $r4.Text
    $patchAfter4 = [System.IO.File]::ReadAllText($patchPath, [System.Text.Encoding]::UTF8)
    Assert-True (([regex]::Matches($patchAfter4, [System.Text.RegularExpressions.Regex]::Escape('# >>> dsh-pojia managed block')).Count) -eq 1) '卸载后重装仍只有一份块'
    Assert-True ($patchAfter4 -ceq $patchAfter1) '卸载后重装结果与首次安装一致'

    # --- B5b. pnpm install 失败：撤回 profile 注册，别留下无法解析的 bundle ---
    [System.IO.File]::WriteAllText($pkgPath, $pkgOrig, (New-Object System.Text.UTF8Encoding($false)))
    [System.IO.File]::WriteAllText($patchPath, $patchOrig, (New-Object System.Text.UTF8Encoding($false)))
    Remove-Item -LiteralPath ($pkgPath + '.pojia.bak'), ($patchPath + '.pojia.bak') -Force -ErrorAction SilentlyContinue
    $stubDir = Join-Path $root 'fake-pnpm'
    New-Item -ItemType Directory -Path $stubDir -Force | Out-Null
    $pnpmStub = @'
@echo off
if "%1"=="-v" (
  echo 10.33.0
  exit /b 0
)
echo ERR_PNPM_INVALID_VERSION_UNION Invalid versions union 1>&2
exit /b 1
'@
    $pnpmStub = $pnpmStub -replace "`r?`n", "`r`n"
    [System.IO.File]::WriteAllText((Join-Path $stubDir 'pnpm.cmd'), $pnpmStub, (New-Object System.Text.UTF8Encoding($false)))
    $pathBefore = $env:PATH
    try {
        $env:PATH = "$stubDir;$pathBefore"
        $outFail = & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $srcDir 'install.ps1') `
            -DshHome $fakeDsh -NoDeps 2>&1
        $rFail = [pscustomobject]@{ Code = $LASTEXITCODE; Text = (($outFail | ForEach-Object { $_.ToString() }) -join "`n") }
    } finally {
        $env:PATH = $pathBefore
    }
    Assert-True ($rFail.Code -eq 2) 'pnpm 失败时退出码 2' $rFail.Text
    Assert-True ($rFail.Text -match '回滚 profile 注册') '提示里说明了回滚'
    $patchFail = [System.IO.File]::ReadAllText($patchPath, [System.Text.Encoding]::UTF8)
    Assert-True ($patchFail -ceq $patchOrig) 'pnpm 失败：patch 逐字回到原文'
    $pkgFailRaw = [System.IO.File]::ReadAllText($pkgPath, [System.Text.Encoding]::UTF8)
    $jFail = $pkgFailRaw | ConvertFrom-Json
    Assert-True (-not (@($jFail.dependencies.PSObject.Properties.Name) -contains 'dsh-pojia')) 'pnpm 失败：dependencies 里没有本插件'
    Assert-True (-not (@($jFail.dsh.profile.bundles) -contains 'dsh-pojia')) 'pnpm 失败：bundles 里没有本插件'
    Assert-True (@($jFail.dsh.profile.bundles) -contains 'dsh-providers-hub') 'pnpm 失败：其它 bundle 仍在'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $profileDir 'node_modules\dsh-pojia'))) 'pnpm 失败：没有留下 fallback 链接'
    Assert-True (Test-Path -LiteralPath (Join-Path $fakeDsh 'plugins\dsh-pojia\package.json')) 'pnpm 失败：插件文件保留但未启用'

    # --- B6. 跨文件回滚：patch 被别的进程独占锁住时，package.json 必须退回安装前 ---
    # 这是「两阶段」的真实价值：装到一半失败，不能留一个 bundles 里有插件、patch 里没 insert 的 profile。
    [System.IO.File]::WriteAllText($pkgPath, $pkgOrig, (New-Object System.Text.UTF8Encoding($false)))
    [System.IO.File]::WriteAllText($patchPath, $patchOrig, (New-Object System.Text.UTF8Encoding($false)))
    Remove-Item -LiteralPath ($pkgPath + '.pojia.bak'), ($patchPath + '.pojia.bak') -Force -ErrorAction SilentlyContinue
    $lock = [System.IO.File]::Open($patchPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::None)
    try {
        $rLock = & $runInstall
    } finally {
        $lock.Close()
    }
    Assert-True ($rLock.Code -ne 0) 'patch 被锁时安装失败（不静默成功）' $rLock.Text
    $pkgLocked = [System.IO.File]::ReadAllText($pkgPath, [System.Text.Encoding]::UTF8)
    Assert-True ($pkgLocked.TrimEnd() -ceq $pkgOrig.TrimEnd()) '跨文件回滚：package.json 退回安装前'
    Assert-True (-not ($pkgLocked -match 'dsh-pojia')) '跨文件回滚：没有残留插件依赖'
    Assert-True ($rLock.Text -match '回滚') '提示里说明了回滚'

    # --- B7. 并发锁：预置陈旧锁（持有者 pid 已不存在）→ 安装照常，结束后不残留 ---
    [System.IO.File]::WriteAllText($pkgPath, $pkgOrig, (New-Object System.Text.UTF8Encoding($false)))
    [System.IO.File]::WriteAllText($patchPath, $patchOrig, (New-Object System.Text.UTF8Encoding($false)))
    Remove-Item -LiteralPath ($pkgPath + '.pojia.bak'), ($patchPath + '.pojia.bak') -Force -ErrorAction SilentlyContinue
    $staleLock = Join-Path $fakeDsh '.pojia-install.lock'
    [System.IO.File]::WriteAllText($staleLock, '{"pid":2147483647,"host":"ghost"}')
    $rStale = & $runInstall
    Assert-True ($rStale.Code -eq 0) '陈旧锁不影响安装（pid 已死自动回收）' $rStale.Text
    Assert-True (-not (Test-Path -LiteralPath $staleLock)) '安装结束后锁文件不残留'

} finally {
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
}

# ---------------------------------------------------------------
# C. 真机零改动
# ---------------------------------------------------------------
Write-Host ''
Write-Host '=== C. 真机 ~/.dsh 零改动 ===' -ForegroundColor Cyan
if ($realPatch) {
    Assert-True ((Get-Sha256 $realPatch) -eq $realPatchBefore) '真机 cordis.patch.yml 未被改动' $realPatch
    Assert-True ((Get-Sha256 $realPkg) -eq $realPkgBefore) '真机 package.json 未被改动' $realPkg
} else {
    Write-Host '  [SKIP] 没有 USERPROFILE，跳过真机比对' -ForegroundColor Yellow
}

# ---------------------------------------------------------------
# 结论
# ---------------------------------------------------------------
Write-Host ''
if ($script:Failures.Count -eq 0) {
    Write-Host ('PASS: install.ps1 冒烟测试全部通过（' + $script:PassCount + ' 项）') -ForegroundColor Green
    exit 0
}
Write-Host ('FAIL: ' + $script:Failures.Count + ' 项未通过（共 ' + ($script:PassCount + $script:Failures.Count) + ' 项）') -ForegroundColor Red
foreach ($f in $script:Failures) { Write-Host ('  - ' + $f) -ForegroundColor Red }
exit 1
