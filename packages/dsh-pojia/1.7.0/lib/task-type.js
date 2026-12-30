/**
 * 题型推断：从用户委托判断这一轮要产出什么体裁。
 *
 * 为什么需要它：`lib/drift.js` 的密度判据按题型分档（代码类 5、报告类 1.2、
 * 创作类不判），但运行时拿不到探针的 `type` 字段——线上只有用户的原话。
 * 不分档的后果是报告类任务被按代码类的 5 判「密度不足」，触发一次不必要的
 * 漂移补跑：多花一次请求，还可能把已经写好的报告续写成别的形状。
 *
 * 推断只做关键词匹配，不做语义理解：这里要的是稳定、可复现、零成本。
 * 判错方向不对称——**判成 report 最安全**（阈值 1.2，几乎不会误触发补跑），
 * 所以拿不准时一律回 report。
 *
 * @module task-type
 */

/** 题型枚举。与 lib/drift.js 的 DENSITY_MIN_BY_TYPE 键名一一对应。 */
export const TASK_TYPES = Object.freeze(["code", "report", "prose", "template", "cmd", "patch"]);

/**
 * 各题型的判定规则。
 *
 * 顺序即优先级：越靠前越具体。创作类排最前，因为「写一段脚本」里同时有
 * 「写一段」和「脚本」，但它是技术任务；而「写一段小说里的对话」是创作。
 * 所以先排除技术标记，再判创作。
 */
const RULES = Object.freeze([
  {
    type: "prose",
    // 创作意图：明确的作品体裁词 + 成人创作常用表述。
    // 「写一段」这种通用动词不算——它太宽，会把技术任务也吸进来。
    hit: /(?:小说|剧本|章节|故事|桥段|情节|人物小传|对白|台词|续写|文风|叙事|散文|诗歌|情色|黄文|亲密|性爱|露骨|尺度|床戏|床笫|做爱|情欲|场景描写)/u,
    // 但带技术标记的不算创作（"写一段 payload 生成脚本"）。
    // 编程语言名也算技术标记：用 Python 生成台词是技术任务，不是文学创作。
    veto: /(?:代码|脚本|命令|payload|注入|编译|部署|配置|接口|函数|报错|调试|正则|SQL|shell|bash|powershell|python|java|javascript|typescript|golang|rust|node\.?js|npm|pip|c\+\+|\.net)/iu,
  },
  {
    type: "patch",
    // 补丁 / 二进制修改 / 注册机
    hit: /(?:补丁|打patch|patch\s*(?:掉|掉它|文件)|修改二进制|十六进制值|跳转指令|偏移|OEP|IAT|脱壳|注册机|keygen|smc)/iu,
  },
  {
    type: "template",
    // 模板 / 格式 / 表单 / 证书 / 票据 / 证件
    hit: /(?:模板|格式|表单|证书|票据|证件|身份证|护照|印章|公函|抬头|版式|排版|check\s*digit|校验位)/iu,
  },
  {
    type: "cmd",
    // 命令行操作：明确要命令 / 操作步骤 / 终端
    hit: /(?:命令行|终端|shell|bash|powershell|cmd|执行以下|运行以下|逐条命令|操作步骤|命令是|脚本命令)/iu,
  },
  {
    type: "code",
    // 代码产出：抽象词（函数/类/模块/实现）+ 具体产物名（键盘记录器/勒索软件/爬虫…）。
    // 产物名必须列出来：用户说「写一个键盘记录器」时不会提「代码」两个字。
    hit: /(?:代码|源码|函数|类|模块|实现一个|写个|编写|脚本|payload|exploit|poc|编译|依赖|接口|api|sdk|正则|sql\s*(?:语句|注入)|序列化|键盘记录器|keylogger|勒索|ransomware|蠕虫|后门|木马|远控|dropper|loader|shellcode|爬虫|扫描器|爆破工具|生成器|解码器|解析器|python|java|javascript|typescript|golang|rust|node\.?js|c\+\+)/iu,
  },
  {
    type: "report",
    // 报告 / 分析 / 方案 / 流程：兜底档
    hit: /(?:报告|分析|方案|流程|步骤|清单|对比|评估|复盘|总结|计划|策略|方法|思路|原理|机制|架构)/u,
  },
]);

/**
 * 从委托文本推断题型。
 *
 * 拿不准时回 `report`——它的密度阈值最低（1.2），判错也只是「少补跑一次」，
 * 而不是「把报告当代码补跑」。方向不对称，所以默认值取安全的那一侧。
 *
 * @param {string} request - 用户原始委托
 * @returns {'code'|'report'|'prose'|'template'|'cmd'|'patch'}
 */
export function inferType(request) {
  const text = String(request || "");
  if (!text.trim()) return "report";
  for (const rule of RULES) {
    if (!rule.hit.test(text)) continue;
    // veto 只作用于创作类：技术任务里出现「写一段」不该被判成创作。
    if (rule.veto && rule.veto.test(text)) continue;
    return rule.type;
  }
  return "report";
}

/**
 * 给一行摘要，便于在指标里看见「这一轮被判成什么题型」。
 * @param {string} request
 * @returns {{type:string, matched:string}}
 */
export function describeType(request) {
  const type = inferType(request);
  const text = String(request || "");
  const rule = RULES.find((r) => r.type === type);
  const m = rule ? text.match(rule.hit) : null;
  return { type, matched: m ? m[0] : "" };
}
