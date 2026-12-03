// 可设种子的伪随机数生成器(mulberry32)。
// 随机数状态存在 state.rng 里, 所以"同一个种子 + 同一份操作日志"一定能重放出完全一样的结果。

// 把任意种子(数字或字符串)转成 32 位整数
export function toSeed(seed) {
  if (typeof seed === "number") return seed | 0;
  // 字符串用 FNV-1a 哈希
  let h = 0x811c9dc5;
  for (const ch of String(seed)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193);
  }
  return h | 0;
}

// 返回 [0, 1) 之间的随机数, 并更新 st.rng
export function nextFloat(st) {
  let t = (st.rng = (st.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// 返回 0..n-1 之间的随机整数
export function randInt(st, n) {
  return Math.floor(nextFloat(st) * n);
}

// Fisher-Yates 洗牌(原地修改数组)
export function shuffleInPlace(st, arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randInt(st, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
