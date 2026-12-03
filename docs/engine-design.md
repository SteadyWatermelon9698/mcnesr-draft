# 选卡引擎设计

> 本文档描述 BP / 选卡引擎（`src/engine/`）的技术路线。引擎只负责逻辑，不碰任何界面。
>
> 注：种子类型的参数叫 `seedType` 而不是 `type`，因为 `type` 已经用来表示操作类型了。

---

## 0. 核心思路：一个纯函数 + 一条操作日志

整个引擎的核心只有一个函数：

```js
const next = apply(state, action);   // 合法则返回新状态，不合法则抛出错误
```

- **state（状态）**：一个普通的 JS 对象，描述 BP 进行到当前这一刻的全部信息。
- **action（操作）**：一个普通的 JS 对象，描述某个玩家做了什么，比如 `{ type: "pickCard", player: "A", cardId: "melee_archer" }`。
- **apply**：先检查操作是否合法，合法就算出新状态。**不修改旧状态**，也不读写任何外部东西（网络、DOM、时间）。

再加上一条**操作日志**：

```js
log = [action1, action2, action3, ...]
state = log.reduce(apply, createInitialState(config));
```

这样设计的好处：

| 需求 | 怎么实现 |
|---|---|
| **撤销** | 去掉日志最后一条，从头重放 |
| **复盘 / 证明公平** | 公布随机种子和日志，任何人都能重放出一模一样的过程 |
| **同步到 OBS 展示页** | 状态是普通对象，直接 `JSON.stringify` 发过去 |
| **测试** | 给定状态 + 操作，断言结果，不需要浏览器 |
| **自动模拟器** | 不停地随机挑一个合法操作 `apply`，跑几千局找 bug |

实现上，`apply` 内部先 `structuredClone(state)` 复制一份，再修改副本，最简单也不容易出错。

---

## 1. 随机数

`Math.random()` 无法复现，所以引擎内部用一个**可设种子的伪随机数生成器**（例如 mulberry32，十几行代码，网上有现成实现）。

- 随机数生成器的内部状态（一个整数）**存在 state 里**：`state.rng`。
- 每次需要随机（抽签、洗牌、抽待选区）时，从 `state.rng` 取数并更新它。
- 因为 rng 是状态的一部分，重放日志时随机结果完全一样。

---

## 2. 状态（快照里有什么）

```js
{
  phase: "seedBan",            // 当前阶段，见第 3 节
  rng: 123456789,              // 随机数生成器状态

  config: {
    startPoints: 3,            // BO3 时由外层传入剩余总积分
    displaySize: 8,            // BO3 为 10
    maxSlots: 3,
    rounds: 3,
  },

  first: "A",                  // 先手（种子选择方）；后手 = 另一个
  seed: {
    types: ["村庄+岩浆湖", ...],   // 5 种
    bans: [],                  // 按顺序记录 { player, type }
    chosen: null,
  },

  pool: ["stone_age", ...],    // 卡池：不在待选区、也没被选走的卡 id
  display: [                   // 待选区
    { cardId: "melee_archer", vetoed: false },
    ...
  ],

  players: {
    A: {
      points: 3,               // 剩余可用积分（负费卡会让它增加）
      slotsUsed: 0,
      cards: [                 // 已拥有的卡"实例"，见下方说明
        { uid: 1, cardId: "no_tnt", via: "pick", cancelled: false },
      ],
      extraNextTurn: 0,        // 投资未来：下个回合额外可选张数
      unlimitedNextTurn: false // 破釜沉舟：下个回合不限张数
    },
    B: { ... },
  },

  draft: {
    round: 1,                  // 1..3
    turn: "B",                 // 当前轮到谁（每回合后手先选）
    picksLeft: 1,              // 本次轮到时还能选几张（破釜沉舟时为 Infinity）
    unlimited: false,          // 本次轮到时是否不受 3 张上限限制
    pickedThisRound: { A: false, B: false },
  },

  reseedBy: null,              // 斗转星移持有者（后打出的覆盖前面的）
  nextUid: 2,                  // 给卡实例分配编号
}
```

### 为什么要有"卡实例"

同一张卡可能被双方都拥有（std::copy），而净化需要精确地指出"取消对方的**哪一张**"。所以玩家手里存的不是卡 id，而是带唯一编号 `uid` 的实例：

- `via`：这张卡是怎么来的（`pick` 直接选 / `tutor` 通晓万物 / `copy` std::copy），方便展示和复盘。
- `cancelled`：是否被净化。算分时跳过被净化的实例。
- 效果的"自己/对方"永远以**实例的拥有者**为准，std::copy 的视角问题就自动解决了。

### 积分的处理

只存**剩余可用积分** `points`：
- 选一张费用为 `c` 的卡：要求 `c <= points`，然后 `points -= c`。
- 负费卡（`c < 0`）自然让 `points` 增加，不需要特殊处理。
- 唯一例外：std::copy 复制负费卡时**不加分**。

---

## 3. 阶段

```
setup → seedBan → seedPick → draft ──┬──────────────→ done
                     ↑               │
                     └── (斗转星移) ──┘
```

| 阶段 | 允许的操作 | 结束条件 → 下一阶段 |
|---|---|---|
| `setup` | `start` | 抽签决定先手 → `seedBan` |
| `seedBan` | `banSeed` | 双方各禁一种（先手先禁）→ `seedPick` |
| `seedPick` | `pickSeed` | 先手选定 → 第一次进入时抽待选区，进入 `draft`；斗转星移重选时进入 `done` |
| `draft` | `pickCard`、`pass` | 满足任一结束条件（见下）→ 有斗转星移则回到 `seedBan`（清空禁用，先手 = `reseedBy`），否则 → `done` |
| `done` | 无 | 输出最终结果给计时 / 算分模块 |

**选卡结束条件**（任一满足）：
1. 第 3 回合结束；
2. 同一回合双方 `pickedThisRound` 都是 `false`（都跳过）；
3. 双方都没有合法操作（拿满或积分不够）；
4. 待选区没有可选的牌。

### 回合推进

```
一个回合 = 后手的一次轮到 + 先手的一次轮到

轮到某人时：
  picksLeft = 1 + extraNextTurn，若 unlimitedNextTurn 则为 Infinity
  （然后把 extraNextTurn / unlimitedNextTurn 清零）
  若此人没有任何合法的选卡 → 自动跳过

这次轮到在以下情况结束：
  - 玩家 pass
  - picksLeft 用完

结束后：
  若当前是后手 → 轮到先手
  若当前是先手 → 检查选卡结束条件；没结束就 round + 1，轮到后手
```

自动跳过就是"一方拿满后另一方可以继续选"的实现方式。

---

## 4. 操作

| 操作 | 参数 | 不合法的情况 |
|---|---|---|
| `start` | `{ seed, firstOverride? }` | 不在 `setup` 阶段 |
| `banSeed` | `{ player, seedType }` | 不在 `seedBan`；没轮到此人；`type` 不存在或已被禁 |
| `pickSeed` | `{ player, seedType }` | 不在 `seedPick`；此人不是先手；`type` 已被禁 |
| `pickCard` | `{ player, cardId, params? }` | 见下方 |
| `pass` | `{ player }` | 不在 `draft`；没轮到此人 |

`pickCard` 不合法的情况：
- 不在 `draft`，或者没轮到此人；
- 那张牌不在待选区，或者已被戛然而止禁用；
- `picksLeft` 为 0；
- 需要的牌位不够（普通卡 1 个；通晓万物 / std::copy 2 个），且本次轮到不是 `unlimited`；
- 总费用超过 `points`（通晓万物要算上目标卡的费用）；
- 即时类卡的 `params` 缺失或无效（见第 5 节）。

**撤销不是一个操作**，而是在日志层面去掉最后一条再重放，引擎本身不用管。

---

## 5. 特殊卡：效果处理表

### 思路

大部分卡在选卡阶段**什么都不做**（只是被记到玩家手里，比赛结束后算分时才生效）。只有少数卡选中时要改动状态。所以用一张**查找表**，按卡 id 注册处理函数：

```js
const onPick = {
  veto:     (state, player, params) => { ... },
  shuffle:  (state, player, params) => { ... },
  tutor:    (state, player, params) => { ... },
  std_copy: (state, player, params) => { ... },
  invest:   (state, player)         => { state.players[player].extraNextTurn += 1; },
  all_in:   (state, player)         => { state.players[player].unlimitedNextTurn = true; },
  reseed:   (state, player)         => { state.reseedBy = player; },
  cleanse:  (state, player, params) => { ... },
};
```

`pickCard` 的通用流程：

```
1. 校验（第 4 节）
2. 从待选区移除这张牌，加到玩家 cards，扣积分、加牌位、picksLeft - 1
3. 如果 onPick[cardId] 存在 → 调用它
4. 判断这次轮到是否结束
```

这样，加一张新卡通常只需要改 `cards.json`；只有新卡带选卡阶段的特殊效果时，才需要在表里加一个函数。`category` 字段可以用来快速判断"这张卡需不需要 params"。

### 需要目标的卡：目标跟着操作一起传

戛然而止、通晓万物、std::copy、净化都需要指定目标。有两种做法：

- **A. 两步走**：先选卡，状态进入"等待选择目标"，再发一个选目标的操作。
- **B. 一步到位**：选卡操作里直接带上目标，例如 `{ type: "pickCard", player: "A", cardId: "veto", params: { target: "melee_archer" } }`。

**推荐 B**：一个操作就是一个完整的、不可分割的动作，校验能一次做完，撤销也只撤一步，状态里不需要"等待中"这种中间态。界面层负责在玩家点下卡之后弹出目标选择框，选完再一起发给引擎。

### 每张特殊卡的处理

**戛然而止 `veto`**
- params：`{ target: 待选区下标 }`
- 校验：目标存在、没被禁用。
- 效果：`display[target].vetoed = true`。
- 注意：校验时下标要按"这张戛然而止已经被拿走之后"的待选区来算，或者统一用卡 id 当目标，避免下标错位。**建议目标一律用卡 id 或 uid，不用下标。**

**Shuffle `shuffle`**
- params：无
- 效果：待选区剩下的牌全部放回 `pool`（清除禁用标记），洗牌，再从 `pool` 抽出同样数量的牌。卡池不够就能抽多少抽多少。

**关于套娃**：每张卡只有一张，通晓万物和 std::copy 被选走之后就不在卡池里了，所以通晓万物拿不到通晓万物，std::copy 也一样，递归自然有上限。但交叉嵌套仍然可能出现：A 用 std::copy 复制 B 的通晓万物，再从卡池通晓出一张戛然而止。这时一共占 3 个牌位（std::copy、复制出的通晓万物、通晓出的卡），**校验时要把整条链上的牌位和费用加起来一起检查**。

**通晓万物 `tutor`**
- params：`{ target: 卡池里的卡 id, targetParams? }`
- 校验：目标在 `pool` 里；`tutor 费用 + 目标费用 <= points`；剩余牌位 ≥ 2（`unlimited` 时不限）。
- 效果：把目标从 `pool` 移到玩家手里（`via: "tutor"`），扣费用，占 1 个牌位。**如果目标本身也有 `onPick`，就用 `targetParams` 递归调用一次**（比如通晓出一张戛然而止，就要同时指定它禁哪张）。
- 通晓出的负费卡照常加分（规则只限制了 std::copy）。

**std::copy `std_copy`**
- params：`{ target: 对方某张卡实例的 uid, targetParams? }`
- 校验：目标是对方的、未被净化的实例；剩余牌位 ≥ 2。
- 效果：给自己加一个同 `cardId` 的新实例（`via: "copy"`），占 1 个牌位。被复制的卡**费用不扣**（std::copy 固定 2 费），**负费不加分**。如果被复制的卡有 `onPick`，同样递归调用（复制 Shuffle 就再洗一次，复制投资未来就是自己下回合多选一张，复制斗转星移就把 `reseedBy` 改成自己）。

**投资未来 / 破釜沉舟**
- 只设一个标记，在**下一次轮到这个玩家时**才读取。如果之后没有轮到他（回合已结束），标记就自然作废，正好符合"之后没有回合则作废"的规则，不需要额外处理。

**斗转星移 `reseed`**
- 只记录 `reseedBy = player`。后打出的会覆盖前面的，正好实现"以后打出的为准"。
- 选卡结束时检查：不为 `null` 就进入新一轮种子 BP。

**净化 `cleanse`**
- params：`{ target: 对方某张卡实例的 uid }`，**选净化时就必须指定目标**，只能净化对手已经选了的卡。
- 校验：目标是对方的、未被净化的实例，并且它的作用对象是自己（`target` 为 `opponent` 的罚时禁用类、设置类、计时修正类）。对方手里没有可净化的卡时，净化不能被选。
- 效果：`target.cancelled = true`。
- std::copy 复制对方的净化时，同样要在 `targetParams` 里指定要净化的目标。

---

## 6. 文件结构

```
src/engine/
  index.js        对外只暴露 createInitialState、apply、getLegalActions
  rng.js          可设种子的随机数生成器 + 洗牌
  state.js        createInitialState(config, cards)
  apply.js        按 action.type 分发，调用各个处理函数
  seed.js         banSeed / pickSeed
  draft.js        pickCard / pass / 回合推进 / 结束条件
  effects.js      onPick 查找表
  validate.js     各操作的合法性检查
tests/
  draft.test.js   用 Node 自带的 node:test，不需要装任何依赖
  simulate.js     随机模拟器
```

`getLegalActions(state)` 很值得实现：它返回当前所有合法操作。界面可以用它决定哪些按钮可以点，模拟器用它来随机挑操作，"有没有合法操作 → 自动跳过"也直接用它判断。

---

## 7. 必须写测试的边界情况

- 后手首选；每回合最多 1 张；第 3 回合后结束
- 同一回合双方都跳过 → 立即结束
- 一方拿满后，另一方仍能继续选（自动跳过拿满的一方）
- 负费卡增加积分；积分不够时不能选
- 投资未来在第 3 回合被选 → 作废，不报错
- 破釜沉舟那一回合可以超过 3 张
- 破釜沉舟 + Shuffle 连用
- 戛然而止禁用的牌不能被选；Shuffle 后禁用失效
- 通晓万物需要 2 个牌位；目标费用计入；通晓出戛然而止要连带指定目标
- std::copy 复制负费卡不加分；复制 Shuffle 再洗一次；复制斗转星移改由复制者先禁
- 双方都有斗转星移，以后打出的为准
- 净化只能选对方已选的、作用于自己的卡；对方没有可净化的卡时不能选净化
- std::copy 复制对方的通晓万物：3 个牌位一起校验
- 同一个随机种子 + 同一份日志 → 结果完全一样

---

## 8. 已确认的规则细节

- 每张卡只有一张，通晓万物和 std::copy 无法拿到自己，嵌套深度自然有限。
- 净化在选卡时就要指定目标，只能净化对手已选的卡。
- 戛然而止可以禁用任意一张未被禁用的待选牌，包括对手买不起的牌。

---

## 9. 建议的实现顺序

1. `rng.js` + `state.js`：能创建初始状态、洗牌
2. 种子 BP：`banSeed`、`pickSeed`，并写测试
3. 最简单的选卡：只支持普通卡和 `pass`，把回合推进和结束条件做对
4. 负费卡、投资未来、破釜沉舟
5. 戛然而止、Shuffle
6. 通晓万物、std::copy（最复杂，放最后）
7. 斗转星移、净化
8. `getLegalActions` + 随机模拟器
