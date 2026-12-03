import { test } from "node:test";
import assert from "node:assert/strict";
import { apply, replay, getLegalActions } from "../src/engine/index.js";
import { newGame, toDraft, pick, pass, uidOf, openCards, seeds } from "./helpers.js";

const ONE_COST = ["stone_age", "rainbow", "no_nether_brick", "no_spear", "death_tax", "piglin_bounty"];

// ---------- 种子 BP ----------

test("种子 BP: 先手先禁, 后手再禁, 先手选", () => {
  let s = apply(newGame(), { type: "start", first: "A" });
  assert.throws(() => apply(s, { type: "banSeed", player: "B", seedType: seeds[0] }), /还没轮到/);
  s = apply(s, { type: "banSeed", player: "A", seedType: seeds[0] });
  assert.throws(() => apply(s, { type: "banSeed", player: "B", seedType: seeds[0] }), /已经被禁/);
  s = apply(s, { type: "banSeed", player: "B", seedType: seeds[1] });
  assert.equal(s.phase, "seedPick");
  assert.throws(() => apply(s, { type: "pickSeed", player: "B", seedType: seeds[2] }), /只有先手/);
  assert.throws(() => apply(s, { type: "pickSeed", player: "A", seedType: seeds[0] }), /已经被禁/);
  s = apply(s, { type: "pickSeed", player: "A", seedType: seeds[2] });
  assert.equal(s.phase, "draft");
  assert.equal(s.display.length, 8);
  assert.equal(s.pool.length, 30 - 8);
});

test("选走的牌留在待选区原位, 不能被再次选择", () => {
  let s = toDraft({ display: ["stone_age", "rainbow", "no_nether_brick", "no_spear", "death_tax", "piglin_bounty", "melee_archer", "hard_mode"] });
  s = pick(s, "B", "rainbow");
  assert.equal(s.display[1].cardId, "rainbow");
  assert.equal(s.display[1].pickedBy, "B");
  assert.throws(() => pick(s, "A", "rainbow"), /不在待选区/);
  assert.ok(!getLegalActions(s).some((a) => a.cardId === "rainbow"));
});

test("只剩一种种子类型时, 两次禁用后自动决定(BO3 第三局)", () => {
  let s = newGame({ seedTypes: seeds.slice(0, 3) });
  s = apply(s, { type: "start", first: "A" });
  s = apply(s, { type: "banSeed", player: "A", seedType: seeds[0] });
  s = apply(s, { type: "banSeed", player: "B", seedType: seeds[1] });
  assert.equal(s.seed.chosen, seeds[2]);
  assert.equal(s.phase, "draft");
});

// ---------- 基本选卡 ----------

test("后手先选, 每次轮到最多选 1 张, 双方轮流", () => {
  let s = toDraft({ display: [...ONE_COST, "melee_archer", "hard_mode"] });
  assert.equal(s.draft.turn, "B");
  s = pick(s, "B", "stone_age");
  assert.equal(s.draft.turn, "A");
  assert.throws(() => pick(s, "B", "rainbow"), /还没轮到/);
});

test("3 个回合后选卡结束", () => {
  let s = toDraft({ display: [...ONE_COST, "melee_archer", "hard_mode"] });
  for (let i = 0; i < 3; i++) {
    s = pick(s, "B", ONE_COST[i * 2]);
    s = pick(s, "A", ONE_COST[i * 2 + 1]);
  }
  assert.equal(s.phase, "done");
  assert.equal(s.players.A.slotsUsed, 3);
  assert.equal(s.players.B.points, 0);
});

test("同一回合双方都跳过 → 立即结束; 只有一方跳过则继续", () => {
  let s = toDraft({ display: [...ONE_COST, "melee_archer", "hard_mode"] });
  let t = pass(pass(s, "B"), "A");
  assert.equal(t.phase, "done");

  t = pick(pass(s, "B"), "A", "stone_age");
  assert.equal(t.phase, "draft");
  assert.equal(t.draft.round, 2);
  assert.equal(t.draft.turn, "B");
});

test("一方无法再选时自动跳过, 另一方继续", () => {
  let s = toDraft({ display: [...ONE_COST, "melee_archer", "hard_mode"] });
  s.players.A.points = 0; // A 一张都买不起
  s = pick(s, "B", "stone_age");
  // A 被自动跳过, 直接进入第 2 回合轮到 B
  assert.equal(s.draft.round, 2);
  assert.equal(s.draft.turn, "B");
});

// ---------- 积分 ----------

test("负费卡增加积分, 积分不够不能选", () => {
  let s = toDraft({ display: ["hardcore_self", "pole_to_win", "melee_archer", ...ONE_COST.slice(0, 5)] });
  s = pick(s, "B", "hardcore_self");
  assert.equal(s.players.B.points, 5);

  s.players.A.points = 1;
  assert.throws(() => pick(s, "A", "melee_archer"), /积分不足/);
  s = pass(s, "A");
  s = pick(s, "B", "pole_to_win"); // 5 分刚好够
  assert.equal(s.players.B.points, 0);
});

// ---------- 投资未来 / 破釜沉舟 ----------

test("投资未来: 下次轮到可以选 2 张", () => {
  let s = toDraft({ display: ["invest", ...ONE_COST, "melee_archer"] });
  s = pick(s, "B", "invest");
  s = pass(s, "A");
  s = pick(s, "B", "stone_age");
  assert.equal(s.draft.turn, "B"); // 还能再选一张
  s = pick(s, "B", "rainbow");
  assert.equal(s.draft.turn, "A");
});

test("投资未来在第 3 回合被选 → 作废, 不报错", () => {
  let s = toDraft({ display: ["invest", ...ONE_COST, "melee_archer"] });
  s = pass(pick(s, "B", "stone_age"), "A"); // 第 1 回合
  s = pass(pick(s, "B", "rainbow"), "A"); // 第 2 回合
  s = pick(pass(s, "B"), "A", "invest"); // 第 3 回合
  assert.equal(s.phase, "done");
});

test("破釜沉舟: 下次轮到可以超过 3 张", () => {
  const display = ["all_in", "late_start", "hardcore_self", "short_sight", "stone_age", "rainbow", "no_spear", "death_tax"];
  let s = toDraft({ display });
  s = pass(pick(s, "B", "all_in"), "A");
  for (const id of display.slice(1)) s = pick(s, "B", id);
  assert.equal(s.players.B.slotsUsed, 8);
  assert.equal(s.players.B.points, 1); // 3 - 2 + 2 + 1 + 1 - 4
});

// ---------- 戛然而止 / Shuffle ----------

test("戛然而止禁用的牌不能选; Shuffle 后禁用失效", () => {
  let s = toDraft({ display: ["veto", "shuffle", "melee_archer", ...ONE_COST.slice(0, 5)] });
  s = pick(s, "B", "veto", { target: "melee_archer" });
  assert.throws(() => pick(s, "A", "melee_archer"), /禁用/);

  s = pick(s, "A", "shuffle");
  assert.equal(openCards(s).length, 6);
  assert.ok(openCards(s).every((e) => !e.vetoed));
  assert.equal(s.pool.length + openCards(s).length, 28);
  // 选走的牌留在原位, 标记了是谁选的
  assert.equal(s.display.length, 8);
  assert.equal(s.display[0].cardId, "veto");
  assert.equal(s.display[0].pickedBy, "B");
  assert.equal(s.display[1].pickedBy, "A");
});

test("戛然而止必须指定待选区里的目标", () => {
  const s = toDraft({ display: ["veto", ...ONE_COST, "melee_archer"] });
  assert.throws(() => pick(s, "B", "veto"), /不在待选区/);
  assert.throws(() => pick(s, "B", "veto", { target: "pole_to_win" }), /不在待选区/);
});

// ---------- 通晓万物 ----------

test("通晓万物: 占 2 个牌位, 目标费用计入", () => {
  let s = toDraft({ display: ["tutor", ...ONE_COST, "melee_archer"] });
  assert.throws(() => pick(s, "B", "tutor", { target: "hard_mode" }), /积分不足/); // 1 + 3 > 3
  const t = pick(s, "B", "tutor", { target: "no_axe" }); // 1 + 2 = 3
  assert.equal(t.players.B.slotsUsed, 2);
  assert.equal(t.players.B.points, 0);
  assert.ok(!t.pool.includes("no_axe"));

  s.players.B.slotsUsed = 2;
  assert.throws(() => pick(s, "B", "tutor", { target: "no_axe" }), /牌位已满/);
});

test("通晓万物拿到戛然而止时要连带指定目标", () => {
  const s = toDraft({ display: ["tutor", ...ONE_COST, "melee_archer"] });
  assert.throws(() => pick(s, "B", "tutor", { target: "veto" }), /不在待选区/);
  const t = pick(s, "B", "tutor", { target: "veto", targetParams: { target: "melee_archer" } });
  assert.ok(t.display.find((e) => e.cardId === "melee_archer").vetoed);
});

// ---------- std::copy ----------

test("std::copy 复制负费卡: 惩罚生效但不加分", () => {
  let s = toDraft({ display: ["hardcore_self", "std_copy", ...ONE_COST] });
  s = pick(s, "B", "hardcore_self");
  s = pick(s, "A", "std_copy", { target: uidOf(s, "B", "hardcore_self") });
  assert.equal(s.players.A.points, 1); // 3 - 2, 没有 +2
  assert.equal(s.players.A.slotsUsed, 2);
  assert.ok(s.players.A.cards.some((c) => c.cardId === "hardcore_self" && c.via === "copy"));
});

test("std::copy 复制 Shuffle 会再洗一次", () => {
  let s = toDraft({ display: ["shuffle", "std_copy", ...ONE_COST] });
  s = pick(s, "B", "shuffle");
  // Shuffle 可能把 std::copy 洗回卡池, 测试里手动把它放回待选区
  if (!s.display.some((e) => e.cardId === "std_copy")) {
    const slot = s.display.find((e) => !e.pickedBy);
    s.pool = s.pool.filter((id) => id !== "std_copy");
    s.pool.push(slot.cardId);
    slot.cardId = "std_copy";
  }
  const rngBefore = s.rng;
  s = pick(s, "A", "std_copy", { target: uidOf(s, "B", "shuffle") });
  assert.notEqual(s.rng, rngBefore);
  assert.equal(openCards(s).length, 6);
});

test("std::copy 复制对方的通晓万物: 一共占 3 个牌位", () => {
  let s = toDraft({ display: ["tutor", "std_copy", ...ONE_COST.slice(1)] });
  s = pick(s, "B", "tutor", { target: "stone_age" });
  // 复制出的通晓万物不付费, 再从卡池通晓出 0 费的投资未来
  const copyAction = { target: uidOf(s, "B", "tutor"), targetParams: { target: "invest" } };

  const blocked = structuredClone(s);
  blocked.players.A.slotsUsed = 1;
  assert.throws(() => pick(blocked, "A", "std_copy", copyAction), /牌位已满/);

  s = pick(s, "A", "std_copy", copyAction);
  assert.equal(s.players.A.slotsUsed, 3);
  assert.equal(s.players.A.points, 1); // std::copy 2 + 复制的通晓万物 0 + 投资未来 0
});

// ---------- 斗转星移 ----------

test("双方都有斗转星移时以后打出的为准; 重新 BP 清空禁用", () => {
  let s = toDraft({ first: "B", display: ["reseed", "std_copy", ...ONE_COST] }); // A 先选卡
  s = pick(s, "A", "reseed");
  s = pick(s, "B", "std_copy", { target: uidOf(s, "A", "reseed") });
  assert.equal(s.reseedBy, "B");
  s = pass(pass(s, "A"), "B");
  assert.equal(s.phase, "seedBan");
  assert.equal(s.first, "B");
  assert.equal(s.seed.bans.length, 0);

  s = apply(s, { type: "banSeed", player: "B", seedType: seeds[3] });
  s = apply(s, { type: "banSeed", player: "A", seedType: seeds[0] });
  s = apply(s, { type: "pickSeed", player: "B", seedType: seeds[1] }); // 之前被禁的现在可以选
  assert.equal(s.phase, "done");
  assert.equal(s.seed.chosen, seeds[1]);
});

// ---------- 净化 ----------

test("净化: 只能净化对方作用于自己的卡; 没有目标时不能选", () => {
  let s = toDraft({ display: ["cleanse", "piglin_bounty", ...ONE_COST.slice(0, 5), "melee_archer"] });
  assert.throws(() => pick(s, "B", "cleanse", { target: 999 }), /不是对方/);
  assert.ok(!getLegalActions(s).some((a) => a.cardId === "cleanse"));

  s = pick(s, "B", "piglin_bounty");
  assert.throws(() => pick(s, "A", "cleanse", { target: uidOf(s, "B", "piglin_bounty") }), /不能被净化/);
  s = pass(s, "A");
  s = pick(s, "B", "stone_age");
  s = pick(s, "A", "cleanse", { target: uidOf(s, "B", "stone_age") });
  assert.ok(s.players.B.cards.find((c) => c.cardId === "stone_age").cancelled);
});

// ---------- 引擎性质 ----------

test("apply 不修改传入的状态", () => {
  const s = toDraft();
  const snapshot = structuredClone(s);
  apply(s, getLegalActions(s)[1]);
  assert.deepEqual(s, snapshot);
});

test("同一个种子 + 同一份日志 → 结果完全一样", () => {
  const fullLog = [];
  let s = newGame({ rngSeed: 42 });
  while (s.phase !== "done") {
    const action = getLegalActions(s).at(-1);
    fullLog.push(action);
    s = apply(s, action);
  }
  assert.deepEqual(replay(newGame({ rngSeed: 42 }), fullLog), s);
});

test("getLegalActions 列出的操作都能成功执行", () => {
  const s = toDraft({ display: ["tutor", "std_copy", "veto", "shuffle", "cleanse", "invest", "all_in", "reseed"] });
  for (const action of getLegalActions(s)) apply(s, action);
});
