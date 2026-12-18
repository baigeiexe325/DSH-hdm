// hdmScopes 对外服务面（0.5.0）的装配测试。
// 这一层曾经手抄键、漏掉 `service`，导致 DLC 调 scopes.service.readIam 直接 TypeError，
// 而当时没有任何测试能看见。这里把「必须有哪些键」钉死。
import assert from "node:assert/strict";
import test from "node:test";

import { createHdmScopesApi, HDM_SCOPES_KEYS } from "../lib/scopes-api.js";

function fakeScopes(overrides = {}) {
  return {
    registerResolver: () => () => {},
    registerRegistry: () => () => {},
    resolve: async () => null,
    list: async () => [],
    drop: () => true,
    service: {
      readIam: async () => "",
      writeIam: async () => ({ ok: true }),
      readExtra: async () => "",
      writeExtra: async () => ({ ok: true }),
      recent: async () => [],
      readMemory: async () => ({}),
      stats: async () => ({}),
      guide: () => ({ iam: "", extra: "" }),
    },
    ...overrides,
  };
}

test("完整的 scopes 原样通过，且五个键都在", () => {
  const scopes = fakeScopes();
  assert.equal(createHdmScopesApi(scopes), scopes);
  for (const key of HDM_SCOPES_KEYS) assert.ok(key in scopes, key);
});

test("缺少 service 时立即抛错（上一版的真实 bug）", () => {
  const scopes = fakeScopes();
  delete scopes.service;
  assert.throws(() => createHdmScopesApi(scopes), /service/);
});

test("缺少 registerResolver 时抛错（DLC 注册面依赖它）", () => {
  const scopes = fakeScopes();
  delete scopes.registerResolver;
  assert.throws(() => createHdmScopesApi(scopes), /registerResolver/);
});

test("缺少 drop 时抛错（删人格后要丢内存作用域，否则复用编号会读到旧库）", () => {
  const scopes = fakeScopes();
  delete scopes.drop;
  assert.throws(() => createHdmScopesApi(scopes), /drop/);
});

test("service 存在但缺 IAM/Extra 方法时也抛错", () => {
  const scopes = fakeScopes();
  scopes.service = { recent: async () => [] };
  assert.throws(() => createHdmScopesApi(scopes), /service/);
});

test("非对象入参直接抛错，不静默返回", () => {
  assert.throws(() => createHdmScopesApi(null), /scopes/);
  assert.throws(() => createHdmScopesApi("hdm"), /scopes/);
});
