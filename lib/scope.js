// 人格作用域（0.5.0 DLC 扩展点）。
//
// 一个 scope 描述「某个会话写到哪」：默认 00 号就是母文件夹本身，行为与 0.4.x 逐字节一致；
// 01+ 人格住在 <母文件夹>/D1_MC/D1_<NN>，IAM / Extra 各开一个子文件夹，日记与事件档案加 D1_<NN>_ 前缀。
//
// 本模块只做「纯计算」：不建目录、不读文件。建目录由 index.js 的 ensureScopeDirs 负责。
// 纯 ESM；只依赖 paths.js。

import path from "node:path";

/** DLC1 的目录名与人格根目录名。 */
export const DLC1_DIR = "D1_MC";
/** 人格号：两位十进制，00 表示「无前缀、母文件夹」。 */
export const PERSONA_ID_RE = /^\d{2}$/;

function safeId(value) {
  const text = String(value ?? "").trim();
  return PERSONA_ID_RE.test(text) ? text : "";
}

/** 人格前缀：`01` → `D1_01_`；00/空 → 空串（母文件夹不加前缀）。 */
export function personaPrefix(personaId) {
  const id = safeId(personaId);
  if (!id || id === "00") return "";
  return `D1_${id}_`;
}

/**
 * 人格根目录：`<baseHome>/D1_MC/D1_01`。
 * persona 为 00/空时返回 baseHome 本身（母文件夹）。
 */
export function personaHome(baseHome, personaId) {
  const base = path.resolve(String(baseHome ?? ""));
  const id = safeId(personaId);
  if (!id || id === "00") return base;
  return path.join(base, DLC1_DIR, `D1_${id}`);
}

/** 建档号：<level>_D1_01_<date>_... 的 persona 段；00 返回 null。 */
export function labelPersona(personaId) {
  const id = safeId(personaId);
  if (!id || id === "00") return null;
  return id;
}

/**
 * 把「字符串 home 或 scope 对象」归一成完整 scope。
 * 已经是 scope 的原样返回（避免每层重复展开）；字符串先按路径反推人格号。
 *
 * 这里必须走 scopeOfHome 而不能直接按 00 号建：tools.js 每个工具拿到的都是
 * 解析后的 home 字符串，按 00 号算会让人格会话的 IAM 写到 `<人格home>/IAM.md`
 * 这个没人读的位置——写入报成功、面板与注入却一直是空模板（实测 05/06 号就是）。
 */
export function normalizeScope(input) {
  if (input && typeof input === "object" && typeof input.home === "string") return input;
  return scopeOfHome(input);
}

/**
 * 构造 scope。
 * @param {{baseHome: string, persona?: string|null, name?: string|null, diaryEnabled?: boolean}} spec
 */
export function buildScope({ baseHome, persona = null, name = null, diaryEnabled = true }) {
  const id = safeId(persona);
  const personaLimited = id && id !== "00" ? id : null;
  const home = personaHome(baseHome, personaLimited);
  const prefix = personaPrefix(personaLimited);
  return {
    baseHome: path.resolve(String(baseHome ?? "")),
    home,
    persona: personaLimited,
    prefix,
    name: name ? String(name) : null,
    diaryEnabled: diaryEnabled !== false,
    iamDir: personaLimited ? path.join(home, `${prefix.slice(0, -1)}_IAM`) : home,
    extraDir: personaLimited ? path.join(home, `${prefix.slice(0, -1)}_Extra`) : null,
    // 日记文件名：00 号 `<date>.txt`，01+ `<D1_01_>date.txt`。
    diaryFile: (date) => `${prefix}${String(date)}.txt`,
  };
}

/** IAM 文件路径：00 号 <home>/IAM.md；01+ <home>/D1_01_IAM/D1_01_IAM.md。 */
export function iamFileOf(scope) {
  const s = normalizeScope(scope);
  return s.persona ? path.join(s.iamDir, `${s.prefix.slice(0, -1)}_IAM.md`) : path.join(s.home, "IAM.md");
}

/** IAM_Blank 文件路径：与 IAM 同目录、同前缀。 */
export function iamBlankFileOf(scope) {
  const s = normalizeScope(scope);
  return s.persona
    ? path.join(s.iamDir, `${s.prefix.slice(0, -1)}_IAM_Blank.md`)
    : path.join(s.home, "IAM_Blank.md");
}

/** Extra 文件路径：00 号没有（返回 null）；01+ <home>/D1_01_Extra/D1_01_Extra.md。 */
export function extraFileOf(scope) {
  const s = normalizeScope(scope);
  if (!s.persona) return null;
  return path.join(s.extraDir, `${s.prefix.slice(0, -1)}_Extra.md`);
}

/** 该 scope 需要预建的目录（persona 00 只有 HDM 原有目录）。 */
export function scopeDirs(scope) {
  const s = normalizeScope(scope);
  const dirs = [
    s.home,
    path.join(s.home, "memory"),
    path.join(s.home, "diary"),
    path.join(s.home, "characters"),
    path.join(s.home, "Imagery"),
    path.join(s.home, "Events"),
    path.join(s.home, "index"),
    path.join(s.home, "Backup"),
    path.join(s.home, "state"),
    path.join(s.home, "state", "logs"),
  ];
  if (s.persona) {
    dirs.push(s.iamDir, s.extraDir, path.join(s.baseHome, DLC1_DIR));
  }
  return dirs;
}

/** 事件档案文件名：00 号原样；01+ 加 D1_01_ 前缀。输入带 .txt 也只会加一次。 */
export function scopedEventFile(scope, fileName) {
  const s = normalizeScope(scope);
  const text = String(fileName ?? "");
  if (!s.persona || !text) return text;
  const base = text.replace(/\.txt$/i, "");
  return `${s.prefix}${base}.txt`;
}

/** 事件档案名反解：01+ 去掉前缀；00 号原样。 */
export function unscopedEventFile(scope, fileName) {
  const s = normalizeScope(scope);
  const text = String(fileName ?? "");
  if (!s.persona || !text.startsWith(s.prefix)) return text;
  return text.slice(s.prefix.length);
}

/**
 * 从人格 home 反推人格号：`<base>/D1_MC/D1_01` → `01`；母文件夹本身 → null。
 * 让「只拿到 home 字符串」的旧调用点不用改签名也能算出人格段。
 */
export function personaOfHome(home) {
  const parts = path.resolve(String(home ?? "")).split(/[\\/]+/);
  const last = parts[parts.length - 1] ?? "";
  const parent = parts[parts.length - 2] ?? "";
  if (parent !== DLC1_DIR) return null;
  const match = /^D1_(\d{2})$/.exec(last);
  return match ? match[1] : null;
}

/** 从人格 home 反推 scope（用于只传 home 的调用点）。 */
export function scopeOfHome(home) {
  const resolved = path.resolve(String(home ?? ""));
  const persona = personaOfHome(resolved);
  if (!persona) return buildScope({ baseHome: resolved, persona: null });
  const baseHome = path.resolve(resolved, "..", "..");
  return buildScope({ baseHome, persona });
}
