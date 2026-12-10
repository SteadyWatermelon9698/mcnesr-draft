// 主持人控制面板
//
// 结构: session = { init, log }  →  state = replay(初始状态, log)  →  render()
// - init: 开局设置(随机种子、积分、待选区张数、选手名字)
// - log:  所有已执行的操作。撤销 = 删掉最后一条再重放
// - series: BO3 时的系列赛信息(比分、每局记录); BO1 时为 null
// session 存在 localStorage 里, 刷新页面不会丢; 同时通过 BroadcastChannel 广播, 以后的 OBS 展示页可以直接接收。

import { createInitialState, apply, replay, getLegalActions, EngineError, other } from "../engine/index.js";
import { publish } from "../shared/live.js";

const STORAGE_KEY = "mcnesr-draft/session";
let synced = null; // 服务器是否收到了最新状态(null = 还没试过)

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
  return createInitialState({
    cards: CARDS,
    seedTypes: init.seedTypes ?? SEEDS, // BO3 后几局会去掉已经玩过的种子
    rngSeed: init.rngSeed,
    config: init.config,
  });
}

function rebuild() {
  state = replay(initialState(session.init), session.log);
}

function save() {
  // 回到种子 BP(比如撤销)时, 下次选完种子仍然先停在种子结果画面
  if (session && state && ["setup", "seedBan", "seedPick"].includes(state.phase) && !state.reseeding) {
    session.draftShown = false;
  }
  try {
    if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 某些环境没有 localStorage, 忽略即可
  }
  if (session && state) {
    publish(snapshot()).then((ok) => {
      if (ok !== synced) {
        synced = ok;
        const el = document.getElementById("syncStatus");
        if (el) el.outerHTML = syncBadge();
      }
    });
  }
}

// 发给大屏和导播画面的快照
function snapshot() {
  const sr = session.series;
  return {
    v: 1,
    title: session.init.title || "末地尖塔杯",
    names: session.init.names ?? {},
    scene: session.scene ?? "auto",
    draftShown: Boolean(session.draftShown),
    allSeeds: SEEDS,
    series: sr
      ? { game: sr.game, wins: sr.wins, over: sr.over, history: sr.history.map((h) => ({ game: h.game, seed: h.seed, winner: h.winner })) }
      : null,
    state,
    updatedAt: Date.now(),
  };
}

function syncBadge() {
  if (synced === true) return `<span id="syncStatus" class="sync ok" title="OBS 画面会实时更新">大屏已同步</span>`;
  if (synced === false)
    return `<span id="syncStatus" class="sync off" title="没有连上 npm start 启动的服务器, 只有同一个浏览器里的大屏能更新">大屏未连接服务器</span>`;
  return `<span id="syncStatus" class="sync">……</span>`;
}

function setScene(scene) {
  session.scene = scene;
  save();
  render();
}

function showDraft() {
  session.draftShown = true;
  save();
  render();
}

// 选完种子后的提示条: 大屏还停在种子结果, 点按钮再切到选卡
function renderRevealBar() {
  if ((session.scene ?? "auto") !== "auto" || session.draftShown) return "";
  if (!["draft", "done"].includes(state.phase)) return "";
  return `
    <div class="panel reveal-bar">
      <span>本局种子已确定:<b>${esc(state.seed.chosen ?? "")}</b>。大屏正在展示种子结果。</span>
      <button id="revealBtn" class="primary">切到选卡 BP 画面 (Enter)</button>
    </div>`;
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
  const sr = session.series;
  if (sr?.over) return toast("系列赛已结束, 不能撤销");
  if (sr && sr.game > 1 && session.log.length <= 1) return toast("不能撤销到上一局");
  if (sr) sr.currentWinner = null;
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
// 某一局 BP 结束时双方的卡
function playersSummary(st) {
  const players = {};
  for (const p of ["A", "B"]) {
    players[p] = {
      name: session.init.names?.[p] || p,
      pointsLeft: st.players[p].points,
      cards: st.players[p].cards
        .filter((c) => !c.cancelled)
        .map((c) => ({ id: c.cardId, name: st.cards[c.cardId].name, via: c.via })),
      cancelled: st.players[p].cards.filter((c) => c.cancelled).map((c) => st.cards[c.cardId].name),
    };
  }
  return players;
}

function buildSummary() {
  const current = {
    rngSeed: session.init.rngSeed,
    seed: state.seed.chosen,
    first: state.first,
    players: playersSummary(state),
  };
  const sr = session.series;
  if (!sr) return current;

  // BO3: 已结束的每一局都从日志重放, 得到完整的 BP 结果
  const games = sr.history.map((h) => {
    const st = replay(initialState(h.init), h.log);
    return {
      game: h.game,
      rngSeed: h.init.rngSeed,
      seed: st.seed.chosen,
      first: h.first,
      winner: h.winner,
      times: h.times,
      players: playersSummary(st),
    };
  });
  // 系列赛还没结束时, 把当前这一局也加上
  if (!sr.over) games.push({ game: sr.game, ...current, winner: sr.currentWinner, times: sr.currentTimes });

  return { series: { wins: sr.wins, over: sr.over, games } };
}

// ---------------- 渲染 ----------------

function render() {
  closeModal();
  if (!session) return renderSetup();

  const legal = getLegalActions(state);
  $app.innerHTML = `
    ${renderTopbar()}
    ${renderRevealBar()}
    ${session.series ? renderScoreboard() : ""}
    ${renderSeeds(legal)}
    ${state.phase === "done" && session.series ? renderSeries() : ""}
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
      <div class="row"><label>比赛名称</label><input id="title" value="末地尖塔杯" /></div>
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
          <option value="bo3">BO3(三局共享总积分, 待选区 10 张)</option>
        </select>
      </div>
      <div class="row bo3 hidden"><label>总积分</label><input id="ptsTotal" type="number" value="12" /></div>
      <div class="hint bo3 hidden">每局结束后自动用剩余积分开始下一局。第一局先手按上面的设置。</div>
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
    const rngSeed = document.getElementById("rngSeed").value.trim() || defaultSeed;
    const total = Number(document.getElementById("ptsTotal").value) || 12;
    const config = bo3 ? { startPoints: total, displaySize: 10 } : { startPoints: 3, displaySize: 8 };
    session = {
      init: {
        rngSeed: bo3 ? `${rngSeed}-g1` : rngSeed,
        config,
        names: { A: document.getElementById("nameA").value.trim(), B: document.getElementById("nameB").value.trim() },
        title: document.getElementById("title").value.trim(),
      },
      log: [],
      series: bo3
        ? {
            baseSeed: rngSeed,
            total,
            game: 1,
            wins: { A: 0, B: 0 },
            history: [],
            currentWinner: null,
            currentTimes: { A: "", B: "" },
            over: false,
          }
        : null,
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
      ${seriesBadge()}
      <span class="rngseed">先手 ${nameOf(state.first)} · 种子 ${esc(session.init.rngSeed)}</span>
      <button id="undoBtn" title="Ctrl+Z" ${session.log.length && !session.series?.over ? "" : "disabled"}>撤销</button>
      <button id="exportBtn">导出日志</button>
      <button id="newBtn" class="danger">新的一局</button>
    </div>
    ${renderSceneBar()}
  `;
}

// 大屏画面切换: 自动 / 标题 / 种子 BP / 选卡 BP
function renderSceneBar() {
  const scene = session.scene ?? "auto";
  const btn = (value, label) =>
    `<button data-scene="${value}" class="${scene === value ? "primary" : ""}">${label}</button>`;
  return `
    <div class="scenebar">
      <span class="muted">大屏画面</span>
      ${btn("auto", "自动")}
      ${btn("title", "标题")}
      ${btn("seed", "种子 BP")}
      ${btn("draft", "选卡 BP")}
      <span class="spacer"></span>
      ${syncBadge()}
      <a href="../display/" target="_blank">打开 BP 大屏</a>
      <a href="../display/broadcast.html?placeholder=1" target="_blank">打开导播画面</a>
    </div>`;
}

function renderSeeds(legal) {
  const banned = state.seed.bans;
  const bannedSet = new Set(banned.map((b) => b.type));
  const actionByType = Object.fromEntries(
    legal.filter((a) => a.type === "banSeed" || a.type === "pickSeed").map((a) => [a.seedType, a]),
  );
  const verb = state.phase === "seedBan" ? "禁用" : state.phase === "seedPick" ? "选择" : "";

  // 可选的种子: 轮到 BP 时直接做成按钮, 点一下就禁用 / 选择
  const available = state.seed.types
    .filter((t) => !bannedSet.has(t))
    .map((t) => {
      if (state.seed.chosen === t) return `<span class="seed chosen">${esc(t)}<span class="who">已选</span></span>`;
      if (actionByType[t]) {
        return `<button class="seed seed-btn ${verb === "禁用" ? "ban" : "pick"}" data-seed="${esc(t)}">${esc(t)}</button>`;
      }
      return `<span class="seed">${esc(t)}</span>`;
    })
    .join("");

  const bannedChips = banned.length
    ? banned.map((b) => `<span class="seed banned">${esc(b.type)}<span class="who">${nameOf(b.player)} 禁</span></span>`).join("")
    : `<span class="empty">还没有</span>`;

  const hint = verb ? `<span class="seed-hint">点击要${verb}的种子</span>` : "";
  const played = session.series?.history.map((h) => h) ?? [];
  const playedRow = played.length
    ? `<div class="seed-row">
        <h3>前几局已玩过(不能再选)</h3>
        <div class="seeds">${played
          .map((h) => `<span class="seed banned">${esc(h.seed)}<span class="who">第 ${h.game} 局</span></span>`)
          .join("")}</div>
      </div>`
    : "";

  return `
    <div class="panel">
      <div class="seed-row">
        <h3>${state.seed.chosen ? "种子" : "可选种子"} ${hint}</h3>
        <div class="seeds">${available}</div>
      </div>
      <div class="seed-row">
        <h3>已禁用</h3>
        <div class="seeds">${bannedChips}</div>
      </div>
      ${playedRow}
    </div>
  `;
}

function renderPlayer(p) {
  const pl = state.players[p];
  const active = state.phase === "draft" && state.draft.turn === p;
  const flags = [];
  const drafting = state.phase === "draft";
  // 只有破釜沉舟生效的那次轮到显示 ∞; 其他时候照常显示上限, 拿过破釜沉舟的加一个标签
  const hasAllIn = pl.cards.some((c) => c.cardId === "all_in");
  const unlimitedNow = active && state.draft.unlimited;
  const slotCap = unlimitedNow ? "∞" : state.config.maxSlots;
  if (hasAllIn && !unlimitedNow && !(drafting && pl.unlimitedNextTurn)) {
    flags.push(`<span class="tag">破釜沉舟</span>`);
  }
  if (drafting && pl.extraNextTurn) flags.push(`<span class="tag warn">下回合 +${pl.extraNextTurn} 张</span>`);
  if (drafting && pl.unlimitedNextTurn) flags.push(`<span class="tag warn">下回合不限张数</span>`);
  if (active && state.draft.unlimited) flags.push(`<span class="tag warn">本回合不限张数</span>`);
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
        <span class="stat">牌位 <b>${pl.slotsUsed}</b>/${slotCap}</span>
      </div>
      ${flags.length ? `<div class="flags">${flags.join("")}</div>` : ""}
      ${owned}
    </div>
  `;
}

function renderCard(entry, isLegal) {
  const c = state.cards[entry.cardId];
  const cls = ["card", isLegal ? "legal" : "", entry.vetoed ? "vetoed" : "", entry.pickedBy ? `picked picked-${entry.pickedBy}` : ""].join(" ");
  return `
    <div class="${cls}" ${entry.pickedBy ? "" : `data-card="${esc(c.id)}"`} style="--cat:var(--c-${c.category})">
      <div class="card-head"><span>#${c.display}</span><span class="card-cost ${c.cost < 0 ? "neg" : ""}">${c.cost} 分</span></div>
      <div class="card-name">${esc(c.name)}</div>
      <div class="card-desc">${esc(c.desc)}</div>
      ${entry.pickedBy ? `<div class="picked-mark">${nameOf(entry.pickedBy)} 选择</div>` : ""}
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

// ---------------- BO3 系列赛 ----------------

function seriesBadge() {
  const sr = session.series;
  if (!sr) return "";
  return `<span class="series-badge">BO3 第 ${sr.game} 局 · ${nameOf("A")} <b>${sr.wins.A} : ${sr.wins.B}</b> ${nameOf("B")}</span>`;
}

// 这一局开局时的先手(斗转星移可能会改变 state.first, 所以从 start 操作重新算)
function originalFirst() {
  return apply(initialState(session.init), session.log[0]).first;
}

function renderSeries() {
  const sr = session.series;
  if (sr.over) {
    const champ = sr.wins.A > sr.wins.B ? "A" : "B";
    return `
      <div class="panel series" style="margin-top:14px">
        <h2>系列赛结束</h2>
        <p><b>${nameOf(champ)}</b> 以 ${Math.max(sr.wins.A, sr.wins.B)} : ${Math.min(sr.wins.A, sr.wins.B)} 获胜。剩余积分作废。</p>
      </div>`;
  }

  const w = sr.currentWinner;
  const winnerBtns = ["A", "B"]
    .map((p) => `<button data-winner="${p}" class="${w === p ? "primary" : ""}">${nameOf(p)} 胜</button>`)
    .join("");

  let next = "";
  if (w) {
    const wins = { ...sr.wins, [w]: sr.wins[w] + 1 };
    const pts = `下一局积分: ${nameOf("A")} ${state.players.A.points} 分 · ${nameOf("B")} ${state.players.B.points} 分`;
    if (wins[w] >= 2) {
      next = `<button id="finishSeries" class="primary">确认, 结束系列赛(${wins.A} : ${wins.B})</button>`;
    } else if (sr.game === 1) {
      const nextFirst = other(originalFirst());
      next = `<p class="muted">${pts}<br>第 2 局交换先手: <b>${nameOf(nextFirst)}</b> 先手</p>
        <button id="nextGame" data-first="${nextFirst}" class="primary">开始第 2 局</button>`;
    } else {
      const loser = other(w);
      next = `<p class="muted">${pts}<br>第 3 局由第 2 局输家 <b>${nameOf(loser)}</b> 选择是否先手:</p>
        <button class="primary" data-next-first="${loser}">${nameOf(loser)} 选择先手</button>
        <button class="primary" data-next-first="${other(loser)}">${nameOf(loser)} 选择后手</button>`;
    }
  }

  return `
    <div class="panel series" style="margin-top:14px">
      <h2>第 ${sr.game} 局比赛结果</h2>
      <p class="muted">比赛打完后, 填写成绩(可选)并选择这一局的胜者:</p>
      <div class="series-actions">
        ${["A", "B"]
          .map(
            (p) =>
              `<label class="time-input">${nameOf(p)} 成绩 <input data-time="${p}" value="${esc(sr.currentTimes?.[p] ?? "")}" placeholder="如 18:42" /></label>`,
          )
          .join("")}
      </div>
      <div class="series-actions">${winnerBtns}</div>
      ${next ? `<div class="series-next">${next}</div>` : ""}
    </div>`;
}

function recordGame() {
  const sr = session.series;
  sr.history.push({
    game: sr.game,
    init: session.init,
    log: session.log,
    first: originalFirst(),
    seed: state.seed.chosen,
    winner: sr.currentWinner,
    times: { ...(sr.currentTimes ?? {}) },
    pointsLeft: { A: state.players.A.points, B: state.players.B.points },
  });
  sr.wins[sr.currentWinner] += 1;
}

function startNextGame(first) {
  const sr = session.series;
  recordGame();
  const prev = sr.history.at(-1);
  sr.game += 1;
  sr.currentWinner = null;
  sr.currentTimes = { A: "", B: "" };
  session.draftShown = false;
  const playedSeeds = new Set(sr.history.map((h) => h.seed));
  session.init = {
    ...session.init,
    rngSeed: `${sr.baseSeed}-g${sr.game}`,
    seedTypes: SEEDS.filter((t) => !playedSeeds.has(t)),
    config: { startPoints: prev.pointsLeft, displaySize: 10 },
  };
  session.log = [];
  state = initialState(session.init);
  dispatch({ type: "start", first });
}

function finishSeries() {
  recordGame();
  session.series.over = true;
  save();
  render();
}

function bindSeries() {
  document.querySelectorAll("[data-time]").forEach((input) => {
    input.onchange = () => {
      session.series.currentTimes = { ...session.series.currentTimes, [input.dataset.time]: input.value.trim() };
      save();
    };
  });
  document.querySelectorAll("[data-winner]").forEach((btn) => {
    btn.onclick = () => {
      session.series.currentWinner = btn.dataset.winner;
      save();
      render();
    };
  });
  const nextBtn = document.getElementById("nextGame");
  if (nextBtn) nextBtn.onclick = () => startNextGame(nextBtn.dataset.first);
  document.querySelectorAll("[data-next-first]").forEach((btn) => {
    btn.onclick = () => startNextGame(btn.dataset.nextFirst);
  });
  const finishBtn = document.getElementById("finishSeries");
  if (finishBtn) finishBtn.onclick = finishSeries;
}

// 比分记录表: 已结束的每一局 + 当前这一局
function renderScoreboard() {
  const sr = session.series;
  const fmt = (t) => (t ? esc(t) : "—");
  const rows = sr.history.map(
    (h) => `<tr>
      <td>第 ${h.game} 局</td>
      <td>${esc(h.seed ?? "—")}</td>
      <td>${nameOf(h.first)}</td>
      <td>${fmt(h.times?.A)}</td>
      <td>${fmt(h.times?.B)}</td>
      <td class="win">${nameOf(h.winner)}</td>
      <td>${h.pointsLeft.A} / ${h.pointsLeft.B}</td>
    </tr>`,
  );
  if (!sr.over) {
    rows.push(`<tr class="current">
      <td>第 ${sr.game} 局</td>
      <td>${esc(state.seed.chosen ?? "BP 中")}</td>
      <td>${nameOf(session.log.length ? originalFirst() : state.first)}</td>
      <td>${fmt(sr.currentTimes?.A)}</td>
      <td>${fmt(sr.currentTimes?.B)}</td>
      <td>${sr.currentWinner ? nameOf(sr.currentWinner) : "进行中"}</td>
      <td>${state.players.A.points} / ${state.players.B.points}</td>
    </tr>`);
  }
  return `
    <div class="panel scoreboard">
      <div class="score-head">
        <h2>BO3 比分</h2>
        <span class="big-score">${nameOf("A")} <b>${sr.wins.A}</b> : <b>${sr.wins.B}</b> ${nameOf("B")}</span>
      </div>
      <table>
        <thead><tr><th>局</th><th>种子</th><th>先手</th><th>${nameOf("A")} 成绩</th><th>${nameOf("B")} 成绩</th><th>胜者</th><th>剩余积分 A / B</th></tr></thead>
        <tbody>${rows.join("")}</tbody>
      </table>
    </div>`;
}

function renderSummary() {
  const summary = buildSummary();
  return `
    <div class="panel summary" style="margin-top:14px">
      <h2>BP 结果</h2>
      <p>种子类型: <b>${esc(state.seed.chosen)}</b>${session.series ? `<span class="muted"> · JSON 里包含本系列赛已进行的每一局</span>` : ""}</p>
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
  const revealBtn = document.getElementById("revealBtn");
  if (revealBtn) revealBtn.onclick = showDraft;
  document.querySelectorAll("[data-scene]").forEach((btn) => {
    btn.onclick = () => setScene(btn.dataset.scene);
  });
  if (session.series) bindSeries();
  document.getElementById("undoBtn").onclick = undo;
  document.getElementById("newBtn").onclick = newGame;
  document.getElementById("exportBtn").onclick = () =>
    downloadJSON(`mcnesr-log-${session.init.rngSeed}.json`, session);

  const seedActions = legal.filter((a) => a.type === "banSeed" || a.type === "pickSeed");
  document.querySelectorAll("[data-seed]").forEach((btn) => {
    btn.onclick = () => dispatch(seedActions.find((a) => a.seedType === btn.dataset.seed));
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
  // 所有卡都先弹窗确认, 防止点错; 需要目标的卡在弹窗里先选目标
  openModal(cardId, options);
}

// 当前弹窗的确认动作(按 Enter 时调用)
let modalConfirm = null;

function openModal(cardId, options) {
  const card = state.cards[cardId];
  const player = options[0].player;
  const needsTarget = options[0].params !== undefined;
  let selected = needsTarget ? null : 0;

  const draw = () => {
    const costText = card.cost < 0 ? `获得 ${-card.cost} 分` : `花费 ${card.cost} 分`;
    $modal.innerHTML = `
      <div class="box panel confirm-box" style="--cat:var(--c-${card.category})">
        <div class="confirm-who">${nameOf(player)} 选择</div>
        <h2>#${card.display} ${esc(card.name)} <span class="muted">· ${costText}</span></h2>
        <div class="card-desc">${esc(card.desc)}</div>
        ${
          needsTarget
            ? `<h3 style="margin-top:12px">选择目标</h3>
               <div class="options">
                 ${options
                   .map(
                     (a, i) =>
                       `<button data-opt="${i}" class="${i === selected ? "selected" : ""}">${esc(describeParams(player, cardId, a.params))}</button>`,
                   )
                   .join("")}
               </div>`
            : ""
        }
        <div class="confirm-actions">
          <button id="modalCancel">取消 (Esc)</button>
          <button id="modalOk" class="primary" ${selected === null ? "disabled" : ""}>确认 (Enter)</button>
        </div>
      </div>
    `;
    $modal.querySelectorAll("[data-opt]").forEach((btn) => {
      btn.onclick = () => {
        selected = Number(btn.dataset.opt);
        draw();
      };
    });
    document.getElementById("modalCancel").onclick = closeModal;
    document.getElementById("modalOk").onclick = () => modalConfirm?.();
  };

  modalConfirm = () => {
    if (selected === null) return;
    const action = options[selected];
    closeModal();
    dispatch(action);
  };
  draw();
  $modal.classList.remove("hidden");
}

function closeModal() {
  modalConfirm = null;
  $modal.classList.add("hidden");
  $modal.innerHTML = "";
}

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "z" && session) {
    e.preventDefault();
    undo();
  }
  if (e.key === "Escape") closeModal();
  if (e.key === "Enter" && modalConfirm) {
    e.preventDefault();
    modalConfirm();
  } else if (e.key === "Enter" && document.getElementById("revealBtn") && !e.target.closest?.("input")) {
    e.preventDefault();
    showDraft();
  }
});

// ---------------- 启动 ----------------

await loadData();
if (restore()) save(); // 刷新页面后也把当前状态推给大屏
render();
