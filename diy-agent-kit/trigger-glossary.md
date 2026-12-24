# 三国杀术语 → 无名杀（Noname）API 对照表

> 本文所有时机名、方法名与属性均核对自 `noname/apps/core/noname/library/element/content.ts`、`Player/type.d.ts`、`docs/lib-skill-format.md` 及 `apps/core/character/standard/skill.js`。

---

## 一、技能类型与发动频次

| 三国杀常见文案 | 无名杀字段 / 写法 | 说明 |
| --- | --- | --- |
| 出牌阶段限一次 | `enable: "phaseUse", usable: 1` | 主动技，每出牌阶段最多发动 1 次 |
| 出牌阶段限 N 次 | `enable: "phaseUse", usable: N` | 主动技 |
| 每回合限一次（触发技） | `usable: 1` 或 `player.addTempSkill("xxx_used")` | 临时技能默认在当前回合结束后自动移除 |
| 每阶段限一次（触发技） | `player.addTempSkill("xxx_used", "phaseChange")` | 配合 `subSkill: { used: { charlotte: true } }` |
| 每轮限一次 | `round: 1` | 按大轮次（`roundStart`）重置 |
| 锁定技 | `forced: true`（或纯 `mod` 技能） | `forced: true` 默认同时令 `locked: true` |
| 非锁定技但默认不询问直接进 `content` | 优先用 `async cost` 拆分 | 避免滥用 `direct: true` |
| 限定技 | `limited: true, skillAnimation: true, animationColor: "orange"` | `content` 开头必须调用 `player.awakenSkill(event.name)` |
| 觉醒技 | `juexingji: true, forced: true, skillAnimation: true, derivation: [...]` | `content` 开头调用 `player.awakenSkill(event.name)` |
| 转换技 | `zhuanhuanji: true, mark: true, marktext: "☯"` | `content` 中调用 `player.changeZhuanhuanji(skill)` 切换阴阳 |
| 主公技 | `zhuSkill: true` | `filter` 中检查 `player.hasZhuSkill("skillName")` |

---

## 二、回合与阶段时机（`trigger`）

> 视角选择：`player` 表示“你的回合/阶段”，`global` 表示“一名角色的回合/阶段”。

| 三国杀文案 | 无名杀时机名 | 常见操作 |
| --- | --- | --- |
| 回合开始前 | `phaseBefore` | 可 `trigger.cancel()` 跳过整个回合 |
| 回合开始时 | `phaseBegin` | 回合最开始（准备阶段之前） |
| 准备阶段开始时 | `phaseZhunbeiBegin` | 最常见“准备阶段”时机（如洛神、观星、觉醒） |
| 判定阶段开始前 / 开始时 | `phaseJudgeBefore` / `phaseJudgeBegin` | `trigger.cancel()` 可跳过判定阶段 |
| 摸牌阶段开始前 | `phaseDrawBefore` | `trigger.cancel()` 跳过摸牌阶段 |
| 摸牌阶段（放弃摸牌/改摸牌行为） | `phaseDrawBegin1` | 检查 `!event.numFixed`，可用 `trigger.changeToZero()` |
| 摸牌阶段（多摸/少摸 N 张牌） | `phaseDrawBegin2` | 检查 `!event.numFixed`，修改 `trigger.num += N` / `trigger.num--` |
| 出牌阶段开始前 / 开始时 / 结束时 | `phaseUseBefore` / `phaseUseBegin` / `phaseUseEnd` | `phaseUseBefore` 可跳过出牌阶段 |
| 弃牌阶段开始前 / 开始时 / 结束时 | `phaseDiscardBefore` / `phaseDiscardBegin` / `phaseDiscardEnd` | 如克己：`phaseDiscardBefore` + `trigger.cancel()` |
| 结束阶段开始时 | `phaseJieshuBegin` | 最常见“结束阶段”时机（如闭月、骁果） |
| 回合结束时 / 结束后 | `phaseEnd` / `phaseAfter` | `phaseEnd` 仍在回合内，`phaseAfter` 已离开回合 |
| 每轮开始时 | `global: "roundStart"` | 全场新的一轮开始 |

---

## 三、伤害、体力与濒死时机

| 三国杀文案 | 无名杀 `trigger` 写法 | 常用事件属性与操作 |
| --- | --- | --- |
| 造成伤害时（增伤/改属性） | `{ source: "damageBegin1" }` | `trigger.num++`；判断是否非传导：`event.notLink()` |
| 受到伤害时（减伤/防止） | `{ player: "damageBegin3" }` 或 `"damageBegin4"` | 减伤 `trigger.num--`；防止 `trigger.cancel()` |
| 造成伤害后 | `{ source: "damageSource" }` | `trigger.player` 为受伤者，`trigger.num` 为伤害值，`trigger.card` 为伤害牌 |
| 受到伤害后（卖血） | `{ player: "damageEnd" }` | 需按伤害点数发动多次时加 `getIndex(event) { return event.num; }`；伤害来源为 `trigger.source` |
| 失去体力后 | `{ player: "loseHpEnd" }` | `trigger.num` 为失去体力值 |
| 回复体力后 | `{ player: "recoverEnd" }` | `trigger.num` 为回复值，可配 `getIndex(event) { return event.num || 1; }` |
| 进入濒死状态时 | `{ player: "dying" }` / `{ global: "dying" }` | `trigger.player` 为濒死角色；求桃响应在 `enable: "chooseToUse"` 中用 `event.type == "dying"` 判断 |
| 濒死求桃（将牌当【桃】救人） | `enable: "chooseToUse", viewAs: { name: "tao" }` | `filter(event, player)` 中可限制 `event.type == "dying"` 或 `player != _status.currentPhase` |
| 死亡时 / 杀死一名角色后 | `{ player: "die" }` / `{ source: "dieAfter" }` | `trigger.source` 为击杀者，`trigger.player` 为阵亡者 |

---

## 四、使用、打出、目标与失牌时机

| 三国杀文案 | 无名杀 `trigger` 写法 | 说明 |
| --- | --- | --- |
| 使用牌时（刚声明/结算前） | `{ player: "useCard" }` / `{ player: "useCard1" }` / `{ player: "useCard2" }` | `useCard2` 常用于增加/减少目标；`useCard` 常用于如集智摸牌 |
| 使用牌指定目标后（逐目标） | `{ player: "useCardToPlayered" }` | `trigger.target` 为当前被指定的单个目标；不可响应：`trigger.getParent()?.directHit.add(trigger.target)` |
| 成为牌的目标时（可转移目标） | `{ target: "useCardToTarget" }` | 如流离/同疾：修改 `trigger.getParent().targets` |
| 成为牌的目标后 | `{ target: "useCardToTargeted" }` | 目标已确定后触发 |
| 使用牌结算结束后 | `{ player: "useCardAfter" }` | 整张牌结算完毕 |
| 打出牌时 / 后 | `{ player: "respond" }` / `{ player: "respondAfter" }` | `trigger.card` 为打出的牌 |
| 失去手牌/装备牌后（重要！） | `{ player: "loseAfter", global: ["equipAfter", "addJudgeAfter", "gainAfter", "loseAsyncAfter", "addToExpansionAfter"] }` | 必须通过 `const evt = event.getl(player);` 读取 `evt.hs`（失手牌）、`evt.es`（失装备）、`evt.cards2`（失手牌+装备） |
| 判定牌生效前（改判） | `{ global: "judge" }` | 替换 `trigger.player.judging[0]`，详见 `guicai` 范例 |
| 判定牌生效后 | `{ player: "judgeEnd" }` | `trigger.result.card`、`trigger.result.suit`、`trigger.result.color`、`trigger.result.number` |

---

## 五、视为使用 / 转化技（`viewAs`）

| 三国杀文案 | 无名杀写法 |
| --- | --- |
| 将一张红色牌当【杀】使用或打出 | `enable: ["chooseToUse", "chooseToRespond"], position: "hes", filterCard: card => get.color(card) === "red", viewAs: { name: "sha" }, viewAsFilter: player => player.hasCards("hes", { color: "red" })` |
| 将一张黑色手牌当【闪】使用或打出 | `enable: ["chooseToUse", "chooseToRespond"], position: "hs", filterCard: card => get.color(card) === "black", viewAs: { name: "shan" }` |
| 视为使用一张无实体牌的【杀】 | `filterCard: () => false, selectCard: -1, viewAs: { name: "sha" }` |
| 技能效果中“视为对目标使用一张【杀】” | `await player.useCard({ card: { name: "sha", isCard: true }, targets: [target], addCount: false })` |
| 选目标并视为使用某牌（不计次数） | `await player.chooseUseTarget({ card: { name: "sha", isCard: true }, addCount: false })` |

---

## 六、规则修改（`mod`）

| 三国杀文案 | `mod` 方法签名与返回值 |
| --- | --- |
| 你计算与其他角色的距离 -1 | `globalFrom(from, to, distance) { return distance - 1; }` |
| 其他角色计算与你的距离 +1 | `globalTo(from, to, distance) { return distance + 1; }` |
| 你的手牌上限 +N | `maxHandcard(player, num) { return num + N; }` |
| 你的手牌上限固定为 X | `maxHandcardFinal(player, num) { return X; }` |
| 出牌阶段使用【杀】次数 +1 / 无限制 | `cardUsable(card, player, num) { if (card.name === "sha") return num + 1; /* 或 Infinity */ }` |
| 使用某类牌无距离限制 | `targetInRange(card, player, target) { if (get.type(card) === "trick") return true; }` |
| 不能成为某牌的目标 | `targetEnabled(card, player, target) { if (card.name === "sha") return false; }` |
| 不能对某角色使用牌 | `playerEnabled(card, player, target) { if (...) return false; }` |
| 某牌不能被使用 / 打出 | `cardEnabled(card, player) { ... }` / `cardRespondable(card, player) { ... }` |
| 某牌不能被弃置 | `cardDiscardable(card, player) { ... }` |
| 某牌不计入手牌上限 | `ignoredHandcard(card, player) { if (...) return true; }` |

---

## 七、高频动作与交互原语（现代对象参数）

| 动作 | 推荐写法（Async Content） |
| --- | --- |
| 摸 N 张牌 | `await player.draw(N);` 或 `await player.draw({ num: N, bottom: true, visible: true });` |
| 回复 N 点体力 | `await player.recover(N);` 或 `await target.recover({ source: player, num: 1 });` |
| 造成 N 点伤害 | `await target.damage({ source: player, num: 1, nature: "fire" });` |
| 失去 N 点体力 | `await player.loseHp(1);` |
| 增减体力上限 | `await player.gainMaxHp(1);` / `await player.loseMaxHp(1);` |
| 获得牌 | `await player.gain({ cards, source, animate: "gain2" });` |
| 交给其他角色牌 | `await player.give(cards, target);` |
| 弃置指定牌 | `await player.discard({ cards, discarder: player });` |
| 询问弃置牌 | `const { bool, cards } = await player.chooseToDiscard({ prompt: "...", position: "he", selectCard: 1, ai: card => 6 - get.value(card) }).forResult();` |
| 询问选目标 | `const { bool, targets } = await player.chooseTarget({ prompt: "...", filterTarget: lib.filter.notMe, ai: target => get.attitude(player, target) }).forResult();` |
| 询问选牌并选目标 | `const { bool, cards, targets } = await player.chooseCardTarget({ prompt: "...", position: "he", filterCard: true, filterTarget: lib.filter.notMe, ai1: ..., ai2: ... }).forResult();` |
| 询问选择选项 | `const { control } = await player.chooseControl("选项A", "选项B").set("prompt", "...").forResult();` |
| 询问是否发动（简单确认） | `const { bool } = await player.chooseBool({ prompt: "..." }).forResult();` |
| 弃置/获得其他角色的牌 | `await player.discardPlayerCard({ target, position: "he", forced: true });` / `await player.gainPlayerCard({ target, position: "he", forced: true });` |
| 判定 | `const { bool, card } = await player.judge({ judge: card => (get.color(card) === "red" ? 2 : -2), judge2: result => result.bool }).forResult();` |
| 标记操作 | `player.addMark("skill", 1);` / `player.removeMark("skill", 1);` / `player.countMark("skill");` / `player.markAuto("skill", [target]);` |
| 扣置于武将牌上 | `await player.addToExpansion({ cards, source: player, animate: "give", gaintag: ["skill"] });` |
| 增删技能 / 临时技能 | `await player.changeSkills(["newSkill"], ["oldSkill"]);` / `player.addTempSkill("tmpSkill", "phaseChange");` |

---

## 八、常用查询工具（`get.*` / `lib.filter.*` / `game.*`）

- 牌属性：`get.name(card)`、`get.type(card)`（`"basic"` / `"trick"` / `"delay"` / `"equip"`）、`get.subtype(card)`（`"equip1"`~`"equip5"`）、`get.color(card)`（`"red"` / `"black"`）、`get.suit(card)`（`"spade"` / `"heart"` / `"club"` / `"diamond"`）、`get.number(card)`。
- 牌价值与AI：`get.value(card, player)`、`get.useful(card, player)`、`get.unuseful(card)`、`get.attitude(player, target)`（>0 友方，<0 敌方）、`get.damageEffect(target, source, viewer)`、`get.recoverEffect(target, source, viewer)`、`get.effect(target, card, source, viewer)`。
- 常用过滤：`lib.filter.notMe`、`lib.filter.cardDiscardable`、`lib.filter.cardRespondable`、`lib.filter.targetEnabled`。
- 角色查询：`player.isIn()`、`player.isDamaged()`、`player.hasCards("he")`、`player.countCards("h")`、`player.inRange(target)`、`player.getHistory("useCard", evt => ...)`、`game.hasPlayer(current => ...)`、`game.countPlayer(current => ...)`、`game.filterPlayer(current => ...)`。
