// HDM 路径与通用文件工具。
// 纯 ESM；只使用 Node 内置模块。

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TIME_ZONE = "Asia/Shanghai";

function toDate(now) {
  if (now instanceof Date) return now;
  if (typeof now === "number" && Number.isFinite(now)) return new Date(now);
  if (typeof now === "string" && now.trim()) {
    const parsed = new Date(now);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  if (now === undefined || now === null) return new Date();
  throw new Error(`无效的时间值: ${String(now)}`);
}

function assertTimeZone(timeZone) {
  const tz = typeof timeZone === "string" && timeZone.trim() ? timeZone.trim() : DEFAULT_TIME_ZONE;
  try {
    // 触发一次格式化，非法时区会抛 RangeError。
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date(0));
  } catch {
    throw new Error(`无效时区: ${tz}`);
  }
  return tz;
}

function dateParts(now, timeZone, options) {
  const tz = assertTimeZone(timeZone);
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone: tz, ...options });
  return formatter.formatToParts(toDate(now));
}

function partValue(parts, type) {
  return parts.find((part) => part.type === type)?.value ?? "";
}

/** 展开 `~`、`${HOME}`、`$HOME` 为用户主目录。 */
export function expandHome(input) {
  if (typeof input !== "string") throw new Error("路径必须是字符串");
  const trimmed = input.trim();
  if (!trimmed) throw new Error("路径不能为空");
  const home = os.homedir();
  let value = trimmed
    .replace(/\$\{HOME\}/gi, home)
    .replace(/\$HOME(?=[\\/]|$)/g, home);
  if (value === "~") value = home;
  else if (/^~[\\/]/.test(value)) value = path.join(home, value.slice(2));
  return value;
}

/** 本地日期 YYYY-MM-DD（默认 Asia/Shanghai）。 */
export function localDate(now, timeZone = DEFAULT_TIME_ZONE) {
  const parts = dateParts(now, timeZone, { year: "numeric", month: "2-digit", day: "2-digit" });
  const year = partValue(parts, "year");
  const month = partValue(parts, "month");
  const day = partValue(parts, "day");
  if (!year || !month || !day) throw new Error("无法计算本地日期");
  return `${year}-${month}-${day}`;
}

/** 本地时间 YYYY-MM-DD HH:mm:ss +08:00（默认 Asia/Shanghai）。 */
export function localDateTime(now, timeZone = DEFAULT_TIME_ZONE) {
  const parts = dateParts(now, timeZone, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "longOffset",
  });
  const year = partValue(parts, "year");
  const month = partValue(parts, "month");
  const day = partValue(parts, "day");
  const hour = partValue(parts, "hour").padStart(2, "0");
  const minute = partValue(parts, "minute").padStart(2, "0");
  const second = partValue(parts, "second").padStart(2, "0");
  const offset = offsetText(partValue(parts, "timeZoneName"));
  return `${year}-${month}-${day} ${hour}:${minute}:${second} ${offset}`;
}

function offsetText(name) {
  if (!name || name === "GMT" || name === "UTC") return "+00:00";
  let match = /^GMT([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(name);
  if (!match) match = /^UTC([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(name);
  if (!match) {
    const numeric = /^([+-])(\d{2}):(\d{2})$/.exec(name);
    if (numeric) return `${numeric[1]}${numeric[2]}:${numeric[3]}`;
    return "+00:00";
  }
  const sign = match[1];
  const hours = String(Number(match[2])).padStart(2, "0");
  const minutes = String(Number(match[3] ?? "0")).padStart(2, "0");
  return `${sign}${hours}:${minutes}`;
}

function parseDateText(value) {
  const text = String(value ?? "").trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) throw new Error(`日期格式应为 YYYY-MM-DD: ${text || "(空)"}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const stamp = Date.UTC(year, month - 1, day);
  const check = new Date(stamp);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new Error(`无效日期: ${text}`);
  }
  return stamp;
}

/** dateB - dateA 的天数差（按 YYYY-MM-DD 本地日期）。 */
export function daysBetween(dateA, dateB) {
  return Math.round((parseDateText(dateB) - parseDateText(dateA)) / DAY_MS);
}

/** 文件名安全段：保留中文，非法字符/空白折叠为下划线。 */
export function slug(input) {
  if (input === undefined || input === null) return "";
  let value = String(input).normalize("NFC");
  value = value.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, "_");
  value = value.replace(/\s+/g, "_");
  value = value.replace(/_+/g, "_");
  value = value.replace(/^[._-]+/, "").replace(/[._-]+$/, "");
  return value;
}

/** 事件名在文件夹名里的形式：小写、空白与非法字符折叠为 `-`、不含下划线，中文原样。 */
const EVENT_SLUG_MAX = 32;
export const EVENT_FALLBACK = "未分类事件";
export function eventSlug(input) {
  if (input === undefined || input === null) return EVENT_FALLBACK;
  let value = String(input).normalize("NFC").trim().toLowerCase();
  value = value.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]+/g, "-");
  value = value.replace(/\s+/g, "-").replace(/_+/g, "-");
  value = value.replace(/-+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  // 事件段也是编号前缀的一部分，过长会挤掉全部关键词，先截断再补回终点检查。
  value = Array.from(value).slice(0, EVENT_SLUG_MAX).join("").replace(/[-.]+$/, "");
  return value || EVENT_FALLBACK;
}

/**
 * 会话在文件夹名里的 8 位段：取 sessionId 前 8 位有效字符，只保留 [a-z0-9]，空则 unknown。
 * 必须先剥掉 `session-` 前缀——DSH 的 sessionId 一律以它开头，不剥的话所有会话都会截成同一个
 * `session`，迁移时不同会话的单元会被并进同一 serial 组，编号直接串台。
 */
export function sessionSlug(sessionId) {
  const raw = String(sessionId ?? "").trim().replace(/^session[-_ ]*/i, "");
  if (!raw) return "unknown";
  const value = Array.from(raw)
    .join("")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 8);
  return value || "unknown";
}

/**
 * 会话 id：DSH 的 session 上 `id` 与 `header.id` 都在，但插件里各处分别用过其中一个。
 * 二者不一致时，状态会写到两个不同的键上（`/hdm-remember` 的登记、召回去重、人格作用域解析
 * 都按 id 记账，而 `hdm_save` 曾按 header.id 读），表现为「命令说登记了，保存却没并入」。
 * 统一从这里取：顶层 id 优先，其次 header.id。
 * @param {object|null|undefined} session
 * @returns {string} 去空白后的会话 id；都取不到时返回空串
 */
export function sessionIdOf(session) {
  const value = session?.id ?? session?.header?.id ?? "";
  return String(value ?? "").trim();
}

/** 会话工作目录：顶层 cwd 优先，其次 header.cwd（meta.cwd 与 handoff 同目录排序共用）。 */
export function sessionCwdOf(session) {
  const value = session?.cwd ?? session?.header?.cwd ?? null;
  return value == null ? null : String(value);
}

/** 会话创建时间戳（毫秒）：顶层 createdAt 优先，其次 header.createdAt；取不到返回 null。 */
export function sessionCreatedAtOf(session) {
  const value = session?.createdAt ?? session?.header?.createdAt;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** 关键词在文件夹名里的显示形式：≤ max 字符、保留中文、不含分隔符下划线。 */
export function keywordDisplay(term, max = 8) {
  const limit = Number.isFinite(Number(max)) && Number(max) > 0 ? Math.floor(Number(max)) : 8;
  let value = slug(term).replace(/_/g, "-");
  const chars = Array.from(value);
  if (chars.length > limit) value = chars.slice(0, limit).join("");
  value = value.replace(/[-.]+$/, "");
  return value;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function ensureDir(dir) {
  try {
    await fs.mkdir(dir, { recursive: true });
  } catch (error) {
    // Windows 上对已存在的盘符根（如 H:\）调用递归 mkdir 会抛 EPERM。
    // 只要目标确实是目录，就视为成功，便于跨盘迁移时安全地创建父目录。
    if (error?.code !== "EPERM" && error?.code !== "EEXIST" && error?.code !== "EACCES") throw error;
    const stat = await fs.stat(dir).catch(() => null);
    if (!stat?.isDirectory()) throw error;
  }
}

async function renameWithRetry(source, target) {
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await fs.rename(source, target);
      return;
    } catch (error) {
      lastError = error;
      if (!["EPERM", "EBUSY", "EACCES", "EXDEV"].includes(error?.code)) throw error;
      await delay(20 * (attempt + 1));
    }
  }
  throw lastError ?? new Error(`重命名失败: ${source} -> ${target}`);
}

/** 原子写文本文件：同目录临时文件 + rename。 */
export async function atomicWrite(file, text) {
  const target = path.resolve(file);
  await ensureDir(path.dirname(target));
  const temp = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}.tmp`,
  );
  try {
    const handle = await fs.open(temp, "w");
    try {
      await handle.writeFile(String(text ?? ""), "utf8");
      // Windows 上 rename 前必须把内容刷到磁盘，否则断电/崩溃后会留下空文件。
      await handle.sync();
    } finally {
      await handle.close();
    }
    await renameWithRetry(temp, target);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

/** 原子写 JSON（2 空格缩进、末尾换行）。 */
export async function atomicJson(file, value) {
  await atomicWrite(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** 重命名文件夹；目标已存在且源不存在时视为已完成（可重试的幂等语义）。 */
export async function renameDirSafe(src, dest) {
  const source = path.resolve(src);
  const target = path.resolve(dest);
  if (source === target) return;
  await ensureDir(path.dirname(target));

  let sourceExists = false;
  let targetExists = false;
  try {
    await fs.stat(source);
    sourceExists = true;
  } catch {
    sourceExists = false;
  }
  try {
    await fs.stat(target);
    targetExists = true;
  } catch {
    targetExists = false;
  }

  if (!sourceExists && targetExists) return;
  if (!sourceExists) throw new Error(`源文件夹不存在: ${source}`);
  if (targetExists) throw new Error(`目标文件夹已存在: ${target}`);

  await renameWithRetry(source, target);
}

/** 旧格式：`<level>_<date>_<seq>_<kw...>`。 */
const LEGACY_LABEL = /^([0-2])_(\d{4}-\d{2}-\d{2})_(\d{3,4})(?:_(.+))?$/;
/**
 * 新格式：`<level>_<date>_<session8>_<serial2>_<event>_<kw...>`。
 * 0.5.0 起可选人格段：`<level>_D1_<NN>_<date>_...`（00 号不加，旧格式不受影响）。
 */
const SESSION_LABEL = /^([0-2])_(?:D(\d+)_(\d{2})_)?(\d{4}-\d{2}-\d{2})_([a-z0-9]{1,8})_(\d{2})_([^_]+)(?:_(.+))?$/;

function validDateOrNull(date) {
  try {
    parseDateText(date);
    return date;
  } catch {
    return null;
  }
}

function keywordSegments(text) {
  return text ? text.split("_").filter(Boolean) : [];
}

/**
 * 解析记忆文件夹名：先试新格式（带会话段与事件），再回落旧格式（带 seq）。
 * 新格式里没有 seq → 调用方要 meta 优先；旧格式保留 seq 供目录扫描兜底。
 */
export function parseMemoryFolderName(name) {
  const text = String(name ?? "").trim();
  const next = SESSION_LABEL.exec(text);
  if (next) {
    const date = validDateOrNull(next[4]);
    const serial = Number(next[6]);
    if (date && serial >= 1 && serial <= 99) {
      const parsed = {
        level: Number(next[1]),
        date,
        session: next[5],
        serial,
        event: next[7],
        keywords: keywordSegments(next[8]),
        format: "new",
      };
      // 只在 01+ 人格标签上带 persona：00 号的返回结构必须与 0.4.x 完全一致。
      if (next[3]) parsed.persona = next[3];
      return parsed;
    }
  }
  const legacy = LEGACY_LABEL.exec(text);
  if (!legacy) return null;
  const date = validDateOrNull(legacy[2]);
  const seq = Number(legacy[3]);
  if (!date || !Number.isInteger(seq) || seq <= 0) return null;
  return {
    level: Number(legacy[1]),
    date,
    seq,
    keywords: keywordSegments(legacy[4]),
    format: "legacy",
  };
}
