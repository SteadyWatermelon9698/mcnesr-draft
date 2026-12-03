// 列出当前所有合法操作。界面用它决定哪些按钮能点, 模拟器用它随机挑操作。

import { other } from "./state.js";
import { candidatePicks, tryPick } from "./draft.js";

export function getLegalActions(st) {
  switch (st.phase) {
    case "setup":
      return [{ type: "start" }];

    case "seedBan": {
      const player = st.seed.bans.length === 0 ? st.first : other(st.first);
      return availableSeeds(st).map((type) => ({ type: "banSeed", player, seedType: type }));
    }

    case "seedPick":
      return availableSeeds(st).map((type) => ({ type: "pickSeed", player: st.first, seedType: type }));

    case "draft": {
      const d = st.draft;
      const player = d.turn;
      const actions = [{ type: "pass", player }];
      if (d.unlimited || d.picksLeft > 0) {
        for (const c of candidatePicks(st, player)) {
          if (tryPick(st, player, c.cardId, c.params, d.unlimited)) {
            actions.push({ type: "pickCard", player, cardId: c.cardId, params: c.params });
          }
        }
      }
      return actions;
    }

    default:
      return [];
  }
}

function availableSeeds(st) {
  const banned = new Set(st.seed.bans.map((b) => b.type));
  return st.seed.types.filter((t) => !banned.has(t));
}
