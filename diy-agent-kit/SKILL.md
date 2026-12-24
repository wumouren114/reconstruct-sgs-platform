---
name: noname-sgs-diy-general
description: 将用户自然语言描述的三国杀 DIY 武将，转化为符合无名杀（Noname）现代工程规范、可运行、带 AI 估值且通过 lint/类型检查的独立扩展代码。
---

# 三国杀 DIY 造将 Skill（Noname 现代架构版）

本规范用于将自然语言描述的「三国杀 DIY 武将 / 技能」高质量、零猜测地转化为无名杀（Noname）独立扩展源码。

配套参考文档（编写前必查）：
- 术语与钩子映射：`trigger-glossary.md`
- 真实源码范例库：`skill-patterns.md`
- 引擎官方文档：`noname/AGENTS.md`、`noname/docs/lib-skill-format.md`、`noname/docs/async-guide.md`、`noname/docs/direct-to-cost-guide.md`、`noname/docs/player-event-object-parameters.md`

---

## 一、标准造将 SOP（自然语言 → 可运行扩展）

按以下 6 步顺序执行，禁止跳步或凭记忆编造 API：

### Step 1：需求拆解与规则澄清
将用户的自然语言描述拆解为结构化规格：
1. **武将元数据**：英文 ID（建议带扩展前缀如 `diy_xxx` 避免与本体重名）、中文名、势力（`wei` / `shu` / `wu` / `qun` / `jin` / `shen` 等）、性别（`male` / `female`）、体力值（`hp` / `maxHp` / `hujia`）、称号（可选）。
2. **逐技能拆解**：
   - **技能类型**：主动技 / 触发技 / 锁定技 / 限定技 / 觉醒技 / 转换技 / 转化技（`viewAs`） / 规则修改技（`mod`） / 组合子技能（`group` + `subSkill`）。
   - **触发时机与角色视角**：精确对齐 `trigger-glossary.md`（区分 `player` / `source` / `target` / `global`，区分 `Before` / `Begin` / `Begin1~4` / `End` / `After`）。
   - **发动频次限制**：`usable: 1`（出牌阶段限一次）、`round: 1`（每轮限一次）、临时标记子技能（`addTempSkill(..., "phaseChange")` 控制每回合/每阶段限一次）。
   - **代价与效果拆分**：若为非强制触发技且涉及选牌/选目标/选选项，优先拆分 `async cost` + `async content`（详见 `direct-to-cost-guide.md`）。
   - **状态持久化**：标记（`mark` / `addMark` / `markAuto`）、扣置牌（`addToExpansion`）、失去技能时的清理（`onremove: true` 或自定义 `onremove`）。
   - **边界条件**：目标已阵亡（`isIn()`）、空手牌/无可弃牌、对自己发动、连环传导伤害（`event.notLink()`）、伤害值为 0、多段伤害（`getIndex`）、防止无限递归触发。

### Step 2：确认目标扩展与脚手架
1. 独立扩展统一放在 `noname/packages/extension/<extName>/`。
2. 新建扩展时优先使用官方脚手架：
   ```bash
   pnpm --dir noname init:extension <extName> --author <author>
   ```
3. 检查 `packages/extension/<extName>/package.json`：
   - 必须包含 `"type": "module"`；
   - 建议补充 `"lint": "pnpm eslint src/**"` 以便接入根目录 `pnpm lint`；
   - 新建扩展后执行一次 `pnpm install` 注册 workspace 依赖。
4. 开发联调时 `pnpm dev` 会自动执行 `pnpm -F ./packages/extension/** build:watch`，实时将 `src/index.ts` 编译输出到 `apps/core/extension/<extName>/extension.js`。

### Step 3：查阅真实源码与类型定义（零猜测原则）
- 遇到不确定的事件名、参数对象字段或 `get.*` / `lib.filter.*` 工具函数，**必须先查阅**：
  - `noname/apps/core/noname/library/element/Player/type.d.ts`（`Player` 事件对象参数权威清单）
  - `noname/apps/core/character/standard/skill.js` 与 `skill-patterns.md`
- 禁止编造不存在的触发名或旧式魔改写法。

### Step 4：按规范编写武将、技能与翻译
在扩展的 `package`（或拆分模块再由 `src/index.ts` 汇总）中定义：
1. `character.character`：使用现代对象格式定义武将（`sex`, `group`, `hp`, `skills` 等）。
2. `character.translate`：武将中文名与称号。
3. `skill.skill`：所有主技能与依赖子技能（子技能尽量收拢在 `subSkill` 中）。
4. `skill.translate`：每个技能必须同时提供 `skillId`（中文名）与 `skillId_info`（与实现严格一致的技能描述文案）。

### Step 5：强制编写基础 AI 估值与决策权重
**硬性规定：每个新技能必须同步编写基础 `ai` 配置（以及主动技/选牌/选目标的 `check` / `ai` 回调），确保内置 AI 能正常使用和应对该武将。**

最低配置标准：
- **主动技（`enable: "phaseUse"`）**：
  - 必须配置 `ai.order`（使用优先级，如回复/过牌/增益通常 `6–10`，输出通常 `4–7`，拆牌/摸牌制衡通常 `1–5`）；
  - 必须配置 `ai.result.player` 和/或 `ai.result.target`（返回正数表示正面收益，负数表示负面收益；对敌方造成伤害/弃牌返回负值，对友方回复/摸牌返回正值）；
  - 若有 `filterCard`，必须配置 `check(card)`（如 `6 - get.value(card)`）；
  - 合理设置 `ai.threaten`（威胁度，默认 1，核心收益/回复/控场技可设 `1.2–2.0`）。
- **触发技（`trigger`）**：
  - 普通询问技（无 `cost` 且非 `forced`）：必须配置 `check(event, player)`（如判断 `get.attitude(player, event.player)` 或收益条件）；
  - 带 `cost` 触发技：在 `cost` 内的 `chooseTarget` / `chooseCard` / `chooseToDiscard` / `chooseControl` 中显式设置 `ai`（或 `ai1` / `ai2`）；
  - 卖血/防御/受伤收益技：配置 `ai.maixie` / `ai.maixie_defend` 及 `ai.effect.target(card, player, target)`；
  - 改判技：配置 `ai.rejudge: true` 与 `ai.tag: { rejudge: 1 }`。
- **转化技（`viewAs`）**：
  - 当【杀】/【闪】/【桃】/【无懈】使用时，必须配置对应的 `ai.respondSha` / `ai.respondShan` / `ai.save` / `ai.wuxie` 以及 `ai.skillTagFilter(player)`（无可用牌时返回 `false`）和 `check(card)`。

### Step 6：构建、Lint 与边界自检
交付前必须全部通过下方「四、交付前必做检查清单」。

---

## 二、无名杀强制代码规范

严格遵循 `noname/AGENTS.md`：

1. **TypeScript 与模块规范**：
   - 继承根目录 `tsconfig.json` 严格模式；扩展入口使用 `import { lib, game, ui, get, ai, _status } from "noname";`；
   - `package.json` 必须声明 `"type": "module"`。
2. **格式与缩进**：
   - 严格使用 **Tab 字符** 缩进（禁止空格缩进）；
   - UTF-8 编码，LF 换行符，语句保留分号，ES5 尾随逗号。
3. **强制 Async Content**：
   - 所有技能 `content` / `cost` 必须写成 `async content(event, trigger, player)` / `async cost(event, trigger, player)`；
   - **严禁**使用老旧的 `"step 0"` / `"step 1"` 状态机写法；
   - **严禁**在 `Async Content` 中使用 `event.goto()`、`event.redo()`、`event.finish()`：循环改用 `for` / `while`，提前结束直接 `return;`（且不要 `return` 事件或 Promise，必须返回时用 `return void await ...`）；
   - 需要读取子事件结果时使用 `await xxx.forResult()` 并解构 `{ bool, cards, targets, links, control }`。
4. **强制 Player 事件对象参数规范**：
   - 优先使用具名对象参数调用 `Player` 事件方法（如 `await player.gain({ cards, source, animate: "giveAuto" })`、`await target.damage({ source: player, num: 1 })`）；
   - 允许保留官方单数字简写：`draw(2)`、`damage(1)`、`recover(1)`、`loseMaxHp(1)`、`gainMaxHp(1)`；
   - 严禁混用对象参数与旧式位置参数；复数字段（`cards`、`targets`、`gaintag`）必须传数组。
5. **cost 与 content 拆分规范**：
   - 非强制触发技需要选目标/选牌/选选项时，用 `async cost` 替代 `direct: true`；
   - `cost` 内必须将结果赋值给 `event.result`，只透传 `targets`、`cards`、`cost_data`；
   - `cost` 内使用 `chooseToDiscard` / `discardPlayerCard` / `gainPlayerCard` 时必须设 `chooseonly: true`，并在 `content` 中补做实际弃牌/获得操作，确保技能日志先于牌移动；
   - `cost` 内取技能名用 `event.skill`（不要用 `event.name`，后者为 `${skill}_cost`）。
6. **禁止侵入核心与闭包陷阱**：
   - 禁止修改引擎私有状态或直接改动 `apps/core/noname/` 底层代码来实现普通 DIY 武将；
   - 技能回调函数内不要捕获模块顶层可变闭包变量（联机序列化函数体时会丢失外层作用域），状态统一存在 `player.storage`、`player.addMark`、`event` 或子技能中。

---

## 三、常见坑点与防御性编程

| 风险场景 | 正确处理方式 |
| --- | --- |
| 触发技造成无限递归（如摸牌触发摸牌、受伤触发受伤） | 检查 `event.getParent()` 来源、加 `usable`/`round`、或添加临时标记子技能 `addTempSkill("xxx_used", "phaseChange")` |
| 空目标 / 阵亡目标崩溃 | `filter` 与 `content` 中校验 `target?.isIn()`、`event.source?.isIn()`、`event.targets?.length` |
| 空牌堆 / 无牌可弃可获得 | 使用 `player.hasCards("he")`、`target.hasGainableCards(player, "he")`、`player.countDiscardableCards(player, "h")` |
| 失去牌时机漏监听 | 监听失去手牌/装备牌必须同时监听 `player: "loseAfter"` 与 `global: ["equipAfter", "addJudgeAfter", "gainAfter", "loseAsyncAfter", "addToExpansionAfter"]`，并用 `event.getl(player)` 判断 |
| 满血回复无效果却白白触发 | 仅回复类技能在 `filter` 中判断 `player.isDamaged()`（若同时有摸牌等其他收益则按文案决定是否允许满血发动） |
| 限定技/觉醒技重复发动 | 在 `content` 开头第一时间调用 `player.awakenSkill(event.name)` |
| 技能被移除后残留标记/扣置牌 | 配置 `onremove: true` 或自定义 `onremove(player, skill)` 清理 `storage` 与 `getExpansions(skill)` |

---

## 四、交付前必做检查清单

每次完成 DIY 武将或扩展修改后，逐项验证并向用户汇报结果：

1. **构建验证**：执行 `pnpm --dir noname -F @noname-extension/<extName> build`（或确认 `pnpm dev` watch 构建无报错），确认产物已生成到 `noname/apps/core/extension/<extName>/extension.js`。
2. **代码规范检查（ESLint）**：
   - 在 `noname/` 根目录执行 `pnpm lint`（以及对新增扩展路径执行 `pnpm eslint packages/extension/<extName>/src/**`），确保 0 error。
3. **类型检查**：
   - 确认 TypeScript 类型无错误（若扩展含 `tsconfig.json` 或由 `tsc --noEmit` 检查）。
4. **AI 完整度检查**：
   - 每个新技能均有合理的 `ai` 配置与选择回调评分，无空 `ai` 或恒返回 `0`/`false` 导致 AI 永不发动的问题。
5. **逻辑与边界检查**：
   - 无 `Step Content`、无 `event.goto`/`event.redo`/`event.finish`；
   - 无死循环、无空目标/阵亡目标未判空、无无限自触发；
   - 翻译键（武将名、技能名、技能 `_info`）齐全且与代码行为一致。
