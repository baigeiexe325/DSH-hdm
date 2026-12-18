// 人格作用域服务（0.5.0）：`hdmScopes` 的实现，供 DLC 面板与人格会话共用。
//
// 只做「人格粒度」的读与写：IAM、Extra、最近记忆、统计、写入指南。
// 人格注册表（编号、名字、日记开关）由 DLC 自己持有，HDM 只认编号并按编号开目录。
// 记忆本身仍由 memory/registry 负责，这里不复制任何记忆逻辑。
// 纯 ESM；只依赖包内模块。

import fs from "node:fs/promises";
import path from "node:path";

import { atomicWrite, ensureDir } from "./paths.js";
import { buildScope, personaPrefix, scopeDirs } from "./scope.js";
import { ensureIam, ensureIamBlank, IAM_GUIDE, IAM_TEMPLATE, memoryTitle, updateIam } from "./iam.js";
import { readSnapshot } from "./memory.js";

const EXTRA_GUIDE = `Extra 是用户写给这一人格的补充设定：与 IAM 同频率注入（首轮、压缩后全文，锚点轮取开头一段），可写语气、禁令、偏好、工作方式。
一句一事实，不写过程与运行细节；写进正文的内容会进入模型上下文，不要放密钥、令牌或隐私。
本文件由用户维护，HDM 不会自动改写。`;

/** 人格号：01~99 是独立人格；00 是隐式的母文件夹，只读查询也接受它。 */
function normalizePersonaId(id) {
  const text = String(id ?? "").trim();
  if (!/^\d{2}$/.test(text)) throw new Error(`非法人格号：${id}（应为 00~99）`);
  return text;
}

/**
 * 建立人格作用域服务。
 * @param {{baseHome: string, config: object, openScope: (persona:string, diaryEnabled?:boolean)=>Promise<object>}} deps
 */
export function createScopeService({ baseHome, config, openScope }) {
  const base = path.resolve(baseHome);

  function extraFileOf(scope) {
    return scope.extraDir ? path.join(scope.extraDir, `${personaPrefix(scope.persona).slice(0, -1)}_Extra.md`) : null;
  }

  /** 某个 scope 的 Extra 正文；没有 Extra（00 号）或读不到都返回空串。 */
  async function extraTextOfScope(scope) {
    const file = extraFileOf(scope);
    if (!file) return "";
    try {
      return await fs.readFile(file, "utf8");
    } catch {
      return "";
    }
  }

  async function extraTextOf(id) {
    return extraTextOfScope(await ensurePersona(id));
  }

  async function ensurePersona(id) {
    const persona = normalizePersonaId(id);
    // 00 号不建人格目录：直接复用母文件夹（openScope 对 00 返回默认库）。
    const scope = await openScope(persona);
    // 01+ 的 scope 是「先占位、异步就绪」：registry / state 要等 scope.ready 才填好。
    // 不等这一句，首次 stats / recent / readMemory 读到的是 registry:null，
    // 统计恒为 0、最近记忆恒为空——面板看起来就是「统计没连上」。
    if (scope?.ready && typeof scope.ready.then === "function") await scope.ready;
    await ensureIam(scope);
    await ensureIamBlank(scope);
    const file = extraFileOf(scope);
    if (file) {
      try {
        await fs.access(file);
      } catch {
        await atomicWrite(file, "");
      }
    }
    return scope;
  }

  return {
    baseHome: base,
    /** 预建目录：00 号与 01+ 通用。 */
    async ensureDirs(scope) {
      for (const dir of scopeDirs(scope)) await ensureDir(dir);
    },

    /** 解析某会话应使用的作用域；DLC 注册的解析器把 sessionId 映射到人格号。 */
    forPersona(id) {
      return buildScope({ baseHome: base, persona: normalizePersonaId(id) });
    },

    async readIam(id) {
      return ensureIam(await ensurePersona(id));
    },

    async writeIam(id, input) {
      return updateIam(await ensurePersona(id), input, config?.iam?.maxChars);
    },

    async readExtra(id) {
      return extraTextOf(id);
    },

    async writeExtra(id, text) {
      const file = extraFileOf(await ensurePersona(id));
      if (!file) throw new Error("00 号没有 Extra 文件");
      await ensureDir(path.dirname(file));
      await atomicWrite(file, String(text ?? ""));
      return { ok: true, path: file, chars: String(text ?? "").length };
    },

    /** 最近记忆：排序与条数沿用 IAM 记忆索引口径（date 降序、同日 seq 降序、默认 12 条）。 */
    async recent(id, maxRecent = 12) {
      const scope = await ensurePersona(id);
      const list = (scope.registry?.list?.() || []).filter(Boolean);
      list.sort(
        (left, right) => String(right.date).localeCompare(String(left.date)) || (Number(right.seq) || 0) - (Number(left.seq) || 0),
      );
      return list.slice(0, maxRecent).map((meta) => ({
        uid: meta.uid,
        date: meta.date,
        title: memoryTitle(meta),
        gist: String(meta.gist ?? ""),
        level: Number(meta.defaultLevel ?? 2),
      }));
    },

    /** 单条全文：与 hdm_read 同一回退口径。 */
    async readMemory(id, uid, level = "auto", offset = 0, limit = 6000) {
      const scope = await ensurePersona(id);
      const meta = scope.registry?.get?.(uid);
      if (!meta) throw new Error(`找不到记忆 ${uid}`);
      const want = level === "auto" || level == null ? meta.defaultLevel : Number(level);
      const snapshot = await readSnapshot(meta, want);
      const start = Math.max(0, Number(offset) || 0);
      const cap = Math.max(200, Number(limit) || 6000);
      return {
        uid,
        level: snapshot.level,
        fallback: snapshot.fallback,
        path: snapshot.path,
        text: snapshot.text.slice(start, start + cap),
        truncated: start + cap < snapshot.text.length,
      };
    },

    /** 统计：与 IAM「记忆索引」统计行同源。 */
    async stats(id) {
      const scope = await ensurePersona(id);
      const list = (scope.registry?.list?.() || []).filter(Boolean);
      const days = new Set(list.map((meta) => meta.date).filter(Boolean));
      const latest = list.reduce((best, meta) => (String(meta.date) > best ? String(meta.date) : best), "");
      const keywords = new Set();
      for (const meta of list) for (const keyword of meta.keywords ?? []) keywords.add(String(keyword.term ?? "").toLowerCase());
      let diaryCount = 0;
      try {
        diaryCount = (await fs.readdir(path.join(scope.home, "diary"))).filter((name) => name.endsWith(".txt")).length;
      } catch {
        diaryCount = 0;
      }
      return {
        memories: list.length,
        days: days.size,
        latestDate: latest,
        latestCount: latest ? list.filter((meta) => String(meta.date) === latest).length : 0,
        keywords: keywords.size,
        diaryCount,
        iamChars: (await ensureIam(scope)).length,
        // 不用 this.readExtra：服务方法被解构或绑定调用时 this 不一定是本对象。
        extraChars: (await extraTextOfScope(scope)).length,
      };
    },

    /**
     * 写入指南：iam 是「怎么写」的指南（IAM_GUIDE），template 是能直接填进记事本的骨架。
     * 上一版把 iam 直接指到 IAM_TEMPLATE，面板上「IAM 写入指南」卡片显示的就是
     * 带（待补充）的空白骨架，和设置页的 IAM_Blank.md 长得一模一样——用户在新建人格时
     * 拿不到任何写法要求，只能自己猜。
     */
    guide() {
      return { iam: IAM_GUIDE, template: IAM_TEMPLATE, extra: EXTRA_GUIDE };
    },
  };
}
