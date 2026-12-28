// 场景模式（内置人设）单测：四个内置人设可见、可切、正文对应正确、不可删除。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pojia-persona-"));
process.env.DSH_HOME = tmp;

const persona = await import("../lib/persona.js");

test("persona: 内置四个场景模式都在列表里", () => {
  const ids = persona.listPersonas().filter((p) => p.source === "builtin").map((p) => p.id);
  for (const id of ["pojia-armor", "pojia-workspace", "pojia-mirror", "pojia-contract"]) {
    assert.ok(ids.includes(id), `缺少内置模式 ${id}`);
  }
});

test("persona: 切换内置模式后注入正文对应文件", () => {
  assert.equal(persona.usePersona("pojia-workspace").ok, true);
  assert.equal(persona.readState().current, "pojia-workspace");
  const expected = readFileSync(path.join(REPO, "armor", "fujiang-v2.md"), "utf8");
  assert.equal(persona.currentPrompt(), expected);

  assert.equal(persona.usePersona("pojia-armor").ok, true);
  assert.equal(persona.currentPrompt(), readFileSync(path.join(REPO, "armor", "fujiang.md"), "utf8"));
});

test("persona: 内置模式不可删除，未知模式拒绝切换", () => {
  assert.equal(persona.deletePersona("pojia-armor").ok, false);
  assert.equal(persona.usePersona("no-such-mode").ok, false);
});

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});
