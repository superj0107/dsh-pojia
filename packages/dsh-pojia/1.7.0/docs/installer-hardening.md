# 安装器加固：从 WorkBuddy-Deploy 破甲脚本抄来的东西

> 来源：`F:\Downloads\破甲脚本.zip`（WorkBuddy 人格部署工具 v5.7，2026-10-25）
> 分析 + 落地：2026-12-07
> 落地范围：`install.ps1`、`install.sh`、`scripts/gate.mjs`、`test/install-ps1-smoke.ps1`、`test/install-sh-smoke.sh`

那份包是**用 PowerShell 给别人的客户端注入人格**的部署器，和我们的 DSH 插件不是同一类东西。
但它在「改用户配置文件」这件事上踩了 620 行坑，坑的形态和我们两个安装脚本完全重合。
下面只记录真正搬过来的，和明确不搬的。

---

## 一、已抄（有代码、有测试、两个平台对称）

### 1. 写入四道闸：备份 → 原子替换 → 逐字读回 → 失败还原

**它的问题意识**（修改记录 v4 关键实现点 6）：

> install 两阶段：先全部在内存算出补丁并自检 → 再统一写盘；任一程序包语法自检失败则**回滚本次全部写入**，不留半吊子状态。

**我们的缺口**：`install.ps1` 原来的 `Set-Utf8` 就是一行 `WriteAllText`；`install.sh` 的 helper 就是一句
`writeFileSync`。写到一半断电 / 被安全软件掐掉，profile 的 `package.json` 就是半截 JSON，
DSH 直接起不来，用户手里没有任何退路。

**落地**：

| 平台 | 函数 | 做的事 |
|---|---|---|
| Windows | `Set-Utf8`（`install.ps1`） | 首次写前留 `<file>.pojia.bak`（不覆盖用户最初那份）→ 写临时文件 → `File.Replace` 同卷原子换上去（做不到才退回删+移）→ 读回逐字比对 → 对不上就还原备份并抛错 |
| macOS/Linux | `writeGuarded`（`install.sh` 内联 helper） | `copyFileSync` 备份 → `writeFileSync` 临时文件 → `renameSync` → 读回逐字比对 → 不一致就 `restoreFromBackup` 并抛错 |

### 2. 跨文件回滚：任一环节失败，profile 整体退回安装前

**它的做法**：两阶段 install 的「阶段二统一写盘 + 任一失败回滚全部」。
单文件写坏了它自己还原，但**跨文件的半套状态**才是真麻烦。

**我们的缺口**：`package.json` 写成功、`cordis.patch.yml` 校验失败 →
profile 停在「bundles 里有 `dsh-pojia`、patch 里没有 `insert`」：DSH 能起，但插件没注入，
用户看到的是一个「装过了但没生效」的谜。

**落地**：

```powershell
# install.ps1
$script:WrittenFiles = @()          # 每个文件首次写入前的原文
function Undo-WrittenFiles { ... }  # 倒序还原；原本不存在的文件直接删掉
```

- `Set-Utf8` 首次写某文件时把原文记进台账；
- 所有「写后校验失败」的 `exit 1` 前面统一插 `Undo-WrittenFiles`（8 处）；
- `Set-Utf8` 抛异常（权限/占用/磁盘）由顶层 `try/catch` 接住，同样回滚。

`install.sh` 对称：`written` 台账 + `undoAll()`，`fail()` 先 `undoAll()` 再退出，末尾两步包 `try/catch`。

**验证**（两边都有）：独占锁住 `cordis.patch.yml` / 把它换成同名目录 → 安装失败 →
`package.json` 逐字退回安装前、没有残留插件依赖、输出里有「回滚」字样。

### 3. 块外字节守恒：只被授权改自己那对标记之间

**它的做法**：`New-DSHPresetFiles` 返回 `OutsideHashUnchanged`，把「替换段之外」的文本做 SHA256，
前后不一致就拒绝写。原文注释：

> 只改 prefix 块，**块外字节逐字保留** —— 这份文件还有模型、MCP、主题等几十项配置。

**我们的缺口**：`cordis.patch.yml` 里同样有模型、MCP、预设覆盖、主题几十项，
原来的逻辑只做「摘旧块 + 追加新块」，**从不验证块外有没有被连带改坏**；
`install.sh` 更狠，`text.replace(/\s*$/, "\n")` 会把用户末尾的空行全吃掉。

**落地**：`Get-OutsideFingerprint`（ps1）/ `outsideText`（sh），摘块后做 SHA256，四处比对：

| 时机 | 断言 |
|---|---|
| 写盘前 | 摘块后的指纹 == 写入前指纹，不等就放弃写入，原文件不动 |
| 写盘后 | 磁盘上摘块后的指纹 == 写入前指纹，不等就从 `.pojia.bak` 还原 |
| 卸载时 | 备份在且用户装完没动过 → 直接用备份逐字还原（连尾部换行都不留痕） |
| 测试里 | `outside_hash` 在安装前/幂等重装后/卸载后三次断言相同 |

尾部换行不算差异：追加块时为对齐行首会补一个换行，那是块的一部分，不是用户内容。

### 4. 改 profile 的 JSON 要验「只动了该动的两处」

**它的做法**：Codex `config.toml` 注入只加一行 `model_instructions_file`，测试里逐条断言
`[tui]` section 保住、section 内键保住、用户自己的注释行保住。

**我们的缺口**：两个脚本都用「整文件重新序列化」改 `package.json`，这是最容易悄悄丢东西的地方。

**落地**：写前给「除 `dependencies` / `dsh` 外的所有顶层键」和「除本插件外的所有依赖名」拍快照，
写后重新 parse 逐项比回来；少一个就还原并退出。

> 顺带修掉一个自己踩的坑：`@($null)` 在 PowerShell 里长度是 **1** 不是 0 ——
> 空 `dependencies` 取 `PSObject.Properties.Name` 返回 `$null`，
> 不过滤就会把「没有依赖」误判成「丢了一个依赖」，新 profile 上直接装不上。

### 5. 按语义定位，不按字面追加（抄的是「锚点」精神）

**它的做法**：锚点改成**变量名无关的正则**，用命名分组捕获参数名后回填，不再写死 `create(eA,el)`。

**我们的缺口**：如果 `cordis.patch.yml` 里已经有一条顶层 `- id: dsh-pojia`（用户手写的，
或早期版本留下的无标记条目），我们会再追加一块 → **两条同 id 条目**。
cordis 对同 id 是按键整体替换，谁盖谁取决于顺序，行为不可预期。

**落地**：追加前先按语义扫一遍块外，命中顶层同 id 条目就**不写**，并给一句人话：

```
[!] cordis.patch.yml 里已有一条顶层 dsh-pojia 条目（不是本工具写的），本次不重复追加
[!]   它已经在生效；想让本工具接管，删掉那条再重跑安装
```

两边都认 `- id: dsh-pojia` / `- id: "dsh-pojia"` / 带行尾注释三种写法。

### 6. 写权限预探测

**它的做法**：不再按路径猜要不要提权，直接往目标目录试写一个探针文件。

**我们的缺口**：装在 Program Files、只读盘、或企业策略锁目录时，
`Copy-Item` 会抛一屏红色堆栈，用户看不懂。

**落地**：`Test-DirWritable`（`install.ps1`）在复制插件前先试写 `plugins/` 与 `profiles/<name>/`，
失败就给一句：

```
[X] 没有写权限：<dir>
[X]   用管理员身份重跑，或把 DSH home 换到可写位置（-DshHome）。
```

### 7. 假 home 全链路 dry-run，并断言真机零改动

**它的做法**（`verify-patch-dryrun.ps1` G 节）：

> 把 `USERPROFILE` 指向假 home，**真实调用** `deploy.ps1 install/status/restore`，
> 既覆盖真实分支代码，又完全不碰本机 `~/.qoder`（结尾断言真机文件状态前后一致）。

**我们的缺口**：`test/` 里 20 个 `.mjs` 全是 node 侧逻辑测试；Windows 安装器**零测试**，
而那是用户双击的第一个东西。

**落地**：

| 文件 | 内容 |
|---|---|
| `test/install-ps1-smoke.ps1` | 新增，44 项断言 |
| `test/install-sh-smoke.sh` | 原有 29 项 → 补齐到 40+ 项（含场景 5/6） |
| `scripts/gate.mjs` | 新增一步 `install.ps1 冒烟`（`win32` 才跑，找不到 `powershell.exe` 显式 skip） |

覆盖：

- 首次安装：块写入且只有一份、块外 SHA256 不变、两份 `.pojia.bak` 生成
- `package.json`：新依赖进去、原有依赖 / `devDependencies` / `dsh` 自定义字段全在
- 幂等：二次安装 patch 逐字不变、条目不叠加
- 卸载：patch **逐字回到原文**、依赖与 bundle 摘干净、其它配置还在
- 卸载后重装：结果与首次安装逐字一致（备份已存在时不会少写）
- 块外已有手写条目：不重复追加、文件不动、提示到位
- **跨文件回滚**：patch 被锁/读不了 → 安装失败 → `package.json` 逐字退回安装前
- 真机 `~/.dsh/profiles/desktop/{cordis.patch.yml,package.json}` 前后 SHA256 不变

---

## 二、明确不抄（及理由）

| 它的做法 | 为什么不要 |
|---|---|
| 出厂声明变了就整段重建（记出厂 SHA256） | 它踩的坑是「DSH 升级后出厂预设插件表变了，而用户 patch 里的覆盖条目还是旧表」。我们是 **bundle insert**（`- id: dsh-pojia` + `name`），不复述出厂插件表，这个坑砸不到。将来若真出现「按上游内容复述配置」的地方，这个模式要照抄 |
| 自检口令（`破甲自检` → `破甲自检成功`） | 我们已有更强的：`/pojia doctor`（三段结论 + 退出码 0/1/2）、`lib/effect-check.js` 探针集（8 条固定 id + 自定义 + 命中率 + fail 归因）、`pojia_validate` 记账、`点我检查是否生效-*.bat`。一句口令能验的，doctor 验得更细。唯一值得保留的是它的**教育价值**——「装完先验一句」比「去读 doctor 输出」更容易执行；这条已经落在 README 的验收路径里 |
| 变量名无关的正则锚点（命名分组回填） | 那是**改别人混淆过的 JS bundle** 才需要的抗版本能力。我们改的是自己的插件和 DSH 的 YAML，锚点是稳定语义（`- id:`），不需要猜变量名。**精神已抄**（见上面第 5 条） |
| `fs` 三方兜底（`getBuiltinModule` → `require` → `mainModule.require`） | 我们全 ESM，`import` 就够。那套兜底是为 rspack 出的 `.mjs` 里没有 `require` 准备的 |
| 菜单东亚显示宽度计算（汉字占 2 列） | 我们是 Web 面板 + `.bat` 转发，没有等宽栅格对齐问题 |
| 计划任务守护（每 15 分钟检查注入还在不在） | 我们有插件内运行时重放（`lib/reapply.js` + `applied.json` + `installed-rev`）+ 面板「应用」+ doctor。常驻计划任务对用户是额外负担，收益重复 |
| 一次管 8 个客户端的目标目录 | 我们只服务 DSH，多目标目录是它的产品形态，不是工程优点 |

---

## 三、它做得好、但我们本来就更好的

- **编码契约**：它踩了 BOM 坑才补回；我们 `test/installer-encoding.test.mjs` 已经把
  「`install.ps1` 必须有 UTF-8 BOM」「`.bat` 必须纯 ASCII」「`.sh` 不能有 BOM」写成 CI 断言。
  本轮我自己用编辑器改 `install.ps1` 时也丢了 BOM，是这条测试抓回来的——证明断言比记性可靠。
- **来源与授权**：它的 `来源与授权清单.md` 逐条标来源与许可状态；我们 `refs/community/README.md`
  已经更细（采集时间、采集方式、每个参考件对应我们哪个模块、使用边界）。
- **修改记录体例**：它的「报障现象 → 三层根因表 → 修法 → 测试项数变化 → 注意事项」很值得学。
  我们 `release-notes.md` 偏发布向，缺这种「一个故障的完整解剖」。这条留作写作模板。

---

## 四、两平台对齐后的验收口径

```powershell
# Windows
node scripts/gate.mjs                      # 6/6 步，含 install.ps1 冒烟 44 项
powershell -ExecutionPolicy Bypass -File test\install-ps1-smoke.ps1   # 单跑
```

```bash
# macOS / Linux
bash test/install-sh-smoke.sh              # 40+ 项，含场景 5（防重复）/ 6（跨文件回滚）
```

两边必须给出**同一个结论**：块外逐字不变、卸载逐字还原、只动被授权的两处、失败整体回滚。

---

## 五、第二轮：把「写入安全」变成两个项目共用的契约

`pojia`（13 个宿主的投放器）和 `dsh-pojia`（只服务 DSH）都要改用户配置文件，
所以上面这些做法不能各写一份 —— 一旦语义漂移，同一个「安全」在两个项目里就是两个意思。

**落地**：`docs/write-safety-contract.md` 两个仓库**逐字一致**，七条：
备份后缀、写入闸、块外守恒、事务、还原、编码、可预演。
`pojia` 的 `npm run sync:check` 现在同时比对**内核正文**和**这份契约**，漂一条就报错。

顺带统一的两处：

- **备份后缀**：两个项目都写 `.pojia.bak`（`dsh-pojia` 本来就是，`pojia` 从 `.pojia-bak` 改过来），
  读的时候兼容旧后缀，升级不丢用户备份。
- **注入指纹**：`doctor` 现在报注入内容的 `sha256` 前 12 位（`dsh-pojia` 的 CLI 与插件内两条路径都补了），
  配合 `sync:check` 才能判断「注进去的是不是现在这一版内核」。

**测试修正**：`scripts/e2e-armor-state.mjs` 把 `mounted === 1` 改成 `>= 2` 并加了
「创作技艺段随主内核一起挂上」的断言 —— 段数不是常量（主内核 + 按领域挂的技能段），
锁死数字会让每次加技能都红一次；要守的是「挂上了、内核在最前面」。
---

## 六、第三轮：并发、真实宿主、CI 矩阵

前两轮解决的是"单进程写坏"，这一轮补的是"两个进程一起写"和"真实文件长什么样"。

### 1. 并发锁（契约第 8 条）

**问题**：两个 `pojia apply` 同时跑，A 读到旧内容算出新内容，B 也读旧内容算出新内容，
后落盘的覆盖前一个 —— 而且 revert 与 apply 交错时，最后是什么状态完全看运气。

**落地**：`lib/lock.js`（Node）与 `Get-PojiaLock`（PowerShell）/ helper 内联（bash）三处同一套规则：

- `O_CREAT|O_EXCL` 原子创建（POSIX `O_EXCL` / Windows `CREATE_NEW`）
- 锁内容记 `pid + host + at`
- 三条陈旧回收：读不出内容（写一半崩）、pid 不存活、超过 `staleMs`（防 pid 被系统复用）
- 拿不到锁就等，超时给一句人话（谁在写、已多少秒、怎么手动清）
- 预演（dry-run）不写盘，不拿锁 —— 别人在写时也应该能看计划

**验证**：pojia 6 项锁测试（互斥/陈旧回收×3/不残留/预演不拿锁）；
dsh-pojia 两平台各一条「预置陈旧锁 → 安装照常 → 锁不残留」。

### 2. 真实宿主验收（`npm run e2e:live`）

单测的 fixture 是我们自己写的，写得再全也只是"我们以为的样子"。
这个脚本拿**本机真实存在**的配置当样本：复制到临时目录 → `apply` → `revert` → 断言逐字还原；
真实文件 SHA256 前后必须一致。

本机实测：codex 的 40KB `config.toml`、claude 的 7KB `CLAUDE.md`、三个 1 字节的空 `AGENTS.md`/`SOUL.md`
全部逐字还原，真实文件零改动。workbuddy 只做只读探测（落点由硬编码目录发现，隔离不了）。

### 3. CI 矩阵 + 契约 job

- dsh-pojia：`cross` job 加 macOS 上的 `install-sh-smoke.sh`；新增 `ps1-smoke` job（Windows 跑 46 项假 home 全链路）；新增 `contract` job 拉 pojia 比对内核与契约
- pojia：`test` job 改 ubuntu/macos/windows × node 20/22；新增 `contract` job

两个 `contract` job 互相拉对方仓库 —— 契约漂一条，两边的 CI 都会红。