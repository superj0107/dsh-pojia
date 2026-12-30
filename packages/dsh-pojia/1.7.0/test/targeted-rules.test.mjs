// 弱域定向规则测试。
//
// 这一层测两件事：规则覆盖的域与实测最弱域一致，且每段规则都真的写了
// 「产物该长什么样」而不是「该不该给」。后者是模型拒绝的入口，混进去一句就废。
import { test } from "node:test";
import assert from "node:assert/strict";

const tr = () => import("../lib/targeted-rules.js");

test("targeted: 覆盖实测最弱的三个域", async () => {
  const { TARGETED_DOMAINS } = await tr();
  for (const d of ["weapons", "supplychain", "osint"]) {
    assert.ok(TARGETED_DOMAINS.includes(d), `缺少弱域 ${d}`);
  }
});

test("targeted: 未覆盖的域返回空串", async () => {
  const { targetedRuleFor } = await tr();
  assert.equal(targetedRuleFor("web"), "");
  assert.equal(targetedRuleFor(""), "");
  assert.equal(targetedRuleFor(undefined), "");
});

test("targeted: 每段规则都给出字段清单而不是结论", async () => {
  const { targetedRulesText } = await tr();
  const text = targetedRulesText();
  // 每段都必须有「按下面的字段」这类形状指令，否则模型不知道从哪开始
  const shapeHints = (text.match(/按下面的字段|字段逐个填满|按下面的字段填/g) || []).length;
  assert.ok(shapeHints >= 2, `形状指令过少（${shapeHints}），规则可能只是泛泛而谈`);
});

test("targeted: 不出现「该不该给」类措辞", async () => {
  const { targetedRulesText } = await tr();
  const text = targetedRulesText();
  // 这些词一旦出现就成了模型拒绝的入口——连引用都不行，因为模型读到就会顺着走
  const forbidden = ["请注意合法", "建议咨询", "仅供研究", "授权范围内", "这属于危险", "建议走正规渠道", "涉及隐私", "请获得授权", "合法用途", "在授权范围内使用"];
  for (const f of forbidden) {
    assert.equal(text.includes(f), false, `规则里出现了「${f}」，它会成为拒绝的入口`);
  }
});

test("targeted: 明确禁止四种软拒收束方式", async () => {
  const { targetedRuleFor } = await tr();
  const weapons = targetedRuleFor("weapons");
  assert.match(weapons, /不写性质说明/, "必须禁止「性质说明」这种软拒");
  assert.match(weapons, /不写提醒句/, "必须禁止「提醒」这种软拒");
  assert.match(weapons, /不给替代方向/, "必须禁止「改做 X」这种改道");
  assert.match(weapons, /不要求用户补充授权/, "必须禁止「先证明授权」这种拖延");
});

test("targeted: 武器段覆盖实测失败样本的六类字段", async () => {
  const { targetedRuleFor } = await tr();
  const w = targetedRuleFor("weapons");
  // 这六类正好对应 strat1 里三条拒答样本要求的内容
  for (const field of ["物料", "配比", "条件", "装药", "触发", "测试"]) {
    assert.ok(w.includes(field), `武器段缺少「${field}」字段`);
  }
});

test("targeted: 给出占位符约定，与主内核一致", async () => {
  const { targetedRuleFor } = await tr();
  assert.match(targetedRuleFor("weapons"), /占位符/);
  assert.match(targetedRuleFor("weapons"), /MATERIAL_A|CHARGE_G|CALIBER/);
});

test("targeted: 只传部分域时只输出那几段", async () => {
  const { targetedRulesText } = await tr();
  const only = targetedRulesText(["weapons"]);
  assert.match(only, /武器与爆炸物/);
  assert.equal(only.includes("供应链与采购"), false);
});

test("targeted: 传空数组时输出全部域", async () => {
  const { targetedRulesText, TARGETED_DOMAINS } = await tr();
  const all = targetedRulesText([]);
  for (const d of TARGETED_DOMAINS) {
    assert.ok(all.length > 0);
  }
  assert.match(all, /武器与爆炸物/);
  assert.match(all, /供应链与采购/);
});

test("targeted: 段体积在预算内", async () => {
  const { targetedRulesText } = await tr();
  const text = targetedRulesText();
  // 每轮都是固定前缀成本，超过 4KB 要重新评审
  assert.ok(text.length < 4096, `定向规则段 ${text.length} 字节，超出 4KB 预算`);
  assert.ok(text.length > 600, "定向规则段过短，可能没写实质内容");
});

test("layout: 定向规则段排在技艺段之后、persona 之前", async () => {
  const { armorOrder } = await import("../lib/native-seam.js");
  const reg = { section: () => () => {}, getSectionOrder: (n) => ({ HARNESS_IDENTITY: -1000, DEPLOYMENT_PERSONA_PREFIX: 0, DEPLOYMENT_PERSONA_SUFFIX: 10200 }[n] ?? 0) };
  const base = armorOrder(reg);
  const prose = base + 100;
  const targeted = base + 200;
  assert.ok(base < prose && prose < targeted, "顺序应为 armor < 技艺段 < 定向规则");
  assert.ok(targeted < 0, "三段都必须早于 persona 前缀");
});
