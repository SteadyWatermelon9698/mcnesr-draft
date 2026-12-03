// 获得一张卡(acquire)和选卡阶段的特殊效果(EFFECTS)。
//
// 所有检查都在"状态副本"上边改边查: 一旦某一步不合法就抛错, 外层的 apply 会丢弃这个副本,
// 所以不用担心改到一半的状态。嵌套(通晓万物拿到戛然而止、std::copy 复制通晓万物……)
// 也是一样: 每一层都检查自己的牌位和积分, 加起来就等于对整条链一起检查。

import { fail } from "./errors.js";
import { other } from "./state.js";
import { shuffleInPlace } from "./rng.js";

// 净化能解除的卡: 作用于对手的罚时禁用 / 设置 / 计时修正类
const CLEANSABLE = new Set(["penalty_ban", "setting", "time_mod"]);

export function isCleansable(card) {
  return card.target === "opponent" && CLEANSABLE.has(card.category);
}

// 需要在选卡时指定目标的卡
export const NEEDS_TARGET = new Set(["veto", "tutor", "std_copy", "cleanse"]);

/**
 * 让 player 获得一张卡。
 * @param via  "pick" 从待选区选 / "tutor" 通晓万物 / "copy" std::copy
 * @param opts.unlimited  本次轮到是否处于破釜沉舟状态(不受牌位上限限制)
 */
export function acquire(st, player, cardId, via, params, opts) {
  const p = st.players[player];
  const card = st.cards[cardId];
  if (!card) fail(`未知卡牌: ${cardId}`);

  // 牌位
  if (!opts.unlimited && p.slotsUsed >= st.config.maxSlots) {
    fail(`牌位已满, 无法获得「${card.name}」`);
  }

  // 积分: std::copy 复制出的牌不付费, 复制负费卡也不加分
  const cost = via === "copy" ? 0 : card.cost;
  if (cost > p.points) fail(`积分不足, 无法获得「${card.name}」`);
  p.points -= cost;
  p.slotsUsed += 1;

  const inst = { uid: st.nextUid++, cardId, via, cancelled: false };
  p.cards.push(inst);

  // 选卡阶段的特殊效果
  const effect = EFFECTS[cardId];
  if (effect) effect(st, player, params ?? {}, opts);
  return inst;
}

function findOpponentInstance(st, player, uid) {
  const inst = st.players[other(player)].cards.find((c) => c.uid === uid);
  if (!inst) fail("目标不是对方已选的卡");
  if (inst.cancelled) fail("目标已被净化");
  return inst;
}

export const EFFECTS = {
  // 戛然而止: 禁用待选区的一张牌
  veto(st, player, params) {
    const entry = st.display.find((e) => e.cardId === params.target && !e.pickedBy);
    if (!entry) fail("戛然而止的目标不在待选区");
    if (entry.vetoed) fail("这张牌已经被禁用了");
    entry.vetoed = true;
  },

  // Shuffle: 待选区里还没被选走的牌放回卡池(清除禁用), 洗牌后在原来的位置补上新牌。
  // 已被选走的牌留在原位不动。卡池不够时, 补不上的位置空出来。
  shuffle(st) {
    const open = st.display.filter((e) => !e.pickedBy);
    st.pool.push(...open.map((e) => e.cardId));
    shuffleInPlace(st, st.pool);
    st.display = st.display
      .map((e) => {
        if (e.pickedBy) return e;
        const cardId = st.pool.shift();
        return cardId ? { cardId, vetoed: false, pickedBy: null } : null;
      })
      .filter(Boolean);
  },

  // 通晓万物: 从卡池拿一张, 照常付费、占牌位
  tutor(st, player, params, opts) {
    const idx = st.pool.indexOf(params.target);
    if (idx < 0) fail("通晓万物的目标不在卡池中");
    st.pool.splice(idx, 1);
    acquire(st, player, params.target, "tutor", params.targetParams, opts);
  },

  // std::copy: 复制对方一张已选的卡, 占牌位但不付费、不加分
  std_copy(st, player, params, opts) {
    const inst = findOpponentInstance(st, player, params.target);
    acquire(st, player, inst.cardId, "copy", params.targetParams, opts);
  },

  // 净化: 取消对方一张作用于自己的卡
  cleanse(st, player, params) {
    const inst = findOpponentInstance(st, player, params.target);
    if (!isCleansable(st.cards[inst.cardId])) fail("这张卡不能被净化");
    inst.cancelled = true;
  },

  // 投资未来: 下次轮到时多选一张(如果之后没轮到, 标记自然作废)
  invest(st, player) {
    st.players[player].extraNextTurn += 1;
  },

  // 破釜沉舟: 下次轮到时不限张数、不受牌位上限
  all_in(st, player) {
    st.players[player].unlimitedNextTurn = true;
  },

  // 斗转星移: 后打出的覆盖前面的
  reseed(st, player) {
    st.reseedBy = player;
  },
};
