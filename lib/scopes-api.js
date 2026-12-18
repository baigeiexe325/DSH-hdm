// hdmScopes 对外服务面的构造与装配（0.5.0）。
//
// 单独成模块的理由：上一版在 index.js 里手工 Object.assign 拼键，漏掉 `service` 后
// DLC 调 scopes.service.readIam 直接 TypeError，而测试当时完全看不见。这里把「必须有哪些键」
// 变成可断言的纯函数，index.js 只负责传 scopes，不再手抄。
//
// 纯 ESM；不 import 任何东西，能被测试直接加载。

/** 对外服务面必须提供的键：注册面（resolve/list）+ 读写面（service）+ 删人格后的缓存回收（drop）。 */
export const HDM_SCOPES_KEYS = Object.freeze(["registerResolver", "registerRegistry", "resolve", "list", "service", "drop"]);

/**
 * 校验并返回对外的 hdmScopes 服务对象。
 * @param {object} scopes index.js 内部构造的 scopes（含 registerResolver/registerRegistry/resolve/list/service）
 * @returns {object} 同一个对象，供 ctx.provide 使用
 */
export function createHdmScopesApi(scopes) {
  if (!scopes || typeof scopes !== "object") throw new Error("createHdmScopesApi 需要 scopes 对象");
  for (const key of HDM_SCOPES_KEYS) {
    if (typeof scopes[key] !== "function" && (key !== "service" || typeof scopes[key] !== "object" || scopes[key] === null)) {
      throw new Error(`hdmScopes 缺少 ${key}（DLC 会因此调不通）`);
    }
  }
  if (typeof scopes.service.readIam !== "function" || typeof scopes.service.writeExtra !== "function") {
    throw new Error("hdmScopes.service 缺少 IAM/Extra 读写方法");
  }
  return scopes;
}
