// 随机模拟器: 不停地随机挑一个合法操作, 跑很多局, 检查引擎有没有违反基本规则。
// 用法: node tests/simulate.js [局数, 默认 500]
//
// 顺便统计每张卡被选中的次数, 可以给平衡调整做参考
// (注意: 这里是随机乱选, 不代表真人的选卡习惯)。

import { apply, getLegalActions } from "../src/engine/index.js";
import { newGame, cards } from "./helpers.js";

const games = Number(process.argv[2] ?? 500);
const pickCount = Object.fromEntries(cards.map((c) => [c.id, 0]));
let actionsTotal = 0;

// 用一个简单的随机数挑操作(模拟器自己的随机, 和引擎无关)
let r = 12345;
const rand = (n) => {
  r = (Math.imul(r, 1103515245) + 12345) | 0;
  return ((r >>> 0) % n);
};

function check(s, game) {
  const where = `第 ${game} 局`;
  const allIds = cards.map((c) => c.id);

  // 1. 每张卡恰好在一个地方: 卡池 / 待选区 / 某人手里(复制出的实例不算)
  const located = [
    ...s.pool,
    ...s.display.filter((e) => !e.pickedBy).map((e) => e.cardId),
    ...["A", "B"].flatMap((p) => s.players[p].cards.filter((c) => c.via !== "copy").map((c) => c.cardId)),
  ];
  if (located.length !== allIds.length || new Set(located).size !== allIds.length) {
    throw new Error(`${where}: 卡牌数量不守恒`);
  }

  for (const p of ["A", "B"]) {
    const pl = s.players[p];
    // 2. 积分不能为负
    if (pl.points < 0) throw new Error(`${where}: ${p} 积分为负`);
    // 3. 牌位数等于手里的卡数
    if (pl.slotsUsed !== pl.cards.length) throw new Error(`${where}: ${p} 牌位数和卡数不一致`);
    // 4. 没用过破釜沉舟的人不能超过 3 张
    const hadAllIn = pl.cards.some((c) => c.cardId === "all_in");
    if (!hadAllIn && pl.slotsUsed > s.config.maxSlots) throw new Error(`${where}: ${p} 超过牌位上限`);
  }
}

const t0 = Date.now();
for (let g = 1; g <= games; g++) {
  let s = newGame({ rngSeed: g });
  let steps = 0;
  while (s.phase !== "done") {
    const actions = getLegalActions(s);
    if (actions.length === 0) throw new Error(`第 ${g} 局: 在 ${s.phase} 阶段卡住了`);
    // 稍微偏向选卡而不是跳过, 让对局更有内容
    const picks = actions.filter((a) => a.type === "pickCard");
    const action = picks.length && rand(4) !== 0 ? picks[rand(picks.length)] : actions[rand(actions.length)];
    s = apply(s, action);
    check(s, g);
    if (action.type === "pickCard") pickCount[action.cardId]++;
    if (++steps > 500) throw new Error(`第 ${g} 局: 步数过多, 可能死循环`);
  }
  actionsTotal += steps;
}

console.log(`跑完 ${games} 局, 共 ${actionsTotal} 个操作, 没有发现问题。用时 ${Date.now() - t0}ms`);
console.log("\n各卡被选次数(随机策略):");
for (const c of [...cards].sort((a, b) => pickCount[b.id] - pickCount[a.id])) {
  console.log(`  ${String(c.display).padStart(2)} ${c.name.padEnd(10, "　")} ${pickCount[c.id]}`);
}
