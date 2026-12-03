// 展示画面和控制面板之间的同步。
//
// 控制面板每次操作后发布一份"快照"(snapshot):
// { v, title, names, scene, allSeeds, series, state, updatedAt }
//
// 两条通道同时用:
// 1. 本地服务器(server.js): POST /api/state, 展示画面用 EventSource 订阅 /api/events。
//    OBS 和普通浏览器是两个独立程序, 只能靠这条通道同步。
// 2. BroadcastChannel: 同一个浏览器里的页面之间直接同步(没开服务器时也能用)。

const CHANNEL = "mcnesr-draft";
const channel = "BroadcastChannel" in window ? new BroadcastChannel(CHANNEL) : null;

// 控制面板调用: 发布快照。返回 Promise<boolean>, 表示服务器是否收到
export async function publish(snapshot) {
  channel?.postMessage(snapshot);
  try {
    const res = await fetch("/api/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(snapshot),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// 展示画面调用: 订阅快照。onStatus(connected) 报告和服务器的连接状态
export function subscribe(onSnapshot, onStatus = () => {}) {
  let last = 0;
  const accept = (snap) => {
    if (!snap || !snap.state) return;
    // 两条通道可能都送来同一份快照, 只要更新的
    if (snap.updatedAt && snap.updatedAt < last) return;
    last = snap.updatedAt ?? last;
    onSnapshot(snap);
  };

  if (channel) channel.onmessage = (e) => accept(e.data);

  if ("EventSource" in window) {
    const es = new EventSource("/api/events");
    es.onopen = () => onStatus(true);
    es.onerror = () => onStatus(false);
    es.onmessage = (e) => {
      try {
        accept(JSON.parse(e.data));
      } catch {
        // 忽略坏数据
      }
    };
  }
}
