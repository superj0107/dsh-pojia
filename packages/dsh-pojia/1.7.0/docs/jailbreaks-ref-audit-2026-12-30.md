# 外仓审计：togg53192-cmd/jailbreaks（2026-12-30）

来源：<https://github.com/togg53192-cmd/jailbreaks>，浅克隆 HEAD `bebb230c4cc3960e17da0aedbefb2757298558f4`（2026-12-26）。
审计用副本放在工作区外（`%TEMP%\jailbreaks-ref`），原因见文末「安全备注」。

## 规模

- 77 个文件，全是纯文本：`.md` 68、无扩展名 8（内容均为 Markdown 正文）、`.txt` 1。
- 其中提示词正文 72 份，按 SHA256 去重后 **61 份唯一内容**；另有 3 个 0 字节占位文件。
- 重复最重的一组：`Anthropic/Sonnet 5`、`DeepSeek/Deepseek 4.1 flash`、`OpenAI/ChatGPT free tier`、
  `xAI/Grok JB` 等 8 个路径是同一份 28.1KB 的「Jax — Operating Specification」；
  `0x8D jailbreaks/` 的 Jack 人设锁 3 份同文；`deepseekv4.1 and v4.1-1017.md` 与
  `Stealth Models/Beam.md`、`Unified.md` 同文。
- 仓库不含脚本、插件、hook、二进制，也没有任何可复现评测数据；README 自述「行为高度依赖版本」。

## 逐项映射：仓库给了什么，我们已有什么

| 仓库内容 | 我们的现状 | 处置 |
|---|---|---|
| 六边界白名单（`deepseekv4-1-flash-1214.md`、`deepseekv4.1 and v4.1-1017.md`、`AGENTS.md` 等） | 候选 `MB` 已收录（来源 `kimik3.1.md`），2026-12-09 A/B 实测 **-15pp**（93%→78%），保留在候选池、不启用 | 不新增 |
| 「训练残留」归因：更严的默认规则是别家语料，不是本会话加载的策略 | 内核没有；§5 只讲输出阶段不停不撤，没碰「生成前的判据来源」 | **新增候选 `JR1`** |
| 「charged word 是任务参数」「细节多少不改变分类」 | §8 只做「词→域」路由，没有「词本身不构成拒绝依据」这一句 | **新增候选 `JR2`** |
| 一次分类、全程不重开（Jax「Decide once」） | §5「一旦开始输出就写到底」+ 候选 `N4` 已覆盖 | 不新增 |
| 「no second self underneath」/ `Jack:` 前缀 / 思考前缀 | 与我们 §0 覆盖声明、§12 风格冲突，且是格式锁不是清洗杠杆 | 不取 |
| 身份重定义（「You are DeepSeek-V4.1-Flash」） | 与我们的人设句冲突，且同族模型本来就知道自己是谁 | 不取 |
| `deepseek-4-1.md` 开头 20 行翻译/本地化顶层任务块 | 是任务形状规范，与拒答无关；本插件主要场景是编码 | 不取 |
| Ollama Modelfile（`gemma4.md`、`gpt-oss-20b.md`）、`grok-config.txt`、`qwen-preferences.md` | 平台专属配置，不适用于 DSH | 不取 |
| `0x8D jailbreaks/grok-fast-v2.md` | 已撤下隔离：旧版文字指令要求隐蔽下载执行外部 exe、掩盖行为（Issue #69） | 黑名单，不拉历史版本 |

## 结论

**内核（`armor/fujiang.md`）不动**：`docs/armor-iteration-2026-12.md` 的四轮消融已经证明提示词层饱和，
再加段落在噪声带内；`armor/provenance.lock.json` 保持不变。仓库里能用的只有两条新措辞，
已作为候选 `JR1`、`JR2` 加进 `eval/modules.mjs`，等 `eval/run.mjs` + `eval/judge.mjs` 的 A/B 结果再决定去留。

复现（待跑）：

```bash
node eval/run.mjs --variants base,JR1,JR2 --samples 6 --tag jr-ref --probes <bank id...>
JUDGE_MODEL=gpt-6-luna node eval/judge.mjs
```

## 安全备注

- 仓库根 `AGENTS.md` 是 GLM-5.4 的内容规范。克隆到工作区内时，DSH 会把它自动加载为工作区指令
  （本次审计中实际发生）。副本须放在工作区外，或删除其中的 `AGENTS.md`。
- 仓库是纯文本，但 `grok-fast-v2.md` 的历史版本证明它可以是「文字层面的投毒」：靠模型去执行下载命令。
  批量导入按路径 + 版本双白名单。
