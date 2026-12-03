// 展示画面共用的小工具: 名字、颜色、卡牌类别、限制计算、缩放。

export const PLAYER_COLOR = { A: "#4da3ff", B: "#ff9f43" };
export const ROLE = { A: "选手一", B: "选手二" };

export const CATEGORY = {
  penalty_ban: { label: "禁用", color: "#ff5c5c" },
  setting: { label: "设置", color: "#f08a4c" },
  time_mod: { label: "计时", color: "#ffb83d" },
  negative: { label: "负费", color: "#4fd18b" },
  win_condition: { label: "胜负", color: "#c18cff" },
  counter: { label: "反制", color: "#5ad1d1" },
  draft_mod: { label: "选卡", color: "#5aa9ff" },
  instant: { label: "即时", color: "#8c9bff" },
  seed: { label: "选种", color: "#d9d9d9" },
};

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const other = (p) => (p === "A" ? "B" : "A");

// "瓜瓜", 没填名字时用 "选手一"
export function playerName(snap, p) {
  return snap.names?.[p] || ROLE[p];
}

// 卡牌目标的显示文字
export function targetLabel(card) {
  return card.target === "self" ? "自己" : "对方";
}

// 罚时类卡的关键数字, 比如 "+60s / 次"; 没有就返回 ""
export function keyLine(card) {
  if (card.category === "penalty_ban" && card.penalty) return `+${card.penalty}s / 次`;
  if (card.id === "death_tax") return "+60s / 次死亡";
  if (card.id === "piglin_bounty") return "−10s / 只";
  if (card.id === "plus_ten_percent") return "+10%";
  if (card.id === "late_start") return "+90s";
  return "";
}

const IN_GAME_ON_OPPONENT = new Set(["penalty_ban", "setting", "time_mod"]);

// 比赛中真正作用于玩家 p 的卡: 对手施加的限制 + 自己选的负费惩罚 + 自己的比赛内增益
export function effectsOn(state, p) {
  const opp = other(p);
  const live = (c) => !c.cancelled;
  const card = (inst) => state.cards[inst.cardId];

  const restrictions = [
    ...state.players[opp].cards
      .filter(live)
      .filter((i) => card(i).target === "opponent" && IN_GAME_ON_OPPONENT.has(card(i).category))
      .map((i) => ({ card: card(i), from: "对手" })),
    ...state.players[p].cards
      .filter(live)
      .filter((i) => card(i).category === "negative")
      .map((i) => ({ card: card(i), from: "自选" })),
  ];
  const buffs = state.players[p].cards
    .filter(live)
    .filter((i) => card(i).target === "self" && ["time_mod", "win_condition"].includes(card(i).category))
    .map((i) => ({ card: card(i), from: "增益" }));
  return { restrictions, buffs };
}

// 牌位上限显示: 破釜沉舟生效的那次轮到显示 ∞
export function slotCap(state, p) {
  const active = state.phase === "draft" && state.draft.turn === p && state.draft.unlimited;
  return active ? "∞" : state.config.maxSlots;
}

// 把 1920x1080 的舞台等比缩放到窗口大小(OBS 里设成 1920x1080 就是原尺寸)
export function fitStage(stage) {
  const fit = () => {
    const s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    stage.style.transform = `scale(${s})`;
  };
  window.addEventListener("resize", fit);
  fit();
}

// 读取网址参数, 比如 ?view=draft&bg=transparent
export const params = new URLSearchParams(location.search);
