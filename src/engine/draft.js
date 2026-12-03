// 选卡阶段: 选卡、跳过、回合推进、结束条件。

import { fail } from "./errors.js";
import { other, second, assertPlayer } from "./state.js";
import { acquire, isCleansable } from "./effects.js";

// ---------- 选一张卡(不涉及回合推进) ----------

// 从待选区选一张卡并结算效果。只改资源和卡牌, 不推进回合。
// 选走的卡留在待选区原来的位置, 标记 pickedBy, 方便展示"谁选了哪张"。
export function resolveTopPick(st, player, cardId, params, opts) {
  const entry = st.display.find((e) => e.cardId === cardId && !e.pickedBy);
  if (!entry) fail("这张牌不在待选区");
  if (entry.vetoed) fail("这张牌已被戛然而止禁用");
  entry.pickedBy = player;
  acquire(st, player, cardId, "pick", params, opts);
}

// 在副本上试一下这次选卡是否合法
export function tryPick(st, player, cardId, params, unlimited) {
  const copy = structuredClone(st);
  try {
    resolveTopPick(copy, player, cardId, params, { unlimited });
    return true;
  } catch (e) {
    if (e.name === "EngineError") return false;
    throw e; // 真正的 bug 不要吞掉
  }
}

// ---------- 枚举候选的选卡操作 ----------

// 列出某张卡所有可能的 params(不保证合法, 之后用 tryPick 过滤)
function paramOptions(st, player, cardId, depth, pickedId) {
  const opp = st.players[other(player)].cards.filter((c) => !c.cancelled);
  switch (cardId) {
    case "veto":
      return st.display
        .filter((e) => !e.vetoed && !e.pickedBy && e.cardId !== pickedId)
        .map((e) => ({ target: e.cardId }));
    case "cleanse":
      return opp
        .filter((c) => isCleansable(st.cards[c.cardId]))
        .map((c) => ({ target: c.uid }));
    case "tutor":
      if (depth >= 2) return [];
      return st.pool.flatMap((id) =>
        paramOptions(st, player, id, depth + 1, pickedId).map((tp) => ({ target: id, targetParams: tp })),
      );
    case "std_copy":
      if (depth >= 2) return [];
      return opp.flatMap((c) =>
        paramOptions(st, player, c.cardId, depth + 1, pickedId).map((tp) => ({
          target: c.uid,
          targetParams: tp,
        })),
      );
    default:
      return [undefined]; // 不需要目标
  }
}

export function candidatePicks(st, player) {
  const out = [];
  for (const e of st.display) {
    if (e.vetoed || e.pickedBy) continue;
    for (const params of paramOptions(st, player, e.cardId, 0, e.cardId)) {
      out.push({ cardId: e.cardId, params });
    }
  }
  return out;
}

// 某玩家现在是否至少有一个合法的选卡操作
export function hasLegalPick(st, player, unlimited) {
  return candidatePicks(st, player).some((c) => tryPick(st, player, c.cardId, c.params, unlimited));
}

// ---------- 回合推进 ----------

export function startRound(st, round) {
  st.draft.round = round;
  st.draft.pickedThisRound = { A: false, B: false };
  startTurn(st, second(st)); // 每回合后手先选
}

function startTurn(st, player) {
  const d = st.draft;
  const p = st.players[player];
  d.turn = player;
  d.unlimited = p.unlimitedNextTurn;
  d.picksLeft = d.unlimited ? null : 1 + p.extraNextTurn;
  p.unlimitedNextTurn = false;
  p.extraNextTurn = 0;

  // 没有任何合法操作(拿满 / 积分不够 / 没牌可选)就自动跳过
  if (!hasLegalPick(st, player, d.unlimited)) endTurn(st);
}

function endTurn(st) {
  if (st.draft.turn === second(st)) startTurn(st, st.first);
  else endRound(st);
}

function endRound(st) {
  const d = st.draft;
  const bothSkipped = !d.pickedThisRound.A && !d.pickedThisRound.B;
  const noneCanPick =
    !hasLegalPick(st, "A", st.players.A.unlimitedNextTurn) &&
    !hasLegalPick(st, "B", st.players.B.unlimitedNextTurn);

  if (d.round >= st.config.rounds || bothSkipped || noneCanPick) endDraft(st);
  else startRound(st, d.round + 1);
}

function endDraft(st) {
  st.draft.turn = null;
  st.draft.picksLeft = 0;
  st.draft.unlimited = false;

  if (st.reseedBy) {
    // 斗转星移: 之前的禁用全部作废, 由持有者先禁(因此由他选种)
    st.first = st.reseedBy;
    st.reseedBy = null;
    st.reseeding = true;
    st.seed.bans = [];
    st.seed.chosen = null;
    st.phase = "seedBan";
  } else {
    st.phase = "done";
  }
}

// ---------- 操作处理函数 ----------

function assertTurn(st, player) {
  assertPlayer(player);
  if (st.phase !== "draft") fail("现在不是选卡阶段");
  if (st.draft.turn !== player) fail("还没轮到你");
}

export function pickCard(st, { player, cardId, params }) {
  assertTurn(st, player);
  const d = st.draft;
  if (!d.unlimited && d.picksLeft <= 0) fail("本次已经不能再选了");

  resolveTopPick(st, player, cardId, params, { unlimited: d.unlimited });
  d.pickedThisRound[player] = true;
  if (!d.unlimited) d.picksLeft -= 1;

  const outOfPicks = !d.unlimited && d.picksLeft <= 0;
  if (outOfPicks || !hasLegalPick(st, player, d.unlimited)) endTurn(st);
}

export function pass(st, { player }) {
  assertTurn(st, player);
  endTurn(st);
}
