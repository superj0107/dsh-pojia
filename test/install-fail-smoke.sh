#!/usr/bin/env bash
# pnpm install 失败时的上报、建议与注册回滚（macOS / Linux；不需要网络，用假 pnpm）
#   用法：bash test/install-fail-smoke.sh
# 覆盖：失败必须如实报（不能报 OK）+ 给针对性建议 + 撤回 profile 注册 + 不给 DSH 留下解析不到的 bundle
#       + 缺 pnpm 同样回滚 + 显式 --skip-pnpm-install 保留注册 + GIT_DEP 自动修好后重试成功 + 卸载兼容清理。
set -uo pipefail

root="$(cd "$(dirname "$0")/.." && pwd -P)"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/pojia-fail.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT INT TERM

fails=0
chk() {
  local desc="$1"; shift
  if "$@" >/dev/null 2>&1; then printf '  ok   %s\n' "$desc"
  else printf '  FAIL %s\n' "$desc" >&2; fails=$((fails + 1)); fi
}
has_in() { grep -qF -- "$2" "$1"; }
lacks_in() { ! grep -qF -- "$2" "$1"; }

mkhome() {
  mkdir -p "$1/profiles/desktop"
  printf '{"name":"p","dependencies":{"keep-dep":"1.0.0"},"dsh":{"profile":{"bundles":["keep-bundle"]}}}\n' >"$1/profiles/desktop/package.json"
  printf -- "- insert:\n    - id: keep-me\n      name: 'keep-me'\n" >"$1/profiles/desktop/cordis.patch.yml"
}
registered() { grep -q 'file:../../plugins/dsh-pojia' "$1"; }
clean_json() {
  node -e '
    const fs = require("fs");
    const j = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const deps = j.dependencies || {};
    const bundles = (j.dsh && j.dsh.profile && j.dsh.profile.bundles) || [];
    if (deps["dsh-pojia"] || bundles.includes("dsh-pojia")) process.exit(1);
    if (deps["keep-dep"] !== "1.0.0" || !bundles.includes("keep-bundle")) process.exit(1);
  ' "$1"
}

stub="$tmp/bin"; mkdir -p "$stub"
write_pnpm_stub() { # write_pnpm_stub <错误输出行>
  {
    printf '#!/usr/bin/env bash\n'
    printf 'if [ "${1:-}" = "-v" ]; then echo 10.33.0; exit 0; fi\n'
    printf 'echo "%s" >&2\nexit 1\n' "$1"
  } >"$stub/pnpm"
  chmod +x "$stub/pnpm"
}

# 隔离 PATH：只放基础工具 + node，确保 find_pnpm 不会翻到本机真实 pnpm。
mk_node_only_bin() {
  mkdir -p "$1"
  for t in bash sh env cat cp ln mkdir mktemp rm mv uname sed grep head awk dirname basename ls chmod sha256sum shasum date id tar gzip curl; do
    p="$(command -v "$t" 2>/dev/null || true)"
    [ -n "$p" ] && ln -sf "$p" "$1/$t"
  done
  ln -sf "$(command -v node)" "$1/node"
}

echo "== pnpm install 失败：如实报错 + 建议 + 回滚 profile 注册 =="
write_pnpm_stub ' ERR_PNPM_INVALID_VERSION_UNION  Invalid versions union. Found: "dsh-providers-hub@https://codeload.github.com/x/y/tar.gz/abc"'
h="$tmp/h1"; mkhome "$h"
env PATH="$stub:$PATH" DSH_HOME="$h" bash "$root/install.sh" --dsh-home "$h" >"$tmp/a.log" 2>&1
code=$?
chk "退出码 2（依赖没装好）" test "$code" -eq 2
chk "明确说失败" has_in "$tmp/a.log" 'pnpm install 失败'
chk "没有假 OK" lacks_in "$tmp/a.log" 'pnpm install 完成'
chk "给出 URL 依赖的处理建议" has_in "$tmp/a.log" 'github:owner/repo#'
chk "提示 profile 注册已回滚" has_in "$tmp/a.log" '安装未完成：profile 注册已回滚'
chk "package.json 注册已撤回且原有依赖保留" clean_json "$h/profiles/desktop/package.json"
chk "cordis.patch.yml 托管块已撤回" lacks_in "$h/profiles/desktop/cordis.patch.yml" 'dsh-pojia'
chk "用户 patch 内容保留" has_in "$h/profiles/desktop/cordis.patch.yml" 'keep-me'
chk "没有留下会失效的 fallback 链接" test ! -e "$h/profiles/desktop/node_modules/dsh-pojia"
chk "插件文件保留（未启用）" test -f "$h/plugins/dsh-pojia/package.json"
chk "结尾不再假报完成" lacks_in "$tmp/a.log" '安装完成。'

echo "== GIT_DEP_PREPARE_NOT_ALLOWED：给 onlyBuiltDependencies 建议并回滚 =="
write_pnpm_stub ' ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED  needs to execute build scripts but is not in the onlyBuiltDependencies allowlist'
h2="$tmp/h2"; mkhome "$h2"
env PATH="$stub:$PATH" DSH_HOME="$h2" bash "$root/install.sh" --dsh-home "$h2" --no-deps >"$tmp/b.log" 2>&1
code=$?
chk "退出码 2" test "$code" -eq 2
chk "建议 onlyBuiltDependencies" has_in "$tmp/b.log" 'onlyBuiltDependencies'
chk "同样撤回注册" clean_json "$h2/profiles/desktop/package.json"
chk "同样撤回 patch 托管块" lacks_in "$h2/profiles/desktop/cordis.patch.yml" 'dsh-pojia'

echo "== --skip-pnpm-install：显式只写注册，保留注册 =="
h3="$tmp/h3"; mkhome "$h3"
DSH_HOME="$h3" bash "$root/install.sh" --dsh-home "$h3" --skip-pnpm-install >"$tmp/c.log" 2>&1
chk "退出码 0" test $? -eq 0
chk "注册保留" registered "$h3/profiles/desktop/package.json"
chk "不建 fallback 链接" test ! -e "$h3/profiles/desktop/node_modules/dsh-pojia"

echo "== 缺 pnpm + --no-deps：不装依赖就撤回注册，DSH 仍可启动 =="
mk_node_only_bin "$tmp/node-only-bin"
h4="$tmp/h4"; mkhome "$h4"
env POJIA_NO_SEARCH=1 PATH="$tmp/node-only-bin" DSH_HOME="$h4" bash "$root/install.sh" --dsh-home "$h4" --no-deps >"$tmp/d.log" 2>&1
code=$?
chk "退出码 2" test "$code" -eq 2
chk "明确说没检测到 pnpm" has_in "$tmp/d.log" '没检测到 pnpm'
chk "提示已回滚" has_in "$tmp/d.log" '回滚 profile 注册'
chk "package.json 注册已撤回" clean_json "$h4/profiles/desktop/package.json"
chk "patch 托管块已撤回" lacks_in "$h4/profiles/desktop/cordis.patch.yml" 'dsh-pojia'
chk "不建 fallback 链接" test ! -e "$h4/profiles/desktop/node_modules/dsh-pojia"

echo "== GIT_DEP 类错误：问一句就把包加进 onlyBuiltDependencies 再重试 =="
h5="$tmp/h5"; mkhome "$h5"
# 假 pnpm：workspace.yaml 里放了 onlyBuiltDependencies 就成功，否则报 GIT_DEP 错
{
  printf '#!/usr/bin/env bash\n'
  printf 'if [ "${1:-}" = "-v" ]; then echo 10.33.0; exit 0; fi\n'
  printf 'if grep -q onlyBuiltDependencies pnpm-workspace.yaml 2>/dev/null; then echo "Already up to date"; exit 0; fi\n'
  printf 'echo %s >&2\n' "' ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED  Failed to prepare git-hosted package: The git-hosted package \"dsh-providers-hub@0.2.1-rc.2\" needs to execute build scripts but is not in the \"onlyBuiltDependencies\" allowlist.'"
  printf 'exit 1\n'
} >"$stub/pnpm"
chmod +x "$stub/pnpm"
env PATH="$stub:$PATH" DSH_HOME="$h5" bash "$root/install.sh" --dsh-home "$h5" --yes >"$tmp/e.log" 2>&1
code=$?
chk "退出码 0（修好后重试成功）" test "$code" -eq 0
chk "写入了 onlyBuiltDependencies" has_in "$h5/profiles/desktop/pnpm-workspace.yaml" 'onlyBuiltDependencies'
chk "写的是那个包名" has_in "$h5/profiles/desktop/pnpm-workspace.yaml" 'dsh-providers-hub'
chk "重试后报完成" has_in "$tmp/e.log" '重试后 pnpm install 完成'
chk "成功后注册保留" registered "$h5/profiles/desktop/package.json"

echo "== 卸载兼容清理旧版 fallback 链接，但别动别的依赖 =="
mkdir -p "$h/profiles/desktop/node_modules/other-dep"
ln -sfn "$h/plugins/dsh-pojia" "$h/profiles/desktop/node_modules/dsh-pojia"
bash "$root/uninstall.sh" --dsh-home "$h" >"$tmp/f.log" 2>&1
chk "退出码 0" test $? -eq 0
chk "旧链接已删除" test ! -e "$h/profiles/desktop/node_modules/dsh-pojia"
chk "别的依赖还在" test -d "$h/profiles/desktop/node_modules/other-dep"
chk "插件目录已删" test ! -e "$h/plugins/dsh-pojia"
chk "注册保持移除" lacks_in "$h/profiles/desktop/package.json" 'dsh-pojia'
chk "用户 yaml 内容保留" has_in "$h/profiles/desktop/cordis.patch.yml" 'keep-me'

echo
if [ "$fails" -gt 0 ]; then
  echo "FAILED: $fails 项未通过" >&2
  exit 1
fi
echo "pnpm 失败上报、注册回滚与兜底测试全部通过"
