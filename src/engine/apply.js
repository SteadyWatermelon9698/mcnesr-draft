import { EngineError } from "./errors.js";
import { start, banSeed, pickSeed } from "./seed.js";
import { pickCard, pass } from "./draft.js";

const HANDLERS = { start, banSeed, pickSeed, pickCard, pass };

/**
 * 引擎的核心: 对状态执行一个操作, 返回新状态。
 * - 不修改传入的 state
 * - 操作不合法时抛出 EngineError
 */
export function apply(state, action) {
  const handler = HANDLERS[action?.type];
  if (!handler) throw new EngineError(`未知操作: ${action?.type}`);
  const st = structuredClone(state);
  handler(st, action);
  return st;
}

// 从初始状态重放整份操作日志(撤销 = 去掉最后一条再重放)
export function replay(initialState, log) {
  return log.reduce(apply, initialState);
}
