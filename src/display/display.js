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
import { EVENT_NAME, EVENT_SLOGAN, emblemSVG, wordmarkHTML } from "../shared/brand.js";

const $stage = document.getElementById("stage");
// 舞台分两层: content 每次快照都重画; fx 放翻牌动画, 不会被重画打断
$stage.innerHTML = `<div id="content"><div class="waiting">等待控制面板……</div></div><div id="fx"></div>`;
const $content = document.getElementById("content");
const $fx = document.getElementById("fx");
fitStage($stage);
if (params.get("bg") === "transparent") document.body.classList.add("transparent");

const fixedView = params.get("view"); // title / seed / draft / null(自动)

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
// 动画队列: 依次播放, 互不重叠
//   { type: "flip", player, cardId, via }  选中后放大翻面
//   { type: "shuffle", old, ghosts }       Shuffle: 剩下的牌聚拢、洗牌、重新发牌
//   { type: "deal" }                       刚进入选卡画面: 洗牌并发牌
const fxQueue = [];
let fxBusy = false;
let flipping = null; // 正在翻面展示的卡 { index }
const hiddenSlots = new Set(); // 动画结束前先藏起来的牌桌位置
let shownView = null; // 屏幕上现在显示的画面; 切换画面要等前面的动画播完, 再播转场动画
let lastStage = null; // 不管 ?view= 固定成什么, 比赛流程本身处在哪个画面
let prevState = null;
let pendingGhosts = null; // 等牌桌画出来后, 给 Shuffle 前的旧牌拍一张"残影"
let seenOnce = false; // 第一次渲染时不播放动画(比如刷新页面)

// 名字 + 颜色, 用在大字状态里
const who = (snap, p) => `<span class="${p}">${esc(playerName(snap, p))}</span>`;

function chooseView(snap, ignoreFixed = false) {
  if (!ignoreFixed && ["title", "seed", "draft"].includes(fixedView)) return fixedView;
  if (["title", "seed", "draft"].includes(snap.scene)) return snap.scene;
  // 自动: 种子 BP 阶段显示种子; 选完种子后先停在种子画面展示结果,
  // 等导播在控制面板点"切到选卡 BP"(draftShown)再切换
  if (["setup", "seedBan", "seedPick"].includes(snap.state.phase)) return "seed";
  return snap.draftShown === false ? "seed" : "draft";
}

function render(snap) {
  lastSnap = snap;
  const want = chooseView(snap);
  const deal = detectEvents(snap, want);
  if (deal) fxQueue.length = 0; // 新的一局: 之前没播完的动画都不要了
  if (shownView === null) shownView = want; // 页面刚打开: 直接显示, 不播转场
  // 画面要换: 排在已有动画(比如最后一张牌的翻面)后面播转场
  else if (want !== shownView && !fxQueue.some((i) => i.type === "scene")) fxQueue.push({ type: "scene" });
  if (deal) fxQueue.push({ type: "deal" });
  renderContent();
  runQueue();
}

// 按 shownView 画出当前画面(用最新的数据)
function renderContent() {
  let snap = lastSnap;
  // 斗转星移: 数据已经回到种子 BP, 但屏幕还停在选卡画面播最后一张牌, 这时按"选卡结束"来画
  if (shownView === "draft" && ["setup", "seedBan", "seedPick"].includes(snap.state.phase)) {
    snap = { ...snap, state: { ...snap.state, phase: "done" } };
  }
  $content.innerHTML =
    shownView === "title" ? renderTitleView(snap) : shownView === "seed" ? renderSeedView(snap) : renderDraftView(snap);
  if (shownView === "draft" && pendingGhosts) createGhosts(pendingGhosts);
  pendingGhosts = null;
}

// ---------------- 标题画面 ----------------

// 开场 / 局间: 大标题 + 对阵 + 比分
function renderTitleView(snap) {
  const sr = snap.series;
  const meta = sr
    ? `<div class="meta">BO3 第 ${sr.game} 局 <b class="A" style="color:var(--a)">${sr.wins.A}</b>:<b class="B" style="color:var(--b)">${sr.wins.B}</b></div>`
    : "";
  return `<div class="title-view">
    ${wordmarkHTML(esc(snap.title || EVENT_NAME), EVENT_SLOGAN)}
    <div class="versus">${who(snap, "A")}<span class="vs">VS</span>${who(snap, "B")}</div>
    ${meta}
  </div>`;
}

// ---------------- 顶栏 ----------------

// 顶部小字: 比赛名称 · BO3 比分 · 额外信息
function titleLine(snap, extra = "") {
  const sr = snap.series;
  const parts = [wordmarkHTML(esc(snap.title || EVENT_NAME), "")];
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

// 对比上一次快照, 找出需要播放的动画
function detectEvents(snap, view) {
  const st = snap.state;
  const all = ["A", "B"].flatMap((p) => st.players[p].cards.map((c) => ({ p, c })));
  const openIndices = () => st.display.map((e, i) => (e.pickedBy ? -1 : i)).filter((i) => i >= 0);

  // 1. 新选到的卡(直接选的、通晓万物拿的、std::copy 复制的都算) → 放大翻面
  let shuffled = false;
  if (prevUids) {
    for (const x of all) {
      if (prevUids.has(x.c.uid)) continue;
      fxQueue.push({ type: "flip", player: x.p, cardId: x.c.cardId, via: x.c.via });
      if (x.c.cardId === "shuffle") shuffled = true;
    }
  }
  prevUids = new Set(all.map((x) => x.c.uid));

  // 2. 打出了 Shuffle(包括复制、通晓出来的) → 翻面之后播放洗牌动画
  if (shuffled && prevState) {
    const old = prevState.display.map((e, index) => ({ e, index })).filter((x) => !x.e.pickedBy);
    const item = { type: "shuffle", old, ghosts: [] };
    fxQueue.push(item);
    for (const i of openIndices()) hiddenSlots.add(i);
    pendingGhosts = item;
  }

  // 3. 刚切到选卡画面、还没人选过卡 → 洗牌并发牌
  // 用流程上的画面来判断, 这样 OBS 里用 ?view=draft 固定画面时也能触发;
  // OBS 勾了"不可见时关闭源"的话, 切到场景时页面是新加载的, 刚切过来几秒内也算
  const fresh = st.phase === "draft" && st.display.every((e) => !e.pickedBy && !e.vetoed);
  const stage = chooseView(snap, true);
  const justSwitched = lastStage ? lastStage !== "draft" : Date.now() - (snap.updatedAt || 0) < 5000;
  lastStage = stage;
  let deal = false;
  if (view === "draft" && stage === "draft" && fresh && justSwitched) {
    deal = true;
    hiddenSlots.clear();
    st.display.forEach((_, i) => hiddenSlots.add(i));
  }
  prevState = st;
  return deal;
}

async function runQueue() {
  if (fxBusy) return;
  fxBusy = true;
  while (fxQueue.length) {
    const item = fxQueue.shift();
    try {
      if (item.type === "scene") await doScene();
      // 翻牌、洗牌、发牌只在选卡画面播放
      else if (shownView !== "draft") hiddenSlots.clear();
      else if (item.type === "flip") await doFlip(item);
      else if (item.type === "shuffle") await doShuffle(item);
      else if (item.type === "deal") await doDeal();
    } catch (e) {
      console.error(e);
    }
  }
  fxBusy = false;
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

async function doFlip(item) {
  const snap = lastSnap;
  const card = snap.state.cards[item.cardId];
  if (!card) return;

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
  if (!hiddenSlots.has(index)) $content.querySelector(`.card[data-index="${index}"]`)?.classList.remove("flying");
}

// ---------------- 洗牌与发牌 ----------------

const DECK = { x: 960, y: 655 }; // 牌叠位置(牌桌中央)
const DECK_SCALE = 0.85;
const DECK_Z = 1000; // 牌叠永远在发出去的牌上面

function slotRect(index) {
  const board = $content.querySelector(".board");
  const el = $content.querySelector(`.card[data-index="${index}"]`);
  if (!board || !el) return null;
  return { x: board.offsetLeft + el.offsetLeft, y: board.offsetTop + el.offsetTop, w: el.offsetWidth, h: el.offsetHeight, el };
}

function cardBackHTML() {
  return `<div class="card-back"><div class="cb-inner">${emblemSVG()}<span class="cb-mark">${esc(lastSnap?.title || EVENT_NAME)}</span></div></div>`;
}

function boardCols() {
  const board = $content.querySelector(".board");
  return (board && getComputedStyle(board).gridTemplateColumns.split(" ").length) || 4;
}

// 一张可以飞、可以翻的牌, 放在 rect 的位置; showBack = 一开始显示牌背
function makeFlyCard(rect, frontHTML, showBack) {
  const fly = document.createElement("div");
  fly.className = "flip";
  fly.style.cssText = `left:${rect.x}px;top:${rect.y}px;width:${rect.w}px;height:${rect.h}px`;
  fly.innerHTML = `
    <div class="flip-inner" style="transform:rotateY(${showBack ? 180 : 0}deg)">
      <div class="face front">${frontHTML}</div>
      <div class="face back">${cardBackHTML()}</div>
    </div>`;
  $fx.append(fly);
  return fly;
}

// 从 rect 到牌叠中心的位移
function toDeck(rect, extra = "") {
  const dx = DECK.x - (rect.x + rect.w / 2);
  const dy = DECK.y - (rect.y + rect.h / 2);
  return `translate(${dx}px,${dy}px) scale(${DECK_SCALE}) ${extra}`;
}

// Shuffle 前: 给旧牌拍残影, 在 Shuffle 那张牌翻面展示的时候, 牌桌看起来还是原来的样子
function createGhosts(item) {
  const cols = boardCols();
  for (const { e, index } of item.old) {
    const rect = slotRect(index);
    if (!rect) continue;
    const ghost = makeFlyCard(rect, renderCard(lastSnap, { ...e, pickedBy: null }, cols, false, -1), false);
    ghost.classList.add("ghost");
    item.ghosts.push({ el: ghost, rect });
  }
}

// 在牌叠位置摆一叠牌背, 返回每张牌的元素
function makeDeck(rect, count) {
  const cards = [];
  for (let k = 0; k < count; k++) {
    const el = makeFlyCard(rect, "", true);
    el.style.zIndex = String(DECK_Z + k);
    el.style.transform = toDeck(rect, `translateY(${-k * 3}px)`);
    cards.push(el);
  }
  return cards;
}

const anim = (el, frames, opts) => el.animate(frames, { fill: "forwards", ...opts }).finished;

// 鸽尾式洗牌: 分成左右两半 → 交错落回中间 → 收拢
async function riffle(deck, rect) {
  const half = Math.ceil(deck.length / 2);
  const left = deck.slice(0, half);
  const right = deck.slice(half);
  const pos = (k, side, tilt) => toDeck(rect, `translate(${side}px, ${-k * 3}px) rotate(${tilt}deg)`);

  // 分成两半
  await Promise.all(
    deck.map((el, k) => {
      const isLeft = k < half;
      const kk = isLeft ? k : k - half;
      const to = pos(kk, isLeft ? -340 : 340, isLeft ? -12 : 12);
      const from = el._t ?? el.style.transform;
      el._t = to;
      return anim(el, [{ transform: from }, { transform: to }], {
        duration: 380,
        easing: "cubic-bezier(.3,.7,.3,1)",
      });
    }),
  );

  // 交错落回中间: 左一张、右一张
  const order = [];
  for (let k = 0; k < Math.max(left.length, right.length); k++) {
    if (left[k]) order.push(left[k]);
    if (right[k]) order.push(right[k]);
  }
  await Promise.all(
    order.map((el, k) => {
      el.style.zIndex = String(DECK_Z + 100 + k);
      const from = el._t ?? el.style.transform;
      el._t = toDeck(rect, `translateY(${-k * 3}px)`);
      return anim(el, [{ transform: from }, { transform: el._t }], {
        duration: 260,
        delay: k * 55,
        easing: "ease-in",
      });
    }),
  );

  // 收拢: 轻轻压一下
  await Promise.all(
    order.map((el, k) =>
      anim(
        el,
        [
          { transform: toDeck(rect, `translateY(${-k * 3}px)`) },
          { transform: toDeck(rect, `translateY(${-k * 1.5}px) scaleY(0.96)`) },
          { transform: toDeck(rect, `translateY(${-k * 3}px)`) },
        ],
        { duration: 260, easing: "ease-in-out" },
      ),
    ),
  );
  return order;
}

// 从牌叠把牌发到 indices 这些位置, 落下时翻到正面
async function dealTo(deck, indices) {
  const snap = lastSnap;
  const cols = boardCols();
  const flights = indices.map(async (index, n) => {
    const rect = slotRect(index);
    const entry = snap.state.display[index];
    if (!rect || !entry) {
      hiddenSlots.delete(index);
      return;
    }
    await sleep(n * 140);
    deck.pop()?.remove();
    // 牌背朝上飞到位, 先不翻
    const fly = makeFlyCard(rect, renderCard(snap, entry, cols, false, -1), true);
    fly.style.zIndex = "300";
    await anim(fly, [{ transform: toDeck(rect) }, { transform: "translate(0,0) scale(1)" }], { duration: 520, easing: "cubic-bezier(.2,.8,.2,1)" });
    return { fly, index };
  });
  const landed = (await Promise.all(flights)).filter(Boolean);

  // 全部发完 → 牌叠消失 → 统一翻开(从左到右一点点错开)
  const particles = await teleportAway(deck).then((boom) => [boom]);
  deck.forEach((el) => el.remove());
  await sleep(200);
  landed.sort((a, b) => a.index - b.index);
  await Promise.all(
    landed.map(({ fly, index }, n) =>
      anim(fly.querySelector(".flip-inner"), [{ transform: "rotateY(180deg)" }, { transform: "rotateY(0deg)" }], {
        duration: 560,
        delay: n * 60,
        easing: "ease-in-out",
      }).then(() => {
        hiddenSlots.delete(index);
        $content.querySelector(`.card[data-index="${index}"]`)?.classList.remove("flying");
        fly.remove();
      }),
    ),
  );
  await Promise.all(particles);
}

// ---------------- 转场: 黑曜石方块铺满屏幕 → 换画面 → 方块散开 ----------------

const SCENE_COLS = 16;
const SCENE_ROWS = 9;

async function doScene() {
  const target = chooseView(lastSnap);
  if (target === shownView) return;
  const W = 1920 / SCENE_COLS;
  const H = 1080 / SCENE_ROWS;
  const layer = document.createElement("div");
  layer.className = "scene-fx";
  $fx.append(layer);
  const blocks = [];
  for (let r = 0; r < SCENE_ROWS; r++) {
    for (let c = 0; c < SCENE_COLS; c++) {
      const b = document.createElement("div");
      b.className = "scene-block";
      b.style.cssText = `left:${c * W}px;top:${r * H}px;width:${W + 1}px;height:${H + 1}px`;
      layer.append(b);
      // 从左上往右下扫过去, 带一点随机, 像一块块方块落下来
      blocks.push({ b, d: (c + r) * 28 + Math.random() * 90 });
    }
  }
  const pop = (b, d, show) =>
    b
      .animate(
        show
          ? [{ opacity: 0, transform: "scale(0.3)" }, { opacity: 1, transform: "scale(1)" }]
          : [{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(0.3)" }],
        { duration: 260, delay: d, easing: show ? "cubic-bezier(.2,.8,.3,1.2)" : "ease-in", fill: "both" },
      )
      .finished;

  // 1. 铺满
  await Promise.all(blocks.map(({ b, d }) => pop(b, d, true)));

  // 2. 中间闪一下标志, 同时在后面换画面
  const mark = document.createElement("div");
  mark.className = "scene-mark";
  mark.innerHTML = emblemSVG();
  layer.append(mark);
  shownView = target;
  renderContent();
  burst(960, 540, Math.round(60 * PARTICLES), 320);
  await mark.animate(
    [
      { opacity: 0, transform: "translate(-50%,-50%) scale(0.6)" },
      { opacity: 1, transform: "translate(-50%,-50%) scale(1)", offset: 0.35 },
      { opacity: 1, transform: "translate(-50%,-50%) scale(1.04)", offset: 0.75 },
      { opacity: 0, transform: "translate(-50%,-50%) scale(1.15)" },
    ],
    { duration: 700, easing: "ease-out", fill: "forwards" },
  ).finished;

  // 3. 方块散开, 露出新画面
  await Promise.all(blocks.map(({ b, d }) => pop(b, d, false)));
  layer.remove();
}

// ---------------- 牌叠瞬移消失 ----------------

// 粒子数量倍率: 觉得卡就调小, 想更多就调大
const PARTICLES = 2;
const VOID = ["#cc66ff", "#a43cf0", "#e9a8ff", "#7a2bd1", "#f2c6ff"];
const rnd = (a, b) => a + Math.random() * (b - a);

// 一颗像素粒子: 从 (x,y) 出发, 位移 (dx,dy), 慢慢淡出
function particle(x, y, dx, dy, dur, delay = 0, palette = VOID) {
  const p = document.createElement("div");
  const size = Math.round(rnd(7, 16));
  const c = palette[Math.floor(Math.random() * palette.length)];
  p.className = "void-p";
  p.style.cssText = `left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px;background:${c};box-shadow:0 0 ${size}px ${c}`;
  $fx.append(p);
  return p
    .animate(
      [
        { transform: "translate(0,0) scale(1)", opacity: 0 },
        { opacity: 1, offset: 0.15 },
        { transform: `translate(${dx}px,${dy}px) scale(0.3)`, opacity: 0 },
      ],
      { duration: dur, delay, easing: "cubic-bezier(.2,.6,.4,1)", fill: "forwards" },
    )
    .finished.then(() => p.remove());
}

// 向四周炸开, 带一点向上飘
function burst(x, y, n, spread = 170) {
  const list = [flash(x, y)];
  for (let i = 0; i < n; i++) {
    const a = rnd(0, Math.PI * 2);
    const r = rnd(spread * 0.3, spread);
    list.push(particle(x + rnd(-40, 40), y + rnd(-60, 60), Math.cos(a) * r, Math.sin(a) * r - rnd(20, 90), rnd(500, 950), rnd(0, 120)));
  }
  return Promise.all(list);
}

// 瞬移瞬间的一团紫光
function flash(x, y) {
  const f = document.createElement("div");
  f.className = "void-flash";
  f.style.cssText = `left:${x - 160}px;top:${y - 200}px`;
  $fx.append(f);
  return f
    .animate([{ opacity: 0.9, transform: "scale(0.4)" }, { opacity: 0, transform: "scale(1.2)" }], { duration: 450, easing: "ease-out", fill: "forwards" })
    .finished.then(() => f.remove());
}

// 从四周吸进来
function charge(x, y, n, radius = 240, dur = 520) {
  const list = [];
  for (let i = 0; i < n; i++) {
    const a = rnd(0, Math.PI * 2);
    const r = rnd(radius * 0.6, radius);
    list.push(particle(x + Math.cos(a) * r, y + Math.sin(a) * r, -Math.cos(a) * r, -Math.sin(a) * r, dur, rnd(0, dur * 0.5)));
  }
  return Promise.all(list);
}

// 把整叠牌一起变换: 位移(dx,dy)是画面像素, 叠加在每张牌原来的位置上
function moveDeck(deck, from, to, duration, easing = "linear") {
  const tf = (st) => (el) => `${el._t ?? el.style.transform} translate(${st.dx / DECK_SCALE}px,${st.dy / DECK_SCALE}px) scale(${st.sx},${st.sy})`;
  return Promise.all(
    deck.map((el) =>
      anim(el, [{ transform: tf(from)(el), opacity: from.o }, { transform: tf(to)(el), opacity: to.o }], { duration, easing }),
    ),
  );
}

// 牌叠: 粒子聚集 → 压成一条线消失 → 在别处闪现 → 再闪一次 → 彻底消失
async function teleportAway(deck) {
  if (!deck.length) return;
  const st = (dx, dy, sx, sy, o) => ({ dx, dy, sx, sy, o });

  // 聚气: 两波粒子吸进来, 牌叠越抖越厉害
  const P = (n) => Math.round(n * PARTICLES);
  const ch = Promise.all([charge(DECK.x, DECK.y, P(90), 320, 600), charge(DECK.x, DECK.y, P(70), 230, 500), charge(DECK.x, DECK.y, P(40), 400, 650)]);
  let prev = st(0, 0, 1, 1, 1);
  for (let i = 0; i < 9; i++) {
    const a = 2 + i * 0.9;
    const j = st(rnd(-a, a), rnd(-a, a), 1, 1, 1);
    await moveDeck(deck, prev, j, 65);
    prev = j;
  }
  await moveDeck(deck, prev, st(0, 0, 1, 1, 1), 40);
  await ch;

  // 原地压成竖线消失, 炸开一大团紫光, 剩下的粒子慢慢往上飘
  const boom = Promise.all([burst(DECK.x, DECK.y, P(160), 300), burst(DECK.x, DECK.y, P(50), 140), rising(DECK.x, DECK.y, P(80))]);
  await moveDeck(deck, st(0, 0, 1, 1, 1), st(0, 0, 0.03, 1.35, 0), 150, "ease-in");
  await sleep(350); // 粒子还在飘, 不用等它们飘完就可以翻牌
  return boom;
}

// 往上飘散的粒子
function rising(x, y, n) {
  const list = [];
  for (let i = 0; i < n; i++) {
    list.push(particle(x + rnd(-150, 150), y + rnd(-170, 170), rnd(-40, 40), -rnd(120, 300), rnd(900, 1500), rnd(0, 400)));
  }
  return Promise.all(list);
}

// 牌叠落地时扬起的灰
const DUST = ["#9aa0ad", "#6c7280", "#c3c7d0"];
function dust(x, y, n) {
  const list = [];
  for (let i = 0; i < n; i++) {
    const dir = Math.random() < 0.5 ? -1 : 1;
    list.push(particle(x + rnd(-120, 120), y, dir * rnd(60, 220), -rnd(10, 70), rnd(400, 700), 0, DUST));
  }
  return Promise.all(list);
}

// 刚进入选卡画面: 牌叠出现 → 鸽尾洗牌 → 发牌
async function doDeal() {
  const indices = lastSnap.state.display.map((_, i) => i);
  const rect = slotRect(indices[0]);
  if (!rect) {
    indices.forEach((i) => hiddenSlots.delete(i));
    return;
  }
  const deck = makeDeck(rect, Math.max(12, indices.length + 2));
  // 从屏幕上方掉下来, 落地压扁一下, 弹两下
  const drop = (dy, sx = 1, sy = 1) => (el) => `${el.style.transform} translate(0px, ${dy / DECK_SCALE}px) scale(${sx},${sy})`;
  const bottom = DECK.y + (rect.h * DECK_SCALE) / 2;
  setTimeout(() => dust(DECK.x, bottom, 40), 420);
  await Promise.all(
    deck.map((el) =>
      anim(
        el,
        [
          { transform: drop(-1100)(el), offset: 0, easing: "cubic-bezier(.55,0,1,.45)" },
          { transform: drop(0)(el), offset: 0.46 },
          { transform: drop(12, 1.06, 0.88)(el), offset: 0.53, easing: "ease-out" },
          { transform: drop(-70)(el), offset: 0.72, easing: "ease-in" },
          { transform: drop(0)(el), offset: 0.86 },
          { transform: drop(-14)(el), offset: 0.93, easing: "ease-in" },
          { transform: drop(0)(el), offset: 1 },
        ],
        { duration: 950 },
      ),
    ),
  );
  await sleep(300);
  const order = await riffle(deck, rect);
  await sleep(150);
  await dealTo(order, indices);
}

// Shuffle: 剩下的牌翻到背面聚拢到中央 → 鸽尾洗牌 → 发到空位
async function doShuffle(item) {
  const indices = [...hiddenSlots].sort((a, b) => a - b);
  const rect = item.ghosts[0]?.rect ?? slotRect(indices[0]);
  if (!rect) {
    item.ghosts.forEach((g) => g.el.remove());
    indices.forEach((i) => hiddenSlots.delete(i));
    return;
  }

  // 聚拢
  await Promise.all(
    item.ghosts.map(({ el, rect: r }, k) => {
      el.style.zIndex = String(DECK_Z + k);
      const inner = el.querySelector(".flip-inner");
      return Promise.all([
        anim(el, [{ transform: "translate(0,0) scale(1)" }, { transform: toDeck(r, `translateY(${-k * 3}px)`) }], {
          duration: 600,
          delay: k * 70,
          easing: "cubic-bezier(.4,0,.2,1)",
        }),
        anim(inner, [{ transform: "rotateY(0deg)" }, { transform: "rotateY(180deg)" }], { duration: 400, delay: k * 70, easing: "ease-in-out" }),
      ]);
    }),
  );

  // 残影换成标准牌叠(都是牌背, 看起来一样), 再洗牌、发牌
  item.ghosts.forEach((g) => g.el.remove());
  const deck = makeDeck(rect, Math.max(item.ghosts.length, indices.length, 8));
  await sleep(150);
  const order = await riffle(deck, rect);
  await sleep(150);
  await dealTo(order, indices);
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
  if (index >= 0 && ((flipping && flipping.index === index) || hiddenSlots.has(index))) cls.push("flying");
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
