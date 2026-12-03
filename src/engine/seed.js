// 开局抽签和种子 BP。

import { fail } from "./errors.js";
import { other, assertPlayer, PLAYERS } from "./state.js";
import { randInt, shuffleInPlace } from "./rng.js";
import { startRound } from "./draft.js";

// 开始: 抽签决定先手。action.first 可以手动指定(比如线下已经抽过签了)
export function start(st, { first } = {}) {
  if (st.phase !== "setup") fail("比赛已经开始了");
  if (first !== undefined && !PLAYERS.includes(first)) fail(`未知玩家: ${first}`);
  st.first = first ?? (randInt(st, 2) === 0 ? "A" : "B");
  st.phase = "seedBan";
}

export function banSeed(st, { player, seedType: type }) {
  assertPlayer(player);
  if (st.phase !== "seedBan") fail("现在不是禁种子阶段");
  const expected = st.seed.bans.length === 0 ? st.first : other(st.first);
  if (player !== expected) fail("还没轮到你禁种子");
  if (!st.seed.types.includes(type)) fail(`未知种子类型: ${type}`);
  if (st.seed.bans.some((b) => b.type === type)) fail("这个种子类型已经被禁了");

  st.seed.bans.push({ player, type });
  if (st.seed.bans.length === 2) st.phase = "seedPick";
}

export function pickSeed(st, { player, seedType: type }) {
  assertPlayer(player);
  if (st.phase !== "seedPick") fail("现在不是选种子阶段");
  if (player !== st.first) fail("只有先手可以选种子");
  if (!st.seed.types.includes(type)) fail(`未知种子类型: ${type}`);
  if (st.seed.bans.some((b) => b.type === type)) fail("这个种子类型已经被禁了");

  st.seed.chosen = type;

  if (st.reseeding) {
    st.phase = "done"; // 斗转星移的重新 BP 结束后直接进入比赛
    return;
  }

  // 第一次选种子后: 抽出待选区, 进入选卡
  shuffleInPlace(st, st.pool);
  st.display = st.pool
    .splice(0, st.config.displaySize)
    .map((cardId) => ({ cardId, vetoed: false }));
  st.phase = "draft";
  startRound(st, 1);
}
