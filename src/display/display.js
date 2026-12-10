// BP 大屏: 种子 BP 画面 + 选卡 BP 画面。
// 只负责"显示", 所有数据来自控制面板发布的快照(见 src/shared/live.js)。

import { subscribe } from "../shared/live.js";
import {
  CATEGORY,
  ROLE,
  PLAYER_COLOR,
  esc,
  playerName,
  targetLabel,
  keyLine,
  slotCap,
  fitStage,
  params,
  other,
} from "../shared/view.js";

const $stage = document.getElementById("stage");
// 舞台分两层: content 每次快照都重画; fx 放翻牌动画, 不会被重画打断
$stage.innerHTML = `<div id="content"><div class="waiting">等待控制面板……</div></div><div id="fx"></div>`;
const $content = document.getElementById("content");
const $fx = document.getElementById("fx");
fitStage($stage);
if (params.get("bg") === "transparent") document.body.classList.add("transparent");

const fixedView = params.get("view"); // seed / draft / null(自动)

// 种子预览图配置(data/seed-art.json): 种子名 → { file, focus }
let seedArt = {};
fetch("../../data/seed-art.json")
  .then((r) => (r.ok ? r.json() : {}))
  .then((art) => {
    seedArt = art;
    if (lastSnap) render(lastSnap);
  })
  .catch(() => {});
let lastSnap = null;
let prevPicked = new Set(); // 用来给"刚被选走"的牌加动画
let prevUids = null; // 上一次看到的所有卡实例, 用来发现"刚选到的卡"
const flipQueue = []; // 等待翻牌展示的卡 [{ player, cardId, via }]
let flipping = null; // 正在展示的卡 { player, cardId, index }
let seenOnce = false; // 第一次渲染时不播放动画(比如刷新页面)

// 名字 + 颜色, 用在大字状态里
const who = (snap, p) => `<span class="${p}">${esc(playerName(snap, p))}</span>`;

function chooseView(snap) {
  if (fixedView === "seed" || fixedView === "draft") return fixedView;
  if (snap.scene === "seed" || snap.scene === "draft") return snap.scene;
  // 自动: 种子 BP 阶段显示种子; 选完种子后先停在种子画面展示结果,
  // 等导播在控制面板点"切到选卡 BP"(draftShown)再切换
  if (["setup", "seedBan", "seedPick"].includes(snap.state.phase)) return "seed";
  return snap.draftShown === false ? "seed" : "draft";
}

function render(snap) {
  lastSnap = snap;
  detectNewPicks(snap);
  const view = chooseView(snap);
  $content.innerHTML = view === "seed" ? renderSeedView(snap) : renderDraftView(snap);
  if (view === "draft") runFlipQueue(snap);
}

// ---------------- 顶栏 ----------------

// 顶部小字: 比赛名称 · BO3 比分 · 额外信息
function titleLine(snap, extra = "") {
  const sr = snap.series;
  const parts = [esc(snap.title ?? "")];
  if (sr) parts.push(`BO3 第 ${sr.game} 局 <b class="A">${sr.wins.A}</b> : <b class="B">${sr.wins.B}</b>`);
  if (extra) parts.push(extra);
  return `<div class="title">${parts.filter(Boolean).join(" · ")}</div>`;
}

function renderPlate(snap, p, { showLimits }) {
  const st = snap.state;
  const pl = st.players[p];
  const active =
    (st.phase === "draft" && st.draft.turn === p) ||
    (st.phase === "seedBan" && (st.seed.bans.length === 0 ? st.first : other(st.first)) === p) ||
    (st.phase === "seedPick" && st.first === p);

  const chips = [];
  if (showLimits) {
    for (const c of pl.cards) {
      const card = st.cards[c.cardId];
      const via = c.via === "tutor" ? " · 通晓" : c.via === "copy" ? " · 复制" : "";
      chips.push(
        `<span class="chip ${c.cancelled ? "cancelled" : ""}" style="--cat:${CATEGORY[card.category].color}">${esc(card.name)}${via}</span>`,
      );
    }
    if (st.phase === "draft") {
      if (pl.extraNextTurn) chips.push(`<span class="chip flag">下回合 +${pl.extraNextTurn} 张</span>`);
      if (pl.unlimitedNextTurn) chips.push(`<span class="chip flag">下回合不限张数</span>`);
    }
    if (st.reseedBy === p) chips.push(`<span class="chip flag">持有斗转星移</span>`);
  }
  if (st.first === p) chips.push(`<span class="chip flag">先手</span>`);

  const limits = showLimits
    ? `<div class="limits"><span>积分<b>${pl.points}</b></span><span>牌位<b>${pl.slotsUsed}/${slotCap(st, p)}</b></span></div>`
    : snap.series
      ? `<div class="limits"><span>已胜<b>${snap.series.wins[p]}</b></span></div>`
      : "";

  return `
    <div class="plate ${p} ${active ? "active" : ""}">
      <div class="who"><span class="name">${esc(playerName(snap, p))}</span>${snap.names?.[p] ? `<span class="role">${ROLE[p]}</span>` : ""}</div>
      ${limits}
      <div class="chips">${chips.join("")}</div>
    </div>`;
}

function header(snap, center, opts) {
  return `
    <div class="header">
      ${renderPlate(snap, "A", opts)}
      <div class="center-status">${center}</div>
      ${renderPlate(snap, "B", opts)}
    </div>`;
}

// ---------------- 种子 BP ----------------

function seedLines(name) {
  // "神殿+岩浆湖(+村庄)" → 神殿 / + / 岩浆湖 / (+村庄)
  const parts = name.replace("(", "\n(").split(/\+(?![^(]*\))/);
  return parts
    .map((part) => part.split("\n").map((l) => `<div class="line">${esc(l)}</div>`).join(""))
    .join(`<div class="plus">+</div>`);
}

// 种子框的背景图层。同时写 .jpg 和 .png 两个地址: 哪个存在就显示哪个(都存在时 jpg 在上面)
// scale: 1 = 刚好铺满框; 小于 1 = 图片缩小(比如 0.8 是框高度的 80%), 空出来的地方用同一张图的模糊版垫底
function seedBg(name) {
  const art = seedArt[name];
  if (!art?.file) return "";
  const base = `../../assets/seeds/${encodeURIComponent(art.file)}`;
  const img = `background-image:url('${base}.jpg'),url('${base}.png')`;
  const scale = Math.min(1, Math.max(0.3, Number(art.scale) || 1));
  const size = scale < 1 ? `auto ${Math.round(scale * 100)}%` : "cover";
  const blur = scale < 1 ? `<div class="seed-blur" style="${img}"></div>` : "";
  const style = `${img};background-size:${size};background-position:${esc(art.focus ?? "50% 50%")}`;
  return `${blur}<div class="seed-bg" style="${style}"></div><div class="seed-shade"></div>`;
}

function renderSeedView(snap) {
  const st = snap.state;
  const all = snap.allSeeds?.length ? snap.allSeeds : st.seed.types;
  const banBy = Object.fromEntries(st.seed.bans.map((b) => [b.type, b.player]));
  const playedIn = Object.fromEntries((snap.series?.history ?? []).map((h) => [h.seed, h.game]));

  const tiles = all
    .map((t) => {
      if (!st.seed.types.includes(t) && playedIn[t]) {
        return `<div class="seed-tile played">${seedBg(t)}${seedLines(t)}<span class="badge">第 ${playedIn[t]} 局已用</span></div>`;
      }
      if (!st.seed.types.includes(t)) return "";
      if (st.seed.chosen === t) {
        return `<div class="seed-tile chosen">${seedBg(t)}${seedLines(t)}<span class="badge">本局种子</span></div>`;
      }
      if (banBy[t]) {
        return `<div class="seed-tile banned">${seedBg(t)}<div class="cross"></div>${seedLines(t)}<span class="badge ${banBy[t]}">${esc(playerName(snap, banBy[t]))} 禁用</span></div>`;
      }
      return `<div class="seed-tile">${seedBg(t)}${seedLines(t)}</div>`;
    })
    .join("");

  let big = "种子 BP";
  let sub = "";
  if (st.phase === "setup") big = "准备中";
  else if (st.phase === "seedBan") {
    const p = st.seed.bans.length === 0 ? st.first : other(st.first);
    big = `${who(snap, p)} 禁用种子`;
    sub = st.reseeding ? "斗转星移 · 重新选种" : `第 ${st.seed.bans.length + 1} 次禁用`;
  } else if (st.phase === "seedPick") {
    big = `${who(snap, st.first)} 选择种子`;
    sub = "从剩下的种子中选一个";
  } else if (st.seed.chosen) {
    big = "本局种子";
    sub = `<span class="seed-pill">${esc(st.seed.chosen)}</span>`;
  }

  const center = `
    ${titleLine(snap)}
    <div class="big">${big}</div>
    <div class="sub">${sub}</div>`;

  return header(snap, center, { showLimits: false }) + `<div class="seed-board">${tiles}</div>`;
}

// ---------------- 选卡 BP ----------------

// ---------------- 选中后: 放大到中央并翻面 ----------------

// 找出这次快照里新出现的卡实例(直接选的、通晓万物拿的、std::copy 复制的都算), 放进翻牌队列
function detectNewPicks(snap) {
  const all = ["A", "B"].flatMap((p) => snap.state.players[p].cards.map((c) => ({ p, c })));
  if (prevUids) {
    for (const x of all) {
      if (!prevUids.has(x.c.uid)) flipQueue.push({ player: x.p, cardId: x.c.cardId, via: x.c.via });
    }
  }
  prevUids = new Set(all.map((x) => x.c.uid));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HOLD_MS = 5000; // 翻到背面后停留的时间

// 背面: 完整信息
function renderBack(snap, card, player, w, verb = "选择") {
  const cat = CATEGORY[card.category];
  const key = keyLine(card);
  const n = card.desc.length;
  const size = n > 110 ? (w < 400 ? 15 : 16) : n > 60 ? (w < 400 ? 18 : 19) : w < 400 ? 22 : 24;
  return `
    <div class="back-card" style="--cat:${cat.color};--pc:${PLAYER_COLOR[player]}">
      <div class="status picked-tag">${esc(playerName(snap, player))} ${verb}</div>
      <div class="back-head">
        <div class="cost ${card.cost < 0 ? "neg" : ""}">${card.cost}</div>
        <div class="head-main">
          <div class="name">${esc(card.name)}</div>
          <div class="tags">
            <span class="tag cat">${cat.label}</span>
            <span class="tag ${card.target === "self" ? "self" : "opp"}">作用于${targetLabel(card)}</span>
          </div>
        </div>
      </div>
      <div class="back-body">
        ${key ? `<div class="back-key">${esc(key)}</div>` : ""}
        <div class="back-desc" style="font-size:${size}px">${highlightDesc(card.desc)}</div>
      </div>
    </div>`;
}

async function runFlipQueue(snap) {
  if (flipping || !flipQueue.length) return;
  const item = flipQueue.shift();
  const card = snap.state.cards[item.cardId];
  if (!card) return runFlipQueue(snap);

  // 起点: 直接选的牌从它在牌桌上的位置出发; 通晓/复制得到的牌从选手名牌出发
  const index = snap.state.display.findIndex((e) => e.cardId === item.cardId && e.pickedBy === item.player);
  const boardEl = $content.querySelector(".board");
  const cardEl = index >= 0 && item.via === "pick" ? $content.querySelector(`.card[data-index="${index}"]`) : null;
  let w = 340, h = 373, x, y, fromPlate = false;
  if (cardEl && boardEl) {
    w = cardEl.offsetWidth;
    h = cardEl.offsetHeight;
    x = boardEl.offsetLeft + cardEl.offsetLeft;
    y = boardEl.offsetTop + cardEl.offsetTop;
  } else {
    fromPlate = true;
    x = (item.player === "A" ? 320 : 1600) - w / 2;
    y = 130 - h / 2;
  }

  flipping = { ...item, index: cardEl ? index : -1 };
  cardEl?.classList.add("flying");

  // 搭一张飞行用的牌: 正面和牌桌上一样, 背面是完整信息
  const entry = { cardId: item.cardId, vetoed: false, pickedBy: item.player };
  const verb = item.via === "tutor" ? "通晓获得" : item.via === "copy" ? "复制获得" : "选择";
  const cols = (boardEl && getComputedStyle(boardEl).gridTemplateColumns.split(" ").length) || 4;
  const dim = document.createElement("div");
  dim.className = "fx-dim";
  const fly = document.createElement("div");
  fly.className = "flip";
  fly.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
  fly.innerHTML = `
    <div class="flip-inner">
      <div class="face front">${renderCard(snap, entry, cols, false, -1, verb)}</div>
      <div class="face back">${renderBack(snap, card, item.player, w, verb)}</div>
    </div>`;
  $fx.append(dim, fly);
  const inner = fly.querySelector(".flip-inner");

  // 目标: 屏幕中央放大
  const scale = Math.min(1.9, 700 / h, 980 / w);
  const dx = 960 - (x + w / 2);
  const dy = 570 - (y + h / 2);
  const start = fromPlate ? "translate(0,0) scale(0.3)" : "translate(0,0) scale(1)";
  const center = `translate(${dx}px,${dy}px) scale(${scale})`;
  const ease = { duration: 650, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" };

  try {
    dim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, fill: "forwards" });
    await fly.animate([{ transform: start, opacity: fromPlate ? 0 : 1 }, { transform: center, opacity: 1 }], ease).finished;
    await inner.animate([{ transform: "rotateY(0deg)" }, { transform: "rotateY(180deg)" }], { duration: 600, easing: "ease-in-out", fill: "forwards" }).finished;
    await sleep(HOLD_MS);
    await inner.animate([{ transform: "rotateY(180deg)" }, { transform: "rotateY(360deg)" }], { duration: 500, easing: "ease-in-out", fill: "forwards" }).finished;
    dim.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, fill: "forwards" });
    await fly.animate([{ transform: center, opacity: 1 }, { transform: start, opacity: fromPlate ? 0 : 1 }], ease).finished;
  } catch {
    // 动画被打断(比如切换画面), 直接收尾
  }
  dim.remove();
  fly.remove();
  flipping = null;
  $content.querySelector(".card.flying")?.classList.remove("flying");
  if (lastSnap) runFlipQueue(lastSnap);
}

// 把描述里的数字(罚时、百分比)标成高亮色, 扫一眼就能看到关键数值
function highlightDesc(desc) {
  return esc(desc).replace(/([+＋]\s?\d+\s?s|[-−]\s?\d+\s?s|\d+\s?%|\d+\s?秒|\d+\s?分钟)/g, '<b class="hl">$1</b>');
}

// "#ff5c5c" → "rgba(255,92,92,a)"
function tint(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function renderCard(snap, entry, cols, fresh, index = -1, verb = "选择") {
  const card = snap.state.cards[entry.cardId];
  const cat = CATEGORY[card.category];
  const cls = ["card"];
  if (entry.vetoed) cls.push("vetoed");
  if (entry.pickedBy) cls.push("picked");
  if (fresh) cls.push("fresh");
  if (flipping && index >= 0 && flipping.index === index) cls.push("flying");
  const key = keyLine(card);
  const style = [
    `--cat:${cat.color}`,
    `--cat-bg:${tint(cat.color, 0.16)}`,
    `--cat-line:${tint(cat.color, 0.55)}`,
    entry.pickedBy ? `--pc:${PLAYER_COLOR[entry.pickedBy]}` : "",
  ].join(";");

  // 状态条放在卡片最上方, 不挡住卡名和描述
  let status = "";
  if (entry.pickedBy) status = `<div class="status picked-tag">${esc(playerName(snap, entry.pickedBy))} ${verb}</div>`;
  else if (entry.vetoed) status = `<div class="status vetoed-tag">已禁用</div>`;

  return `
    <div class="${cls.join(" ")}" style="${style}" data-index="${index}">
      ${status}
      <div class="card-head">
        <div class="cost ${card.cost < 0 ? "neg" : ""}">${card.cost}</div>
        <div class="head-main">
          <div class="name">${esc(card.name)}</div>
          <div class="tags">
            <span class="tag cat">${cat.label}</span>
            <span class="tag ${card.target === "self" ? "self" : "opp"}">作用于${targetLabel(card)}</span>
            <span class="num">#${card.display}</span>
          </div>
        </div>
      </div>
      <div class="card-body" data-cat="${cat.label}">
        ${key ? `<div class="key">${esc(key)}</div>` : ""}
        <div class="short" style="font-size:${cols > 4 ? 25 : 28}px">${esc(card.short ?? card.desc)}</div>
      </div>
    </div>`;
}

function renderDraftView(snap) {
  const st = snap.state;
  const d = st.draft;

  let title = "";
  let big = "";
  let sub = "";
  if (st.phase === "draft") {
    title = `第 ${d.round} 回合`;
    big = `轮到 ${who(snap, d.turn)} 选卡`;
    sub = d.unlimited ? "不限张数(破釜沉舟)" : `本次还能选 ${d.picksLeft} 张`;
  } else if (st.phase === "done") {
    big = "选卡结束";
  } else {
    big = "种子 BP 进行中";
  }
  const seed = st.seed.chosen ? `<span class="seed-pill">种子 · ${esc(st.seed.chosen)}</span>` : "";
  const center = `
    ${titleLine(snap, title)}
    <div class="big">${big}</div>
    <div class="sub">${[sub, seed].filter(Boolean).join(" ")}</div>`;

  // 布局: 8 张及以下 4 列, 更多 5 列, 两行铺满
  const n = st.display.length;
  const cols = n > 8 ? 5 : 4;
  const rows = Math.max(1, Math.ceil(n / cols));
  const rowH = Math.floor((770 - (rows - 1) * 24) / rows);

  const nowPicked = new Set();
  const cards = st.display
    .map((e, i) => {
      const id = `${i}:${e.cardId}:${e.pickedBy ?? ""}`;
      if (e.pickedBy) nowPicked.add(id);
      return renderCard(snap, e, cols, false, i);
    })
    .join("");
  prevPicked = nowPicked;
  seenOnce = true;

  const board = n
    ? `<div class="board" style="grid-template-columns:repeat(${cols}, minmax(0, 1fr));grid-auto-rows:${rowH}px">${cards}</div>`
    : `<div class="waiting" style="top:270px">选完种子后抽出待选区</div>`;

  return header(snap, center, { showLimits: true }) + board;
}

subscribe(render);
