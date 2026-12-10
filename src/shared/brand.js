// 末地尖塔杯的标志: 像素风的三根黑曜石尖塔 + 顶上的紫色晶石。
// 大屏、导播画面、牌背都用这一个图形, 改这里就全部一起改。

export const EVENT_NAME = "末地尖塔杯";
export const EVENT_SLOGAN = "想躺平，但床被禁了";

// 像素图: 每个字符是一格, "." 透明
const ROWS = [
  "..........................................",
  "....S................h..............S.....",
  "...................ghLhg..................",
  "..........S.........hLh...........S.......",
  ".....................h....................",
  "..................kOOOOk..................",
  "..................kOoOOk..................",
  ".....h............kOOOOk.......S..........",
  "...ghLhg..........kOOoOk.....h............",
  "....hLh...........kOOOOk...ghLhg..........",
  ".....h............kOoOOk....hLh...........",
  "...kOOOk..........kOOOOk.....h............",
  "...kOoOk..........kOOOOk...kOOOk..........",
  "...kOOOk..........kOOoOk...kOOOk..........",
  "...kOOOk..........kOOOOk...kOoOk..........",
  "...kOOok..........kOoOOk...kOOOk..........",
  "...kOOOk..........kOOOOk...kOOOk..........",
  "...kOOOk..........kOOOOk...kOOok..........",
  "...kOoOk..........kOOOOk...kOOOk..........",
  "...kOOOk..........kOOoOk...kOOOk..........",
  "EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE",
  "EeEEEEeEEEEEEeEEEEEEEEeEEEEEEEeEEEEEEeEEEE",
];
const PALETTE = {
  k: "#3b2a5c", // 黑曜石亮边
  O: "#1d1430", // 黑曜石
  o: "#5a3f8a", // 黑曜石反光
  h: "#cc66ff", // 晶石
  L: "#fbe8ff", // 晶石高光
  g: "#7a2bd1", // 晶石外圈
  S: "#a35bd6", // 星星
  E: "#e3dd9e", // 末地石
  e: "#bdb46f", // 末地石斑点
};

// 晶石和星星单独分组, 方便加动画(见 display.css 的 .emblem 部分)
const GEM = new Set(["h", "L", "g"]);
const GLOWS = [
  [5.5, 9.5, 4],
  [21.5, 2.5, 5],
  [29.5, 10, 4],
];
const gemIndex = (x) => (x < 12 ? 0 : x < 26 ? 1 : 2);

let cached = null;
export function emblemSVG() {
  if (cached) return cached;
  const base = [];
  const stars = [];
  const gems = [[], [], []];
  ROWS.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      let end = x + 1;
      while (end < row.length && row[end] === ch) end++;
      if (PALETTE[ch]) {
        const r = `<rect x="${x}" y="${y}" width="${end - x}" height="1" fill="${PALETTE[ch]}"/>`;
        if (GEM.has(ch)) gems[gemIndex(x)].push(r);
        else if (ch === "S") stars.push(`<rect class="star" x="${x}" y="${y}" width="1" height="1" fill="${PALETTE[ch]}" style="--d:${(stars.length * 0.7) % 2.6}s"/>`);
        else base.push(r);
      }
      x = end;
    }
  });
  const w = ROWS[0].length;
  const h = ROWS.length;
  // 晶石: 柔和的光晕(呼吸) + 像素本体(上下浮动、偶尔变亮)
  const gemGroups = gems
    .map(
      (rects, k) => `<g class="gem" style="--d:${-k * 0.9}s">
        <circle class="glow" cx="${GLOWS[k][0]}" cy="${GLOWS[k][1]}" r="${GLOWS[k][2]}" fill="url(#eg)"/>
        <g shape-rendering="crispEdges">${rects.join("")}</g>
      </g>`,
    )
    .join("");
  cached = `<svg class="emblem" viewBox="0 0 ${w} ${h}" style="overflow:visible" aria-hidden="true">
    <defs><radialGradient id="eg"><stop offset="0" stop-color="#cc66ff" stop-opacity=".75"/><stop offset="1" stop-color="#cc66ff" stop-opacity="0"/></radialGradient></defs>
    <g shape-rendering="crispEdges">${base.join("")}${stars.join("")}</g>${gemGroups}</svg>`;
  return cached;
}

// 横版标题: 标志 + 大字 + 副标题
export function wordmarkHTML(name = EVENT_NAME, slogan = EVENT_SLOGAN, cls = "") {
  return `<div class="wordmark ${cls}">
    ${emblemSVG()}
    <div class="wm-text">
      <div class="wm-name">${name}</div>
      ${slogan ? `<div class="wm-slogan">${slogan}</div>` : ""}
    </div>
  </div>`;
}
