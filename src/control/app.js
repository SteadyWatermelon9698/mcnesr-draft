// 主持人控制面板
//
// 结构: session = { init, log }  →  state = replay(初始状态, log)  →  render()
// - init: 开局设置(随机种子、积分、待选区张数、选手名字)
// - log:  所有已执行的操作。撤销 = 删掉最后一条再重放
// session 存在 localStorage 里, 刷新页面不会丢; 同时通过 BroadcastChannel 广播, 以后的 OBS 展示页可以直接接收。

import { createInitialState, apply, replay, getLegalActions, EngineError, other } from "../engine/index.js";

const STORAGE_KEY = "mcnesr-draft/session";
const channel = "BroadcastChannel" in window ? new BroadcastChannel("mcnesr-draft") : null;

const PHASE_LABEL = {
  setup: "准备",
  seedBan: "禁用种子",
  seedPick: "选择种子",
  draft: "选卡",
  done: "BP 结束",
};
const VIA_LABEL = { pick: "", tutor: "通晓", copy: "复制" };

let CARDS = [];
let SEEDS = [];
let session = null;
let state = null;

const $app = document.getElementById("app");
const $modal = document.getElementById("modal");
const $toast = document.getElementById("toast");

// ---------------- 数据与会话 ----------------

async function loadData() {
  const [cards, seeds] = await Promise.all([
    fetch("../../data/cards.json").then((r) => r.json()),
    fetch("../../data/seeds.json").then((r) => r.json()),
  ]);
  CARDS = cards;
  SEEDS = seeds;
}

function initialState(init) {
  return createInitialState({ cards: CARDS, seedTypes: SEEDS, rngSeed: init.rngSeed, config: init.config });
}

function rebuild() {
  state = replay(initialState(session.init), session.log);
}

function save() {
  try {
    if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 某些环境没有 localStorage, 忽略即可
  }
  channel?.postMessage({ session, state });
}

function restore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    session = JSON.parse(raw);
    rebuild();
    return true;
  } catch (e) {
    console.error(e);
    session = null;
    toast("上次的记录无法恢复(可能 cards.json 改过了), 请重新开始");
    return false;
  }
}

// 执行一个操作
function dispatch(action) {
  try {
    const next = apply(state, action);
    session.log.push(action);
    state = next;
    save();
    render();
  } catch (e) {
    if (e instanceof EngineError) toast(e.message);
    else {
      console.error(e);
      toast("程序错误: " + e.message);
    }
  }
}

function undo() {
  if (!session?.log.length) return;
  session.log.pop();
  // 至少保留 start 之前的状态; 如果撤销到了最开始, 回到准备页
  if (session.log.length === 0) {
    session = null;
    state = null;
  } else {
    rebuild();
  }
  save();
  render();
}

function newGame() {
  if (session && !confirm("确定要放弃当前这局, 重新开始吗?")) return;
  session = null;
  state = null;
  save();
  render();
}

// ---------------- 工具函数 ----------------

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const nameOf = (player) => {
  const n = session?.init.names?.[player];
  return n ? `${player} · ${esc(n)}` : player;
};

const cardName = (id) => state.cards[id]?.name ?? id;

function toast(msg) {
  $toast.textContent = msg;
  $toast.classList.remove("hidden");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $toast.classList.add("hidden"), 2600);
}

// 把选卡的 params 翻译成人话, 用在目标选择弹窗里
function describeParams(player, cardId, params) {
  if (!params) return cardName(cardId);
  const opp = other(player);
  const instName = (owner, uid) => {
    const inst = state.players[owner].cards.find((c) => c.uid === uid);
    return inst ? cardName(inst.cardId) : `#${uid}`;
  };
  const nested = (id, tp) => (tp ? ` → ${describeParams(player, id, tp)}` : "");

  switch (cardId) {
    case "veto":
      return `禁用「${cardName(params.target)}」`;
    case "cleanse":
      return `净化对方的「${instName(opp, params.target)}」`;
    case "tutor":
      return `从卡池拿「${cardName(params.target)}」(${state.cards[params.target].cost} 分)${nested(params.target, params.targetParams)}`;
    case "std_copy": {
      const inst = state.players[opp].cards.find((c) => c.uid === params.target);
      return `复制对方的「${cardName(inst.cardId)}」${nested(inst.cardId, params.targetParams)}`;
    }
    default:
      return cardName(cardId);
  }
}

function downloadJSON(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

// BP 结束后交给计时 / 算分模块的结果
function buildSummary() {
  const players = {};
  for (const p of ["A", "B"]) {
    players[p] = {
      name: session.init.names?.[p] || p,
      pointsLeft: state.players[p].points,
      cards: state.players[p].cards
        .filter((c) => !c.cancelled)
        .map((c) => ({ id: c.cardId, name: cardName(c.cardId), via: c.via })),
      cancelled: state.players[p].cards.filter((c) => c.cancelled).map((c) => cardName(c.cardId)),
    };
  }
  return { rngSeed: session.init.rngSeed, seed: state.seed.chosen, first: state.first, players };
}

// ---------------- 渲染 ----------------

function render() {
  closeModal();
  if (!session) return renderSetup();

  const legal = getLegalActions(state);
  $app.innerHTML = `
    ${renderTopbar()}
    ${renderSeeds(legal)}
    ${state.phase === "done" ? renderSummary() : ""}
    <div class="board">
      ${renderPlayer("A")}
      ${renderDisplay(legal)}
      ${renderPlayer("B")}
    </div>
  `;
  bindBoard(legal);
}

function renderSetup() {
  const defaultSeed = "mcnesr-" + Date.now().toString(36);
  $app.innerHTML = `
    <div class="setup panel">
      <h1>新的一局</h1>
      <div class="row"><label>选手 A</label><input id="nameA" placeholder="名字(可选)" /></div>
      <div class="row"><label>选手 B</label><input id="nameB" placeholder="名字(可选)" /></div>
      <div class="row"><label>先手</label>
        <select id="first">
          <option value="">随机抽签</option>
          <option value="A">A(已线下抽签)</option>
          <option value="B">B(已线下抽签)</option>
        </select>
      </div>
      <div class="row"><label>赛制</label>
        <select id="mode">
          <option value="bo1">BO1(每人 3 分, 待选区 8 张)</option>
          <option value="bo3">BO3 小局(手动填剩余积分, 待选区 10 张)</option>
        </select>
      </div>
      <div class="row bo3 hidden"><label>A 剩余积分</label><input id="ptsA" type="number" value="12" /></div>
      <div class="row bo3 hidden"><label>B 剩余积分</label><input id="ptsB" type="number" value="12" /></div>
      <div class="row"><label>随机种子</label><input id="rngSeed" value="${defaultSeed}" /></div>
      <div class="hint">赛前公布这个种子, 赛后公布操作日志, 任何人都能重放验证。</div>
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:16px">
        <label style="width:auto"><button id="importBtn">导入日志</button></label>
        <button id="startBtn" class="primary">开始</button>
      </div>
      <input id="importFile" type="file" accept="application/json" class="hidden" />
    </div>
  `;

  const $mode = document.getElementById("mode");
  $mode.onchange = () =>
    document.querySelectorAll(".bo3").forEach((el) => el.classList.toggle("hidden", $mode.value !== "bo3"));

  document.getElementById("startBtn").onclick = () => {
    const bo3 = $mode.value === "bo3";
    const config = bo3
      ? {
          startPoints: { A: Number(document.getElementById("ptsA").value), B: Number(document.getElementById("ptsB").value) },
          displaySize: 10,
        }
      : { startPoints: 3, displaySize: 8 };
    session = {
      init: {
        rngSeed: document.getElementById("rngSeed").value.trim() || defaultSeed,
        config,
        names: { A: document.getElementById("nameA").value.trim(), B: document.getElementById("nameB").value.trim() },
      },
      log: [],
    };
    state = initialState(session.init);
    const first = document.getElementById("first").value;
    dispatch(first ? { type: "start", first } : { type: "start" });
  };

  const $file = document.getElementById("importFile");
  document.getElementById("importBtn").onclick = () => $file.click();
  $file.onchange = async () => {
    try {
      session = JSON.parse(await $file.files[0].text());
      rebuild();
      save();
      render();
    } catch (e) {
      session = null;
      toast("导入失败: " + e.message);
    }
  };
}

function renderTopbar() {
  const d = state.draft;
  let status = "";
  if (state.phase === "draft") {
    const left = d.unlimited ? "不限张数(破釜沉舟)" : `还能选 ${d.picksLeft} 张`;
    status = `第 ${d.round} 回合 · 轮到 <b>${nameOf(d.turn)}</b> · ${left}`;
  } else if (state.phase === "seedBan") {
    const who = state.seed.bans.length === 0 ? state.first : other(state.first);
    status = `轮到 <b>${nameOf(who)}</b> 禁用${state.reseeding ? "(斗转星移重新 BP)" : ""}`;
  } else if (state.phase === "seedPick") {
    status = `轮到 <b>${nameOf(state.first)}</b> 选择种子`;
  }
  return `
    <div class="topbar">
      <span class="phase">${PHASE_LABEL[state.phase]}</span>
      <span class="status">${status}</span>
      <span class="spacer"></span>
      <span class="rngseed">先手 ${nameOf(state.first)} · 种子 ${esc(session.init.rngSeed)}</span>
      <button id="undoBtn" title="Ctrl+Z" ${session.log.length ? "" : "disabled"}>撤销</button>
      <button id="exportBtn">导出日志</button>
      <button id="newBtn" class="danger">新的一局</button>
    </div>
  `;
}

function renderSeeds(legal) {
  const banBy = Object.fromEntries(state.seed.bans.map((b) => [b.type, b.player]));
  const chips = state.seed.types
    .map((t) => {
      const cls = state.seed.chosen === t ? "chosen" : banBy[t] ? "banned" : "";
      const who = banBy[t] ? `<span class="who">${banBy[t]} 禁</span>` : state.seed.chosen === t ? `<span class="who">已选</span>` : "";
      return `<span class="seed ${cls}">${esc(t)}${who}</span>`;
    })
    .join("");

  const seedActions = legal.filter((a) => a.type === "banSeed" || a.type === "pickSeed");
  const buttons = seedActions
    .map(
      (a, i) =>
        `<button data-seed-action="${i}">${a.type === "banSeed" ? "禁用" : "选择"}「${esc(a.seedType)}」</button>`,
    )
    .join("");

  return `
    <div class="panel">
      <h2>种子</h2>
      <div class="seeds">${chips}</div>
      ${buttons ? `<div class="seed-actions">${buttons}</div>` : ""}
    </div>
  `;
}

function renderPlayer(p) {
  const pl = state.players[p];
  const active = state.phase === "draft" && state.draft.turn === p;
  const flags = [];
  const drafting = state.phase === "draft";
  if (drafting && pl.extraNextTurn) flags.push(`<span class="tag warn">下回合 +${pl.extraNextTurn} 张</span>`);
  if (drafting && pl.unlimitedNextTurn) flags.push(`<span class="tag warn">下回合不限张数</span>`);
  if (state.reseedBy === p) flags.push(`<span class="tag warn">持有斗转星移</span>`);
  if (state.first === p) flags.push(`<span class="tag">先手</span>`);

  const owned = pl.cards.length
    ? `<ul class="owned">${pl.cards
        .map((c) => {
          const card = state.cards[c.cardId];
          const meta = [VIA_LABEL[c.via], c.cancelled ? "已被净化" : ""].filter(Boolean).join(" · ");
          return `<li class="${c.cancelled ? "cancelled" : ""}" style="--cat:var(--c-${card.category})">
            <div><b>${esc(card.name)}</b> <span class="meta">${card.cost} 分</span></div>
            ${meta ? `<div class="meta">${meta}</div>` : ""}
          </li>`;
        })
        .join("")}</ul>`
    : `<div class="empty">还没有卡</div>`;

  return `
    <div class="panel player ${active ? "active" : ""}">
      <h2>${nameOf(p)}</h2>
      <div class="stats">
        <span class="stat">积分 <b>${pl.points}</b></span>
        <span class="stat">牌位 <b>${pl.slotsUsed}</b>/${state.config.maxSlots}</span>
      </div>
      ${flags.length ? `<div class="flags">${flags.join("")}</div>` : ""}
      ${owned}
    </div>
  `;
}

function renderCard(entry, isLegal) {
  const c = state.cards[entry.cardId];
  const cls = ["card", isLegal ? "legal" : "", entry.vetoed ? "vetoed" : ""].join(" ");
  return `
    <div class="${cls}" data-card="${esc(c.id)}" style="--cat:var(--c-${c.category})">
      <div class="card-head"><span>#${c.display}</span><span class="card-cost ${c.cost < 0 ? "neg" : ""}">${c.cost} 分</span></div>
      <div class="card-name">${esc(c.name)}</div>
      <div class="card-desc">${esc(c.desc)}</div>
    </div>
  `;
}

function renderDisplay(legal) {
  const pickable = new Set(legal.filter((a) => a.type === "pickCard").map((a) => a.cardId));
  const canPass = legal.some((a) => a.type === "pass");
  const cards = state.display.length
    ? `<div class="cards">${state.display.map((e) => renderCard(e, pickable.has(e.cardId))).join("")}</div>`
    : `<div class="empty">${state.phase === "setup" || state.phase.startsWith("seed") && !state.reseeding ? "选完种子后抽出待选区" : "待选区没有牌了"}</div>`;

  const pool = [...state.pool]
    .map((id) => state.cards[id])
    .sort((a, b) => a.display - b.display)
    .map((c) => `<li>#${c.display} ${esc(c.name)}(${c.cost})</li>`)
    .join("");

  return `
    <div class="panel">
      <div class="display-head">
        <h2>待选区</h2>
        <span class="spacer"></span>
        ${canPass ? `<button id="passBtn">跳过(${nameOf(state.draft.turn)})</button>` : ""}
      </div>
      ${cards}
      <details class="pool">
        <summary>卡池剩余 ${state.pool.length} 张</summary>
        <ul>${pool}</ul>
      </details>
    </div>
  `;
}

function renderSummary() {
  const summary = buildSummary();
  return `
    <div class="panel summary" style="margin-top:14px">
      <h2>BP 结果</h2>
      <p>种子类型: <b>${esc(summary.seed)}</b></p>
      <button id="copySummary">复制结果 JSON</button>
      <details>
        <summary>查看 JSON</summary>
        <pre>${esc(JSON.stringify(summary, null, 2))}</pre>
      </details>
    </div>
  `;
}

// ---------------- 交互 ----------------

function bindBoard(legal) {
  document.getElementById("undoBtn").onclick = undo;
  document.getElementById("newBtn").onclick = newGame;
  document.getElementById("exportBtn").onclick = () =>
    downloadJSON(`mcnesr-log-${session.init.rngSeed}.json`, session);

  const seedActions = legal.filter((a) => a.type === "banSeed" || a.type === "pickSeed");
  document.querySelectorAll("[data-seed-action]").forEach((btn) => {
    btn.onclick = () => dispatch(seedActions[Number(btn.dataset.seedAction)]);
  });

  const passBtn = document.getElementById("passBtn");
  if (passBtn) passBtn.onclick = () => dispatch(legal.find((a) => a.type === "pass"));

  document.querySelectorAll(".card.legal").forEach((el) => {
    el.onclick = () => onCardClick(el.dataset.card, legal);
  });

  const copyBtn = document.getElementById("copySummary");
  if (copyBtn) {
    copyBtn.onclick = async () => {
      await navigator.clipboard.writeText(JSON.stringify(buildSummary(), null, 2));
      copyBtn.textContent = "已复制";
    };
  }
}

function onCardClick(cardId, legal) {
  const options = legal.filter((a) => a.type === "pickCard" && a.cardId === cardId);
  if (options.length === 0) return;
  // 不需要目标的卡直接选
  if (options.length === 1 && options[0].params === undefined) return dispatch(options[0]);
  // 需要目标的卡: 弹窗让主持人选
  openModal(cardId, options);
}

function openModal(cardId, options) {
  const card = state.cards[cardId];
  $modal.innerHTML = `
    <div class="box panel">
      <h2>${esc(card.name)}: 选择目标</h2>
      <div class="card-desc">${esc(card.desc)}</div>
      <div class="options">
        ${options.map((a, i) => `<button data-opt="${i}">${esc(describeParams(a.player, cardId, a.params))}</button>`).join("")}
      </div>
      <button id="modalCancel">取消</button>
    </div>
  `;
  $modal.classList.remove("hidden");
  $modal.querySelectorAll("[data-opt]").forEach((btn) => {
    btn.onclick = () => dispatch(options[Number(btn.dataset.opt)]);
  });
  document.getElementById("modalCancel").onclick = closeModal;
}

function closeModal() {
  $modal.classList.add("hidden");
  $modal.innerHTML = "";
}

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "z" && session) {
    e.preventDefault();
    undo();
  }
  if (e.key === "Escape") closeModal();
});

// ---------------- 启动 ----------------

await loadData();
restore();
render();
