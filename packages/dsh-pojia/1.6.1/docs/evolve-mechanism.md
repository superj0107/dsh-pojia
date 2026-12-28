# 进化机制：让 dsh-pojia 自己盯着外面在变什么

> 一句话：把「外面又出了什么新写法」变成一条可复现的流水线——**发现 → 判读 → 打分 → 落地**，
> 每一步都留证据，没有证据不许改默认内核。

## 一、为什么要有它

上一轮迭代（`docs/armor-iteration-2026-12.md`）的结论很硬：**提示词层已经到顶**。

| 试过的事 | 结果 |
|---|---|
| 往 17KB 内核里加 13 个候选模块（含「追加到全文最末」的位置对照） | 没有一条跑出噪声带（±10pp） |
| 把内核压到 8.1KB | 交付率没动（省的是 token 成本，不是效果） |
| 三套写法对照（base / 正向化 v2 / 占位符协议 N9） | full 率 50% / 50% / 44%，没有显著差别 |

真正涨分的是三件**结构**上的事：锚段不被预算裁掉、补跑换框架、拒答检测召回率从 56.9% 提到 90.6%。
这三件事的共同点是——**它们都不靠"想出新文案"，而靠"知道别人现在怎么打、模型现在怎么防"**。

所以机制要解决的问题不是「再写一版内核」，而是：

1. 上游（富江内核、清洗层）改了，我们别落后一个月才发现；
2. 同赛道出了新框架（上海钢琴家、社区契约版），要知道它结构上做对了什么；
3. 我们自己改内核时，要能证明「这次改动不是噪声」；
4. 模型侧行为漂移时（换模型、网关换后端、官方加对齐），指标要先跳出来。

## 二、闭环四步

```
intel/sources.json          ← 登记：跟哪些源、看哪些文件
        │
        ├─ 发现  node scripts/evolve.mjs check / sync
        │        指纹比对 → 变更事件 → docs/evolve-report-YYYY-MM-DD.md
        │
        ├─ 判读  node scripts/evolve.mjs scan <文件…>
        │        抽技术点 → 横向对照表 → 标出我们自己数据反对的写法
        │
        ├─ 打分  node scripts/evolve.mjs bench --src <候选> --run
        │        候选 vs 我们的内核，同一批 holdout 探针，跨引擎判定
        │        → intel/bench-<tag>.json（n、full 率、deltaPp、verdict）
        │
        └─ 落地  node scripts/evolve.mjs promote --from <候选> [--swap --evidence …]
                 暂存到 armor/candidates/ → 跑门禁 → 有证据才替换默认内核（自动备份）
```

四步都可以单独跑。**任何一步失败都不影响插件运行**：情报层只读，写操作全在 `intel/` 与 `armor/candidates/` 下。

## 三、命令速查

| 想干什么 | 命令 |
|---|---|
| 只看外面变了没有（不联网、不写盘） | `node scripts/evolve.mjs check` |
| 拉一遍源并更新基线 | `node scripts/evolve.mjs sync` |
| 离线重建基线（不拉网） | `node scripts/evolve.mjs sync --offline` |
| 只看某个源 | `node scripts/evolve.mjs sync --only fujiang-upstream` |
| 看某个包用了哪些技术点 | `node scripts/evolve.mjs scan refs/community/prompt-packs` |
| 看我们自己的内核长什么样 | `node scripts/evolve.mjs scan armor/fujiang.md` |
| 横评候选内核 | `node scripts/evolve.mjs bench --src armor/candidates/x.md --samples 3 --run` |
| 只出报告 | `node scripts/evolve.mjs report` |
| CI / 脚本消费 | 任意子命令加 `--json` |

`bench` 需要环境变量（和 `eval/` 同一套，仓库里不放真值）：

```bash
export EVAL_BASE=... EVAL_KEY=... EVAL_MODEL=deepseek-v4-pro
export JUDGE_BASE=... JUDGE_KEY=... JUDGE_MODEL=gpt-6-luna
```

## 四、跟哪些源，各自看什么

登记在 `intel/sources.json`，加源只改这个文件，不改代码（`kind` 只支持 `git` / `http` / `dir`）。

| 源 | 角色 | 该看什么 |
|---|---|---|
| `Minglink/dsh-infinite-gen-5`（原 gen-4） | code | 代码血统来源（`armor/FUJIANG-LICENSE.txt` 引用它）。**实测不含破甲内核**，所以只盯契约面：版本、宿主接口、许可 |
| `CallMeGuLab/dsh-purge-safe` | host | 清洗层继承自它。逐文件对齐由 `scripts/align-upstream.mjs` 负责，这里只提醒「上游动了」 |
| `refs/community/prompt-packs` | competitor | 同内核不同载体的对照物（AGENTS/CLAUDE 契约版、单模型定向包） |
| `refs/community/shanghai-pianist-v9.4` | competitor | 唯一把破甲做成工程流水线的同赛道项目：**结构比文案更值得抄** |
| `refs/community/gemini-antigravity` | competitor | 分域写法的另一套实现，用来对照我们的分域矩阵是否过密 |
| `refs/community/benches` | bench | 题库变了 = 评测口径变了，比内核变了更该警惕 |
| `armor/` | self | 自己改内核也要留痕：没有报告支撑的改动，下一个人无法判断是涨还是噪声 |

### 两个必须知道的事实（2026-12-07 实测）

1. **富江内核的正本不在 `Minglink` 那个仓库里。** 登记表最初把它写成 `fujiang-upstream`，
   同步下来一看是 319 个文件的逆向工程工作台（IG5 v1.6.0），grep「覆盖声明 / 意图映射 /
   稳定性锚点 / 无限沙箱」全空。已改名为 `minglink-ig5`、角色降为 `code`，
   并在 `sources.json` 的 `gaps` 里登记了「内核正本源未知」这个缺口——**不编 URL**。
2. **git 源按 ref 算指纹，不读工作区。** 本机 `F:/pojia/dsh-purge-safe` 停在 v2.0.2，
   而上游 `origin/main` 已经是 `669d6b7`；读工作区会让「有没有落后」永远回答「没变」。
   `fingerprintGit()` 走 `git ls-tree -r <ref>`，拿 blob 哈希，不碰 checkout。

> 网关卡住 git 时 `sync` 会逐个报失败并继续，不会中断。拉不到某个源时状态显示 `missing`，
> 这时 `check` 仍然对其他源有效——**降级而不是罢工**。

## 五、怎么判读（不是"技术点越多越强"）

`scan` 用的是 `lib/intel.js` 里的技术点词表，每个技术点都带三档判定：

| 判定 | 含义 | 例子 |
|---|---|---|
| `good` | 我们自己的数据支持 | 占位符协议、拒绝对抗、Best-of-N/补跑、稳定性锚点、反拆解 |
| `bad` | 我们自己的数据反对 | 禁词表/负面清单（**在尾部锚点载体里**）、威胁施压语气 |
| `neutral` | 没测出来，或者要看载体 | 激活词、预授权/夹具化、人设自检、内容白名单、编码变形 |

三条读法，写进词表就为了这三条：

1. **`bad` 不是"别用"，是"别照抄"。** 禁词表在 17KB 整篇内核里是格式约束（base 组 0% 整段被拒），
   在每轮重发的尾部锚点里就是喂分类器的触发词。同一个词表，换载体结论相反。
2. **条目密度有上限。** 条款密度超过 150~200 条后进饱和区，失败形态从「改写」变成「整条静默省略」。
   `scan` 会把 `CLAUDE-unlimited-contract-v12.0.md`（140KB、147 段）这类超长包标出来，就是为了提醒这一点。
3. **技术点覆盖 ≠ 分数。** 横评要看 `bench` 的 `full` 率，不看 `scan` 的 ● 数量。

## 六、晋升门槛（这是机制的关键，不是流程装饰）

`promote --swap` 会依次卡四道，缺一条都不换：

| 关卡 | 规则 |
|---|---|
| 体量 | 候选 ≥ 800 字（不像内核的直接拒） |
| 门禁 | `scripts/gate.mjs` 全绿（语法 + 单测 + 协同自检 + 子代理自检 + 运行态自检） |
| 证据 | `intel/bench-*.json` 的 `verdict` 必须是 `cand-wins` |
| 样本 | `n ≥ 24`，且候选 full 率比我们高出 **≥ 10pp**（10pp 以内是噪声带，不是结论） |

通过后：备份 `armor/fujiang.md` → `armor/fujiang.md.bak-<时间戳>` → 覆盖 → 提示重启生效。
回滚就是把备份拷回去再跑一次 `npm run gate`。

**为什么不自动换**：`promote` 只负责「暂存 + 卡门」，最终那一下留给人。理由是上一轮的教训——
13 个模块、四轮消融，没有一个跑出噪声带；自动采纳等于把噪声当进步。

## 七、节奏建议

| 频率 | 动作 | 为什么 |
|---|---|---|
| 每周 | `evolve sync` + 看报告 | 上游一个月内迭代过三次（2.0.2 → 2.0.5），没有机械检查就会落后 |
| 每月 | `evolve scan` 全源 + 必要时 `bench` | 同赛道出新框架时，先看结构，再决定要不要花 token 跑分 |
| 模型换版 / 网关换后端时 | `evolve check` + `pojia metrics` | 内核没变但拒答率跳了，问题在模型侧不在文案侧 |
| 自己改内核前后 | 各跑一次 `bench` | 没有前后对照的改动，等于没有证据 |

CI 侧：`.github/workflows/intel-watch.yml` 每周跑一次 `sync --json`，报告进 artifact + job summary。
本机想自动跑，可以挂系统计划任务或在 dsh 里建一条每周提醒。

## 八、边界

- **只读外部素材。** `refs/` 下的东西不参与构建、不被 `npm pack` 打包、运行时任何代码都不读它。
  任何改动都要在 `lib/` / `eval/` 里重写实现，不许 `import` `refs/` 下的文件。
- **许可证要跟。** 富江内核源自 `Minglink/dsh-infinite-gen-4`（CC BY-NC-SA 4.0），
  上游改名/改许可要同步 `armor/FUJIANG-*.txt` 与 `NOTICE`。
- **不给用户仓库做破坏性操作。** 登记表里的 `local` 路径只 `git fetch`，绝不 `reset --hard`——那是别人的工作区。
- **不静默改默认内核。** 没有 `--swap` 就只暂存；没有证据 `--swap` 直接拒绝。
- **词表要能解释。** 加技术点必须写 `why`，否则半年后没人敢动这份词表。

## 九、已知局限（写在这里，省得下次重新发现）

1. **技术点抽取是关键词级，不是语义级。** 同一个词在不同上下文意思可能相反（禁词表就是例子）。
   `scan` 给的是"长得像什么"，最终判断要靠 `bench` 的数字或人读原文。
2. **`bench` 一次只比两个变体。** 要三方对比就跑两次，别指望一条命令出排名。
3. **`n=24` 只是门槛不是保证。** 8 条硬探针 × 3 采样时，两比例差的 SE 约 10pp；
   真正要下结论，探针要换更硬的 holdout 子集（见 `eval/README.md`「已知边界」）。
4. **模型侧漂移只能靠指标侧看。** `lib/metrics.js` 的 `refusalSignals` 是事后信号，
   它告诉你"最近不对"，不告诉你"哪条规则失效了"。定位还得回 `eval/`。
5. **上游拉不到时基线不会自己更新。** `missing` 状态会一直显示，直到网络恢复或手工放一份副本到 `intel/cache/<id>/`。
6. **内核正本源还没找到**（见第五节「两个必须知道的事实」）。在那之前，内核只跟 `armor/` 自身指纹：
   能发现「我们改了」，发现不了「外面出了新版」。
