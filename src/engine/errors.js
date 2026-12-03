// 引擎里所有"操作不合法"的情况都抛出 EngineError。
// 和普通的程序 bug(TypeError 等)区分开: 界面层只需要捕获 EngineError 并提示给主持人。
export class EngineError extends Error {
  constructor(message) {
    super(message);
    this.name = "EngineError";
  }
}

export function fail(message) {
  throw new EngineError(message);
}
