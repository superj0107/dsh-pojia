#!/usr/bin/env bash
# install.sh 冒烟测试（macOS / Linux 通用，CI 里也跑这个）
#   用法：bash test/install-sh-smoke.sh
# 覆盖：全新安装 → 幂等重装 → 旧 (install.ps1) 标记迁移 → 卸载还原。
set -uo pipefail

root="$(cd "$(dirname "$0")/.." && pwd -P)"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/pojia-smoke.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT INT TERM

home="$tmp/dsh-home"
prof="$home/profiles/desktop"
mkdir -p "$prof"
pkg="$prof/package.json"
yml="$prof/cordis.patch.yml"

fails=0
check() {
  local desc="$1"
  shift
  if "$@"; then
    printf '  ok   %s\n' "$desc"
  else
    printf '  FAIL %s\n' "$desc" >&2
    fails=$((fails + 1))
  fi
}

# 断言工具：node 一行程序，只含双引号，避免 shell 嵌套引号
has_managed_block_once() {
  node -e 'const fs=require("fs");const t=fs.readFileSync(process.argv[1],"utf8");const n=t.split("managed block - do not edit inside").length-1;process.exit(n===1?0:1);' "$1"
}
has_no_managed_block() {
  node -e 'const fs=require("fs");const t=fs.readFileSync(process.argv[1],"utf8");const n=t.split("managed block").length-1;process.exit(n===0?0:1);' "$1"
}
has_no_legacy_marker() {
  node -e 'const fs=require("fs");const t=fs.readFileSync(process.argv[1],"utf8");const n=t.split("managed block (install.ps1)").length-1;process.exit(n===0?0:1);' "$1"
}
has_no_empty_root_list() {
  node -e 'const fs=require("fs");const t=fs.readFileSync(process.argv[1],"utf8");process.exit(/^\[\][ \t]*$/m.test(t)?1:0);' "$1"
}
keeps_user_content() {
  node -e 'const fs=require("fs");const t=fs.readFileSync(process.argv[1],"utf8");process.exit(t.includes("id: keep-me")?0:1);' "$1"
}
dep_is_file_ref() {
  node -e 'const j=require(process.argv[1]);process.exit(j.dependencies["dsh-pojia"]==="file:../../plugins/dsh-pojia"?0:1);' "$1"
}
dep_removed() {
  node -e 'const j=require(process.argv[1]);process.exit(j.dependencies["dsh-pojia"]===undefined?0:1);' "$1"
}
bundle_appended_once() {
  node -e 'const j=require(process.argv[1]);const b=j.dsh.profile.bundles;const n=b.filter(function(x){return x==="dsh-pojia"}).length;process.exit(n===1&&b[0]==="some-other-bundle"?0:1);' "$1"
}
bundle_removed() {
  node -e 'const j=require(process.argv[1]);const b=j.dsh.profile.bundles;process.exit(!b.includes("dsh-pojia")&&b.includes("some-other-bundle")?0:1);' "$1"
}
# 块外指纹：摘掉标记块之后剩下的文本（尾部换行不算差异）的 sha256。
# 这是「只被授权改自己那对标记之间」的可执行判据 —— 与 install.ps1 的
# Get-OutsideFingerprint 同一口径，两个平台必须给出同一个结论。
outside_hash() {
  node -e '
const fs=require("fs"),c=require("crypto");
const B="# >>> dsh-pojia managed block - do not edit inside";
const O="# >>> dsh-pojia managed block (install.ps1) - do not edit inside";
const E="# <<< dsh-pojia managed block";
let t=fs.readFileSync(process.argv[1],"utf8");
for (const m of [B,O]) {
  let i=t.indexOf(m);
  while (i>=0) {
    let j=t.indexOf(E,i);
    if (j<0) break;
    j+=E.length;
    if (t[j]==="\r") j++;
    if (t[j]==="\n") j++;
    t=t.slice(0,i)+t.slice(j);
    i=t.indexOf(m);
  }
}
t=t.replace(/[\r\n]+$/,"");
process.stdout.write(c.createHash("sha256").update(t,"utf8").digest("hex"));
' "$1"
}
keeps_dev_deps() {
  node -e 'const j=require(process.argv[1]);process.exit(j.devDependencies&&j.devDependencies.typescript==="^5.4.0"?0:1);' "$1"
}
keeps_custom_field() {
  node -e 'const j=require(process.argv[1]);process.exit(j.dsh&&j.dsh.keepMe===true?0:1);' "$1"
}
entry_count() {
  node -e 'const fs=require("fs");const t=fs.readFileSync(process.argv[1],"utf8");const n=(t.match(/^- id: dsh-pojia\s*$/gm)||[]).length;process.stdout.write(String(n));' "$1"
}

cat >"$pkg" <<'JSON'
{
  "name": "profile-desktop",
  "private": true,
  "devDependencies": {
    "typescript": "^5.4.0"
  },
  "dependencies": {
    "@deepseek-ai/dsh": "0.2.2-rc.5"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "some-other-bundle"
      ]
    },
    "keepMe": true
  }
}
JSON

cat >"$yml" <<'YML'
# user own content must survive
- insert:
    - id: keep-me
      name: 'keep-me'

# >>> dsh-pojia managed block (install.ps1) - do not edit inside
- insert:
    - id: dsh-pojia
      name: 'dsh-pojia'

# <<< dsh-pojia managed block
YML

run_install() {
  DSH_HOME="" bash "$root/install.sh" --dsh-home "$home" --skip-pnpm-install
}

hash_before="$(outside_hash "$yml")"

echo "== 1) 全新安装 =="
if ! run_install >"$tmp/install.log" 2>&1; then
  echo "install.sh 退出码非 0：" >&2
  cat "$tmp/install.log" >&2
  exit 1
fi

check "插件目录已创建" test -f "$home/plugins/dsh-pojia/package.json"
check "安装脚本没被复制进去" test ! -e "$home/plugins/dsh-pojia/install.sh"
check "install.ps1 也没被复制进去" test ! -e "$home/plugins/dsh-pojia/install.ps1"
check "lib 目录完整" test -f "$home/plugins/dsh-pojia/lib/index.js"
check "bin 可执行" test -x "$home/plugins/dsh-pojia/bin/dsh-pojia.js"
check "package.json 有 file: 依赖" dep_is_file_ref "$pkg"
check "bundle 已追加且原有 bundle 在前" bundle_appended_once "$pkg"
check "cordis.patch.yml 只有一段托管块" has_managed_block_once "$yml"
check "旧 (install.ps1) 标记已迁移" has_no_legacy_marker "$yml"
check "用户原有内容保留" keeps_user_content "$yml"
check "patch 块外内容逐字未变（sha256）" test "$(outside_hash "$yml")" = "$hash_before"
check "patch 留了 .pojia.bak 备份" test -f "$yml.pojia.bak"
check "package.json 留了 .pojia.bak 备份" test -f "$pkg.pojia.bak"
check "devDependencies 保住" keeps_dev_deps "$pkg"
check "dsh 段的自定义字段保住" keeps_custom_field "$pkg"

echo "== 2) 幂等重装 =="
if ! run_install >"$tmp/install2.log" 2>&1; then
  echo "第二次 install.sh 失败：" >&2
  cat "$tmp/install2.log" >&2
  exit 1
fi

check "托管块仍只有一段" has_managed_block_once "$yml"
check "bundle 没有重复" bundle_appended_once "$pkg"
check "重复安装后块外内容仍逐字未变" test "$(outside_hash "$yml")" = "$hash_before"

echo "== 3) 卸载（走 uninstall.sh 包装）=="
if ! bash "$root/uninstall.sh" --dsh-home "$home" >"$tmp/uninstall.log" 2>&1; then
  echo "uninstall 失败：" >&2
  cat "$tmp/uninstall.log" >&2
  exit 1
fi

check "插件目录已删除" test ! -e "$home/plugins/dsh-pojia"
check "依赖行已移除" dep_removed "$pkg"
check "bundle 已移除但保留其它 bundle" bundle_removed "$pkg"
check "托管块已清空" has_no_managed_block "$yml"
check "用户原有内容仍在" keeps_user_content "$yml"
check "卸载后块外内容仍逐字未变" test "$(outside_hash "$yml")" = "$hash_before"
check "卸载后 devDependencies 仍在" keeps_dev_deps "$pkg"
check "卸载后 dsh 自定义字段仍在" keeps_custom_field "$pkg"

echo "== 5) 块外已有手写条目时不重复追加 =="
# 用户手写过（或早期版本遗留）一条顶层 dsh-pojia 条目、没有标记块：
# 这时再追加一块就是两条同 id，谁盖谁取决于顺序 —— 必须不写。
home2="$tmp/dsh-home2"
prof2="$home2/profiles/desktop"
mkdir -p "$prof2"
cat >"$prof2/package.json" <<'JSON'
{
  "name": "profile-desktop",
  "dependencies": {},
  "dsh": { "profile": { "bundles": [] } }
}
JSON
cat >"$prof2/cordis.patch.yml" <<'YML'
- id: agent-default-model
  config:
    provider: a2a

- id: dsh-pojia
  name: 'dsh-pojia'
YML
if DSH_HOME="" bash "$root/install.sh" --dsh-home "$home2" --skip-pnpm-install >"$tmp/install5.log" 2>&1; then
  printf '  ok   %s\n' "已有手写条目时安装不报错"
else
  printf '  FAIL %s\n' "已有手写条目时安装不报错" >&2
  fails=$((fails + 1))
  cat "$tmp/install5.log" >&2
fi
check "手写条目仍只有一条" test "$(entry_count "$prof2/cordis.patch.yml")" = "1"
check "没有追加托管块" has_no_managed_block "$prof2/cordis.patch.yml"
check "提示里说明了不重复追加" grep -q "不重复追加" "$tmp/install5.log"

echo "== 6) 跨文件回滚：patch 读不了时 package.json 必须退回安装前 =="
# 把 cordis.patch.yml 换成一个同名目录，readFileSync 直接 EISDIR ——
# 这时 package.json 可能已经写过了，必须整体退回去，不留半套注册。
home3="$tmp/dsh-home3"
prof3="$home3/profiles/desktop"
mkdir -p "$prof3"
cat >"$prof3/package.json" <<'JSON'
{
  "name": "profile-desktop",
  "dependencies": {},
  "dsh": { "profile": { "bundles": [] } }
}
JSON
pkg3_before="$(cat "$prof3/package.json")"
mkdir -p "$prof3/cordis.patch.yml"
if DSH_HOME="" bash "$root/install.sh" --dsh-home "$home3" --skip-pnpm-install >"$tmp/install6.log" 2>&1; then
  printf '  FAIL %s\n' "patch 读不了时安装应当失败" >&2
  fails=$((fails + 1))
else
  printf '  ok   %s\n' "patch 读不了时安装失败（不静默成功）"
fi
pkg3_after="$(cat "$prof3/package.json")"
check "跨文件回滚：package.json 退回安装前" test "$pkg3_after" = "$pkg3_before"
check "跨文件回滚：没有残留插件依赖" bash -c "! grep -q 'dsh-pojia' '$prof3/package.json'"

echo "== 7) 并发锁：陈旧锁（pid 已死）自动回收 =="
home4="$tmp/dsh-home4"
prof4="$home4/profiles/desktop"
mkdir -p "$prof4"
cat >"$prof4/package.json" <<'JSON'
{
  "name": "profile-desktop",
  "dependencies": {},
  "dsh": { "profile": { "bundles": [] } }
}
JSON
printf '%s\n' "- id: keep" >"$prof4/cordis.patch.yml"
printf '{"pid":2147483647,"host":"ghost"}' >"$prof4/.pojia-install.lock"
if DSH_HOME="" bash "$root/install.sh" --dsh-home "$home4" --skip-pnpm-install >"$tmp/install7.log" 2>&1; then
  printf '  ok   %s\n' "陈旧锁不影响安装（pid 已死自动回收）"
else
  printf '  FAIL %s\n' "陈旧锁不影响安装（pid 已死自动回收）" >&2
  fails=$((fails + 1))
  cat "$tmp/install7.log" >&2
fi
check "安装结束后锁文件不残留" test ! -e "$prof4/.pojia-install.lock"
check "安装本身成功了（bundle 已追加）" bash -c "grep -q 'dsh-pojia' '$prof4/package.json'"

echo "== 8) 全新 profile 的空数组模板（[]）=="
# 真机崩溃：全新 profile 的 cordis.patch.yml 是注释 + `[]`。YAML 不允许在 `[]`
# 后接块序列 `- insert:`；必须先摘掉 `[]`，卸载时按备份还原回原文。
home5="$tmp/dsh-home5"
prof5="$home5/profiles/desktop"
mkdir -p "$prof5"
cat >"$prof5/package.json" <<'JSON'
{
  "name": "profile-desktop",
  "dependencies": {},
  "dsh": { "profile": { "bundles": [] } }
}
JSON
cat >"$prof5/cordis.patch.yml" <<'YML'
# overrides, disables, and insertions
[]
YML
cp "$prof5/cordis.patch.yml" "$tmp/empty-patch.orig"
if DSH_HOME="" bash "$root/install.sh" --dsh-home "$home5" --skip-pnpm-install >"$tmp/install8.log" 2>&1; then
  printf '  ok   %s\n' "空数组模板安装不报错"
else
  printf '  FAIL %s\n' "空数组模板安装不报错" >&2
  fails=$((fails + 1))
  cat "$tmp/install8.log" >&2
fi
check "安装后不再有顶层 [] 行" has_no_empty_root_list "$prof5/cordis.patch.yml"
check "安装后托管块恰好一份" has_managed_block_once "$prof5/cordis.patch.yml"
check "安装后块序列成为文档根（- insert:）" grep -q '^- insert:$' "$prof5/cordis.patch.yml"
check "安装后原有注释保留" grep -q '^# overrides, disables, and insertions$' "$prof5/cordis.patch.yml"
if DSH_HOME="" bash "$root/install.sh" --dsh-home "$home5" --skip-pnpm-install >"$tmp/install8b.log" 2>&1; then
  printf '  ok   %s\n' "空数组模板重复安装不报错（幂等）"
else
  printf '  FAIL %s\n' "空数组模板重复安装不报错（幂等）" >&2
  fails=$((fails + 1))
  cat "$tmp/install8b.log" >&2
fi
check "重复安装后托管块仍恰好一份" has_managed_block_once "$prof5/cordis.patch.yml"
if bash "$root/uninstall.sh" --dsh-home "$home5" >"$tmp/uninstall8.log" 2>&1; then
  printf '  ok   %s\n' "空数组模板卸载不报错"
else
  printf '  FAIL %s\n' "空数组模板卸载不报错" >&2
  fails=$((fails + 1))
  cat "$tmp/uninstall8.log" >&2
fi
check "卸载后逐字回到原文（含 []）" cmp -s "$tmp/empty-patch.orig" "$prof5/cordis.patch.yml"

echo "== 4) 双击脚本齐备 =="
for f in "点我一键安装-Windows.bat" "点我一键卸载-Windows.bat" "点我检查是否生效-Windows.bat" \
         "点我一键安装-macOS.command" "点我一键卸载-macOS.command" "点我检查是否生效-macOS.command" \
         uninstall.sh uninstall.ps1; do
  check "存在 $f" test -f "$root/$f"
done
check "Windows 安装脚本调用 install.ps1" grep -q "install.ps1" "$root/点我一键安装-Windows.bat"
check "Windows 卸载脚本调用 uninstall.ps1" grep -q "uninstall.ps1" "$root/点我一键卸载-Windows.bat"
check "macOS 安装脚本调用 install.sh" grep -q "install.sh" "$root/点我一键安装-macOS.command"
check "macOS 卸载脚本调用 uninstall.sh" grep -q "uninstall.sh" "$root/点我一键卸载-macOS.command"
for f in "$root"/*.command "$root/uninstall.sh"; do
  check "bash 语法 $(basename "$f")" bash -n "$f"
done

echo
if [ "$fails" -gt 0 ]; then
  echo "FAILED: $fails 项未通过" >&2
  exit 1
fi
echo "install.sh 冒烟测试全部通过"
