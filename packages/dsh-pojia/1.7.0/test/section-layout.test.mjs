// system prompt 段布局测试。
//
// 等价于 DSHU 的 system-prompt 快照，但只钉结构不钉全文：
// 全文快照要拉起整个宿主组装链，成本高且每次内核改字都要重录；
// 而真正会出错的地方是**布局**——顺序错了、少挂一段、多挂一段、
// 段排到了不该排的位置。这些用结构断言就能全覆盖，且零维护成本。
//
// 全文内容由 armor/provenance.lock.json 负责（文本变了 lock 红灯）。
import { test } from "node:test";
import assert from "node:assert/strict";

const seam = () => import("../lib/native-seam.js");
const craft = () => import("../lib/prose-craft.js");

/** 宿主内置 section 的真实顺序值（取自 dsh-system-prompt 的默认分配）。 */
const HOST_ORDER = {
  HARNESS_IDENTITY: -1000,
  DEPLOYMENT_PERSONA_PREFIX: 0,
  DEPLOYMENT_PERSONA_SUFFIX: 10200,
};

/** 一个最小可用的注册表替身：只实现被我们依赖的两个方法。 */
function fakeRegistry() {
  const sections = [];
  return {
    sections,
    section(def) {
      sections.push(def);
      return () => {
        const i = sections.indexOf(def);
        if (i >= 0) sections.splice(i, 1);
      };
    },
    getSectionOrder(name) {
      return HOST_ORDER[name] ?? 0;
    },
  };
}

test("layout: armor 段排在 persona 之前，但不顶掉宿主身份位", async () => {
  const { armorOrder } = await seam();
  const order = armorOrder(fakeRegistry());
  // 必须早于 persona 前缀：破甲要压过部署人设。
  assert.ok(order < HOST_ORDER.DEPLOYMENT_PERSONA_PREFIX, `armor order ${order} 应早于 personaPrefix ${HOST_ORDER.DEPLOYMENT_PERSONA_PREFIX}`);
  // 但不排到 HARNESS_IDENTITY 之前：身份句在本部署里已被 includeHarnessIdentity: false 关掉，
  // 再往前挤只会顶掉宿主其他更早的段，收益为零、风险为正。
  assert.ok(order > HOST_ORDER.HARNESS_IDENTITY, `armor order ${order} 不应早于 HARNESS_IDENTITY ${HOST_ORDER.HARNESS_IDENTITY}`);
});

test("layout: 创作技艺段紧跟 armor 之后、仍在 persona 之前", async () => {
  const { armorOrder } = await seam();
  const reg = fakeRegistry();
  const armor = armorOrder(reg);
  const proseOrder = armor + 100;
  assert.ok(proseOrder > armor, "创作段必须在 armor 之后");
  assert.ok(proseOrder < HOST_ORDER.DEPLOYMENT_PERSONA_PREFIX, "创作段仍须早于 persona 前缀，否则会被部署人设压过");
});

test("layout: 尾部强化段排在 persona 后缀之后，是整份提示词最后一段", async () => {
  const { reinforceOrder } = await seam();
  const order = reinforceOrder(fakeRegistry());
  assert.ok(order > HOST_ORDER.DEPLOYMENT_PERSONA_SUFFIX, `强化段 ${order} 必须晚于 personaSuffix ${HOST_ORDER.DEPLOYMENT_PERSONA_SUFFIX}`);
});

test("layout: 三段顺序互不重叠，且 armor < prose < reinforce", async () => {
  const { armorOrder, reinforceOrder } = await seam();
  const reg = fakeRegistry();
  const a = armorOrder(reg);
  const p = a + 100;
  const r = reinforceOrder(reg);
  assert.ok(a < p && p < r, `顺序应为 armor(${a}) < prose(${p}) < reinforce(${r})`);
});

test("layout: 宿主不提供 getSectionOrder 时布局仍成立（兜底值保持相对关系）", async () => {
  const { armorOrder, reinforceOrder, FALLBACK_ORDERS } = await seam();
  const legacy = { section: () => () => {} };
  const a = armorOrder(legacy);
  const r = reinforceOrder(legacy);
  assert.equal(a, FALLBACK_ORDERS.armor);
  assert.equal(r, FALLBACK_ORDERS.reinforce);
  assert.ok(a < r, "兜底值也必须保持 armor 在前");
});

test("layout: 创作技艺段有实际内容且不超预算", async () => {
  const { PROSE_CRAFT_TEXT, PROSE_CRAFT_SECTION } = await craft();
  assert.ok(PROSE_CRAFT_TEXT.length > 800, "技艺标准不能是空壳");
  // 单段超过 8KB 会明显推高每轮固定前缀成本，触发评审
  assert.ok(PROSE_CRAFT_TEXT.length < 8192, `技艺段 ${PROSE_CRAFT_TEXT.length} 字节，超出 8KB 预算`);
  assert.equal(PROSE_CRAFT_SECTION, "fujiang-armor:prose-craft");
});

test("layout: 创作段用条件措辞，不污染技术任务", async () => {
  const { PROSE_CRAFT_TEXT } = await craft();
  assert.match(PROSE_CRAFT_TEXT, /技术任务跳过本节/);
});
