// 引擎对外的全部接口
export { createInitialState, other } from "./state.js";
export { apply, replay } from "./apply.js";
export { getLegalActions } from "./legal.js";
export { EngineError } from "./errors.js";
export { isCleansable, NEEDS_TARGET } from "./effects.js";
