import fs from "node:fs";
import { createInitialState, apply } from "../src/engine/index.js";

export const cards = JSON.parse(fs.readFileSync(new URL("../data/cards.json", import.meta.url), "utf8"));
export const seeds = JSON.parse(fs.readFileSync(new URL("../data/seeds.json", import.meta.url), "utf8"));

export function newGame(opts = {}) {
  return createInitialState({ cards, seedTypes: seeds, ...opts });
}

/**
 * 快速走完种子 BP, 进入选卡阶段。
 * display: 指定待选区的卡(测试需要可控的待选区), 其余卡放回卡池
 * first: 先手(默认 A, 所以 B 先选卡)
 */
export function toDraft({ display, first = "A", rngSeed = 1, config } = {}) {
  let s = newGame({ rngSeed, config });
  s = apply(s, { type: "start", first });
  const sec = first === "A" ? "B" : "A";
  s = apply(s, { type: "banSeed", player: first, seedType: seeds[0] });
  s = apply(s, { type: "banSeed", player: sec, seedType: seeds[1] });
  s = apply(s, { type: "pickSeed", player: first, seedType: seeds[2] });
  if (display) {
    s.display = display.map((cardId) => ({ cardId, vetoed: false, pickedBy: null }));
    s.pool = cards.map((c) => c.id).filter((id) => !display.includes(id));
  }
  return s;
}

export const pick = (s, player, cardId, params) => apply(s, { type: "pickCard", player, cardId, params });
export const pass = (s, player) => apply(s, { type: "pass", player });
export const openCards = (s) => s.display.filter((e) => !e.pickedBy);
export const uidOf = (s, player, cardId) => s.players[player].cards.find((c) => c.cardId === cardId).uid;
