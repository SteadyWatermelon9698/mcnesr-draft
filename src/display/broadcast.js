// 导播画面: 上方标题, 左右两个选手画面框, 下方选手名字、受到的限制、已选卡牌。

import { subscribe } from "../shared/live.js";
import { CATEGORY, ROLE, PLAYER_COLOR, esc, playerName, keyLine, effectsOn, fitStage, params } from "../shared/view.js";
import { EVENT_NAME, wordmarkHTML } from "../shared/brand.js";

const $stage = document.getElementById("stage");
fitStage($stage);
const placeholder = params.get("placeholder") === "1";

// 选手画面框默认 944x531(16:9, 左右并排时能放下的最大尺寸)。
// 想要更大的框, 可以用 ?camh=600 之类把框加高, 再在 OBS 里把游戏画面左右裁掉一点。
const camH = Math.min(860, Math.max(360, Number(params.get("camh")) || 531));
$stage.style.setProperty("--cam-h", `${camH}px`);

function effectRow(e) {
  const cat = CATEGORY[e.card.category];
  const key = keyLine(e.card);
  return `
    <div class="effect" style="--cat:${cat.color}">
      <div class="head">
        <span class="ename">${esc(e.card.name)}</span>
        ${key ? `<span class="ekey">${esc(key)}</span>` : ""}
        <span class="efrom">${e.from}</span>
      </div>
      <div class="edesc">${esc(e.card.short ?? e.card.desc)}</div>
    </div>`;
}

function panel(snap, p) {
  const st = snap.state;
  const { restrictions, buffs } = effectsOn(st, p);
  const effects = [...restrictions, ...buffs];
  const picked = st.players[p].cards
    .map((c) => {
      const card = st.cards[c.cardId];
      return `<span class="chip ${c.cancelled ? "cancelled" : ""}" style="--cat:${CATEGORY[card.category].color}">${esc(card.name)}</span>`;
    })
    .join("");
  const wins = snap.series ? `<span class="wins">已胜 ${snap.series.wins[p]} 局</span>` : "";

  return `
    <div class="bc-panel ${p}" style="--pc:${PLAYER_COLOR[p]}">
      <div class="who">
        <span class="name">${esc(playerName(snap, p))}</span>
        ${snap.names?.[p] ? `<span class="role">${ROLE[p]}</span>` : ""}
        ${wins}
      </div>
      <h3>本局生效的卡牌</h3>
      ${effects.length ? `<div class="effects">${effects.map(effectRow).join("")}</div>` : `<div class="none">没有限制</div>`}
      <h3>已选卡牌</h3>
      <div class="chips">${picked || `<span class="none">无</span>`}</div>
    </div>`;
}

function render(snap) {
  const st = snap.state;
  const title = params.get("title") || snap.title || EVENT_NAME;
  const sr = snap.series;
  const score = sr
    ? `<span class="bc-score">BO3 第 ${sr.game} 局 <b class="A">${sr.wins.A}</b>:<b class="B">${sr.wins.B}</b></span>`
    : "";
  const seed = st.seed.chosen ? `<span class="bc-meta">种子 <b>${esc(st.seed.chosen)}</b></span>` : "";

  $stage.innerHTML = `
    <div class="bc-top">
      ${wordmarkHTML(esc(title), "")}
      ${score}
      ${seed}
    </div>
    ${["A", "B"]
      .map(
        (p) => `<div class="cam ${p} ${placeholder ? "placeholder" : ""}" style="--pc:${PLAYER_COLOR[p]}">
          <span class="cam-label">${esc(playerName(snap, p))}</span>
        </div>`,
      )
      .join("")}
    ${panel(snap, "A")}
    ${panel(snap, "B")}
  `;
}

subscribe(render);
