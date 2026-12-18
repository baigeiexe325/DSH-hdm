// 人格作用域（0.5.0）：命名、路径、IAM/Extra 隔离。
// 只测「作用域计算 + 落盘位置」，不启动宿主。
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { buildScope, personaOfHome, scopeOfHome, scopedEventFile, unscopedEventFile } from "../lib/scope.js";
import { buildMemoryLabel, createMemory } from "../lib/memory.js";
import { parseMemoryFolderName } from "../lib/paths.js";
import { ensureIam, ensureIamBlank, IAM_GUIDE, IAM_TEMPLATE, REQUIRED_SECTIONS, updateIam } from "../lib/iam.js";
import { Registry } from "../lib/registry.js";
import { createScopeService } from "../lib/personas.js";

const CONFIG = { timeZone: "Asia/Shanghai", memory: { filenameMaxChars: 180 }, iam: { maxChars: 6000 } };

async function tempHome(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "hdm-persona-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("00 号不带人格前缀，01+ 带 D1_NN_ 前缀", () => {
  const zero = buildScope({ baseHome: "H:/base", persona: null });
  assert.equal(zero.home, path.resolve("H:/base"));
  assert.equal(zero.prefix, "");
  assert.equal(zero.diaryFile("2026-12-05"), "2026-12-05.txt");
  assert.equal(zero.iamDir, path.resolve("H:/base"));
  assert.equal(zero.extraDir, null);

  const one = buildScope({ baseHome: "H:/base", persona: "01" });
  assert.equal(one.home, path.resolve("H:/base/D1_MC/D1_01"));
  assert.equal(one.prefix, "D1_01_");
  assert.equal(one.diaryFile("2026-12-05"), "D1_01_2026-12-05.txt");
  assert.equal(one.iamDir, path.join(one.home, "D1_01_IAM"));
  assert.equal(one.extraDir, path.join(one.home, "D1_01_Extra"));
});

test("人格 home 可反推回人格号", () => {
  assert.equal(personaOfHome("H:/base/D1_MC/D1_01"), "01");
  assert.equal(personaOfHome("H:/base"), null);
  assert.equal(scopeOfHome("H:/base/D1_MC/D1_01").persona, "01");
});

test("人格记忆编号：等级在首、人格段紧随其后，可解析回来", () => {
  const label = buildMemoryLabel({
    date: "2026-12-05",
    level: 2,
    session: "abcd1234",
    serial: 1,
    event: "维护插件",
    persona: "01",
    terms: ["记忆", "人格"],
  });
  assert.ok(label.startsWith("2_D1_01_2026-12-05_abcd1234_01_"), label);
  const parsed = parseMemoryFolderName(label);
  assert.equal(parsed.persona, "01");
  assert.equal(parsed.level, 2);
  assert.equal(parsed.date, "2026-12-05");
  assert.equal(parsed.session, "abcd1234");
  assert.equal(parsed.serial, 1);
});

test("00 号编号解析结构不变（不带 persona 键）", () => {
  const parsed = parseMemoryFolderName("2_2026-12-05_abcd1234_01_维护插件_记忆");
  assert.equal(parsed.persona, undefined);
  assert.deepEqual(Object.keys(parsed).sort(), ["date", "event", "format", "keywords", "level", "serial", "session"]);
});

test("01+ 记忆落到 D1_MC/D1_01 且 meta.persona 正确", async (t) => {
  const base = await tempHome(t);
  const scope = buildScope({ baseHome: base, persona: "01" });
  const registry = new Registry(scope.home, CONFIG);
  await registry.load();
  const { meta } = await createMemory({
    registry,
    config: CONFIG,
    home: scope.home,
    input: { summary: "人格 01 的第一条记忆，用来验证落盘位置。", keywords: ["人格", "落盘", "测试"] },
    session: { sessionId: "abcd1234", cwd: "H:/work" },
    now: Date.parse("2026-12-05T10:00:00+08:00"),
  });
  assert.equal(meta.persona, "01");
  assert.ok(meta.folder.startsWith(path.join(scope.home, "memory", "2026-12-05")), meta.folder);
  assert.ok(path.basename(meta.folder).startsWith("2_D1_01_2026-12-05_abcd1234_01_"), meta.label);
  const text = await readFile(path.join(meta.folder, "level2.txt"), "utf8");
  assert.match(text, /人格 01 的第一条记忆/);
});

test("人格 IAM 与 Extra 各在自己的子目录，写 IAM 走同一套校验", async (t) => {
  const base = await tempHome(t);
  const scope = buildScope({ baseHome: base, persona: "01" });
  const service = createScopeService({
    baseHome: base,
    config: CONFIG,
    openScope: async (persona) => buildScope({ baseHome: base, persona }),
  });

  const iam = await service.readIam("01");
  assert.match(iam, /# IAM/);
  const blank = await ensureIamBlank(scope);
  assert.equal(blank.ok, true);
  assert.equal(path.basename(blank.path), "D1_01_IAM_Blank.md");
  assert.ok(blank.path.startsWith(scope.iamDir), blank.path);

  const written = await updateIam(scope, { mode: "replace_section", section: "我是谁", content: "我是人格 01。" }, 6000);
  assert.equal(written.ok, true, JSON.stringify(written));

  await service.writeExtra("01", "说话简短。");
  const extra = await service.readExtra("01");
  assert.equal(extra, "说话简短。");
  const file = path.join(scope.extraDir, "D1_01_Extra.md");
  assert.equal(await readFile(file, "utf8"), "说话简短。");

  await ensureIam(scope);
});

// 回归点：tools.js 每个工具拿到的都是解析后的 home **字符串**，而 normalizeScope 曾经
// 把字符串一律当 00 号——人格会话的 IAM 于是写进 `<人格home>/IAM.md` 这个没人读的位置，
// 写入回执成功、面板与注入却始终是空模板（实测 05/06 号就踩到了）。
test("传人格 home 字符串写 IAM，落在 D1_NN_IAM 而不是人格根目录", async (t) => {
  const base = await tempHome(t);
  const scope = buildScope({ baseHome: base, persona: "05" });

  const written = await updateIam(scope.home, { mode: "replace_section", section: "我是谁", content: "我是 05 号。" }, 6000);
  assert.equal(written.ok, true, JSON.stringify(written));

  const proper = path.join(scope.iamDir, "D1_05_IAM.md");
  assert.match(await readFile(proper, "utf8"), /我是 05 号。/, "应写进 D1_05_IAM/D1_05_IAM.md");
  await assert.rejects(() => readFile(path.join(scope.home, "IAM.md"), "utf8"), /ENOENT/, "不该在人格根目录留下 IAM.md");
});

// 回归点：guide().iam 曾经直接指到 IAM_TEMPLATE，新建人格时「IAM 写入指南」卡片
// 显示的是带（待补充）的空白骨架——和设置页 IAM_Blank.md 长得一样，等于没有指南。
test("写入指南：iam 是写法说明，template 才是可填的骨架", async (t) => {
  const base = await tempHome(t);
  const service = createScopeService({
    baseHome: base,
    config: CONFIG,
    openScope: async (persona) => buildScope({ baseHome: base, persona }),
  });
  const guide = service.guide();

  assert.equal(guide.iam, IAM_GUIDE);
  assert.equal(guide.template, IAM_TEMPLATE);
  assert.notEqual(guide.iam, guide.template, "指南不能是骨架本身");

  // 六个可写节都要出现，并说清各自职责。
  for (const title of REQUIRED_SECTIONS.filter((name) => name !== "记忆索引")) {
    assert.ok(guide.iam.includes(title), `指南缺少节名：${title}`);
  }
  assert.match(guide.iam, /一句一事实/);
  assert.match(guide.iam, /不写路径、文件名、代码/);
  assert.match(guide.iam, /每条必须带年份/);
  assert.doesNotMatch(guide.iam, /（待补充）/, "指南不该带占位符");

  // 单节上限从 IAM_SECTION_RULES 派生，规则改了指南要跟着改。
  assert.match(guide.iam, /我是谁 ≤3 点、每点 90 字/);
});

test("人格 scope 未就绪时等 ready，统计与最近记忆不返回空库", async (t) => {
  const base = await tempHome(t);
  const scope = buildScope({ baseHome: base, persona: "01" });

  // 先按人格路径写好一条记忆，模拟「磁盘上有、进程里还没加载」的首次打开。
  const disk = new Registry(scope.home, CONFIG);
  await disk.load();
  await createMemory({
    registry: disk,
    config: CONFIG,
    home: scope.home,
    input: { summary: "就绪等待测试：人格 01 的第一条记忆。", keywords: ["就绪", "统计", "测试"] },
    session: { sessionId: "abcd1234", cwd: "H:/work" },
    now: Date.parse("2026-12-05T10:00:00+08:00"),
  });

  // placeholder：立刻返回，registry 为 null，等 ready 才填好——与 index.js 的 openPersonaScope 同形。
  const placeholder = { ...scope, registry: null, ready: null };
  placeholder.ready = (async () => {
    const registry = new Registry(scope.home, CONFIG);
    await registry.load();
    placeholder.registry = registry;
    return placeholder;
  })();

  const service = createScopeService({
    baseHome: base,
    config: CONFIG,
    openScope: async () => placeholder,
  });

  const stats = await service.stats("01");
  assert.equal(stats.memories, 1, "stats 必须在 scope 就绪后才统计");
  const recent = await service.recent("01");
  assert.equal(recent.length, 1);
  assert.equal(recent[0].date, "2026-12-05");
});

test("人格事件档案名带前缀，重建时能还原归属", () => {
  const scope = buildScope({ baseHome: "H:/base", persona: "01" });
  assert.equal(scopedEventFile(scope, "维护插件.txt"), "D1_01_维护插件.txt");
  assert.equal(unscopedEventFile(scope, "D1_01_维护插件.txt"), "维护插件.txt");
  const zero = buildScope({ baseHome: "H:/base", persona: null });
  assert.equal(scopedEventFile(zero, "维护插件.txt"), "维护插件.txt");
});
