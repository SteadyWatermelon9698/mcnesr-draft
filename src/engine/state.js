import { toSeed } from "./rng.js";
import { fail } from "./errors.js";

export const PLAYERS = ["A", "B"];

export function other(player) {
  return player === "A" ? "B" : "A";
}

// 后手 = 不是先手的那个人。后手每回合先选卡。
export function second(st) {
  return other(st.first);
}

export function assertPlayer(player) {
  if (!PLAYERS.includes(player)) fail(`未知玩家: ${player}`);
}

function newPlayer(points) {
  return {
    points, // 剩余可用积分(负费卡会让它增加)
    slotsUsed: 0, // 已占用牌位
    cards: [], // 已拥有的卡实例 { uid, cardId, via, cancelled }
    extraNextTurn: 0, // 投资未来: 下次轮到时额外可选张数
    unlimitedNextTurn: false, // 破釜沉舟: 下次轮到时不限张数
  };
}

/**
 * 创建初始状态。
 * @param {object} opts
 * @param {object[]} opts.cards      cards.json 的内容
 * @param {string[]} opts.seedTypes  seeds.json 的内容
 * @param {number|string} [opts.rngSeed]  随机种子
 * @param {object} [opts.config]     覆盖默认配置。startPoints 可以是数字, 也可以是 { A, B }(BO3 时双方剩余积分不同)
 */
export function createInitialState({ cards, seedTypes, rngSeed = 1, config = {} }) {
  const cfg = { startPoints: 3, displaySize: 8, maxSlots: 3, rounds: 3, ...config };
  const sp =
    typeof cfg.startPoints === "number"
      ? { A: cfg.startPoints, B: cfg.startPoints }
      : cfg.startPoints;

  return {
    phase: "setup",
    rng: toSeed(rngSeed),
    config: cfg,
    // 卡牌数据也放进状态里, 这样 apply 不需要额外参数, 状态本身就是完整的
    cards: Object.fromEntries(cards.map((c) => [c.id, c])),

    first: null, // 先手(选种子的一方)
    seed: { types: [...seedTypes], bans: [], chosen: null },
    reseeding: false, // 是否正在进行斗转星移的重新 BP
    reseedBy: null, // 斗转星移持有者(后打出的覆盖前面的)

    pool: cards.map((c) => c.id), // 卡池: 不在待选区、也没被选走的卡
    display: [], // 待选区 [{ cardId, vetoed, pickedBy }]; 被选走的牌留在原位, pickedBy 记录是谁选的

    players: { A: newPlayer(sp.A), B: newPlayer(sp.B) },

    draft: {
      round: 0,
      turn: null, // 当前轮到谁
      picksLeft: 0, // 本次轮到还能选几张(unlimited 时为 null)
      unlimited: false, // 本次轮到是否处于破釜沉舟状态
      pickedThisRound: { A: false, B: false },
    },

    nextUid: 1,
  };
}
