# 无名杀现代 Async Content 源码范例库

> 以下 10 个范例全部摘自本仓库真实源码（`noname/apps/core/character/`），覆盖造将最常见的 8 类机制，均采用现代 `Async Content`、具名对象参数与标准 `ai` 配置。

---

## 范例 1：主动技（出牌阶段限一次 + 选牌过牌）— 孙权〖制衡〗

- **真实路径**：`noname/apps/core/character/standard/skill.js`（`zhiheng`）
- **机制类型**：主动技（`enable: "phaseUse"`, `usable: 1`）
- **核心钩子**：`enable`、`usable`、`position`、`filterCard`、`selectCard`、`check`、`async content`、`ai.order`、`ai.result.player`

```js
zhiheng: {
	audio: 2,
	enable: "phaseUse",
	usable: 1,
	position: "he",
	filterCard: true,
	selectCard: [1, Infinity],
	allowChooseAll: true,
	prompt: "弃置任意张牌并摸等量的牌",
	check(card) {
		let player = get.player();
		if (get.position(card) === "e") {
			let subs = get.subtypes(card);
			if (subs.includes("equip2") || subs.includes("equip3")) {
				return player.getHp() - get.value(card);
			}
		}
		return 6 - get.value(card);
	},
	async content(event, trigger, player) {
		await player.draw(event.cards.length);
	},
	ai: {
		order: 1,
		result: {
			player: 1,
		},
		threaten: 1.5,
	},
},
```

---

## 范例 2：主动技（选牌 + 选目标 + 回复）— 孙尚香〖结姻〗

- **真实路径**：`noname/apps/core/character/standard/skill.js`（`jieyin`）
- **机制类型**：主动技（多牌 + 条件目标筛选 + 双向回复）
- **核心钩子**：`selectCard: 2`、`filterTarget`、`ai.order`、`ai.result.player` / `ai.result.target`

```js
jieyin: {
	audio: 2,
	enable: "phaseUse",
	filterCard: true,
	usable: 1,
	selectCard: 2,
	check(card) {
		const player = get.owner(card);
		if (player == null) return 0;
		if (player.countCards("h") > player.hp) return 8 - get.value(card);
		if (player.hp < player.maxHp) return 6 - get.value(card);
		return 4 - get.value(card);
	},
	filterTarget(card, player, target) {
		if (!target.hasSex("male")) return false;
		if (target.hp >= target.maxHp) return false;
		if (target === player) return false;
		return true;
	},
	async content(event, trigger, player) {
		await player.recover();
		await event.target.recover();
	},
	ai: {
		order: 5.5,
		result: {
			player(player) {
				if (player.hp < player.maxHp) return 4;
				if (player.countCards("h") > player.hp) return 0;
				return -1;
			},
			target: 4,
		},
		threaten: 2,
	},
},
```

---

## 范例 3：带代价触发技（`cost` / `content` 拆分 + `chooseonly`）— 标乐进〖骁果〗

- **真实路径**：`noname/apps/core/character/standard/skill.js`（`stdxiaoguo`）
- **机制类型**：触发技（其他角色结束阶段弃牌威慑）
- **核心钩子**：`trigger: { global: "phaseJieshuBegin" }`、`async cost` + `chooseToDiscard({ chooseonly: true })`、`logTarget`、`async content`

```js
stdxiaoguo: {
	audio: "xiaoguo",
	trigger: { global: "phaseJieshuBegin" },
	filter(event, player) {
		return (
			event.player.isIn() &&
			event.player !== player &&
			player.hasCards("h", card => {
				if (_status.connectMode) return true;
				return get.type(card) === "basic" && lib.filter.cardDiscardable(card, player);
			})
		);
	},
	async cost(event, trigger, player) {
		const target = trigger.player;
		event.result = await player
			.chooseToDiscard({
				prompt: get.prompt(event.skill),
				filterCard(card) {
					return get.type(card) === "basic";
				},
				chooseonly: true,
				ai(card) {
					return get.event().eff - get.useful(card);
				},
			})
			.set("eff", target.hasSkillTag("noe") ? get.attitude(_status.event.player, target) : get.damageEffect(target, player, _status.event.player))
			.forResult();
	},
	logTarget: "player",
	async content(event, trigger, player) {
		const target = trigger.player;
		await player.discard({
			cards: event.cards,
			discarder: player,
		});
		const { bool } = await target
			.chooseToDiscard({
				prompt: "弃置一张装备牌，或受到1点伤害",
				filterCard: get.filter({ type: "equip" }),
				position: "he",
				ai(card) {
					if (get.event().damage > 0) return 0;
					return -get.event().damage - get.value(card);
				},
			})
			.set("damage", get.damageEffect(target, player, target))
			.forResult();
		if (!bool) {
			await target.damage();
		}
	},
},
```

---

## 范例 4：锁定技（每阶段限一次 + 临时状态子技能）— 标潘凤〖狂斧〗

- **真实路径**：`noname/apps/core/character/standard/skill.js`（`stdkuangfu`）
- **机制类型**：锁定技（`forced: true` + `subSkill` 限次标记）
- **核心钩子**：`trigger: { source: "damageSource" }`、`forced: true`、`addTempSkill(..., "phaseChange")`、`charlotte: true`

```js
stdkuangfu: {
	audio: "xinkuangfu",
	trigger: { source: "damageSource" },
	forced: true,
	filter(event, player) {
		if (player.hasSkill("stdkuangfu_used")) return false;
		return player.isPhaseUsing() && event.card && event.card.name === "sha" && event.player !== player && event.player.isIn();
	},
	async content(event, trigger, player) {
		player.addTempSkill("stdkuangfu_used", "phaseChange");
		if (trigger.player.hp < player.hp) {
			await player.draw(2);
		} else {
			await player.loseHp();
		}
	},
	ai: {
		halfneg: true,
	},
	subSkill: {
		used: {
			charlotte: true,
		},
	},
},
```

---

## 范例 5：限定技（扣置牌到武将牌上 + 临时全局光环）— 关羽〖忠义〗

- **真实路径**：`noname/apps/core/character/standard/skill.js`（`zhongyi` + `zhongyi2`）
- **机制类型**：限定技（`limited: true` + `addToExpansion` + `onremove` 清理）
- **核心钩子**：`limited: true`、`skillAnimation: true`、`player.awakenSkill(event.name)`、`addToExpansion`、`onremove`

```js
zhongyi: {
	audio: 2,
	enable: "phaseUse",
	limited: true,
	skillAnimation: true,
	animationColor: "orange",
	filterCard: true,
	position: "he",
	filter(event, player) {
		return player.hasCards("he");
	},
	discard: false,
	lose: false,
	async content(event, trigger, player) {
		player.awakenSkill(event.name);
		player.addTempSkill("zhongyi2", "roundStart");
		await player.addToExpansion({
			cards: event.cards,
			source: player,
			animate: "give",
			gaintag: ["zhongyi2"],
		});
	},
},
zhongyi2: {
	trigger: { global: "damageBegin1" },
	forced: true,
	popup: false,
	logTarget: "source",
	sourceSkill: "zhongyi",
	filter(event, player) {
		return event.source?.isFriendOf(player) && event.getParent()?.name === "sha";
	},
	async content(event, trigger, player) {
		trigger.num++;
	},
	intro: { content: "expansion", markcount: "expansion" },
	onremove(player, skill) {
		const cards = player.getExpansions(skill);
		if (cards.length) {
			player.loseToDiscardpile({ cards });
		}
	},
},
```

---

## 范例 6：觉醒技（减体力上限 + 摸牌 + 替换技能）— 陆抗〖破势〗

- **真实路径**：`noname/apps/core/character/shenhua/skill.js`（`drlt_poshi`）
- **机制类型**：觉醒技（`juexingji: true`）
- **核心钩子**：`juexingji: true`、`forced: true`、`derivation`、`player.awakenSkill(event.name)`、`player.changeSkills`

```js
drlt_poshi: {
	audio: 2,
	skillAnimation: true,
	animationColor: "wood",
	trigger: { player: "phaseZhunbeiBegin" },
	forced: true,
	juexingji: true,
	derivation: ["drlt_huairou"],
	filter(event, player) {
		return !player.hasEnabledSlot() || player.hp == 1;
	},
	async content(event, trigger, player) {
		player.awakenSkill(event.name);
		await player.loseMaxHp();
		const num = player.maxHp - player.countCards("h");
		if (num > 0) {
			await player.draw(num);
		}
		await player.changeSkills(["drlt_huairou"], ["drlt_jueyan"]);
	},
},
```

---

## 范例 7：转化技（`viewAs` + 组合 `subSkill`）— 关羽〖武圣〗与赵云〖龙胆〗

- **真实路径**：`noname/apps/core/character/standard/skill.js`（`wusheng`、`longdan`）
- **机制类型**：转化技（单向转化 & 双向 `group` + `subSkill` 转化）
- **核心钩子**：`enable: ["chooseToRespond", "chooseToUse"]`、`viewAs`、`viewAsFilter`、`ai.respondSha`、`ai.skillTagFilter`

```js
wusheng: {
	audio: 2,
	enable: ["chooseToRespond", "chooseToUse"],
	filterCard(card, player) {
		return get.color(card) === "red";
	},
	position: "hes",
	viewAs: { name: "sha" },
	viewAsFilter(player) {
		if (!player.hasCards("hes", { color: "red" })) {
			return false;
		}
	},
	prompt: "将一张红色牌当杀使用或打出",
	check(card) {
		const val = get.value(card);
		if (get.event().name === "chooseToRespond") {
			return 1 / Math.max(0.1, val);
		}
		return 5 - val;
	},
	ai: {
		skillTagFilter(player) {
			if (!player.hasCards("hes", { color: "red" })) {
				return false;
			}
		},
		respondSha: true,
	},
},
```

---

## 范例 8：标记技与转换技（`mark` + `markAuto` + `zhuanhuanji`）— 凌操/界高顺等模式（王平/高览〖拒战〗）

- **真实路径**：`noname/apps/core/character/shenhua/skill.js`（`nzry_juzhan`）
- **机制类型**：标记技 + 转换技 + 目标封锁子技能
- **核心钩子**：`mark: true`、`zhuanhuanji: true`、`marktext: "☯"`、`changeZhuanhuanji`、`markAuto`、`mod.playerEnabled`

```js
nzry_juzhan: {
	mark: true,
	zhuanhuanji: true,
	marktext: "☯",
	intro: {
		content(storage) {
			if (storage) {
				return "当你使用【杀】指定一名角色为目标后，你可以获得其一张牌，然后你本回合内不能再对其使用牌";
			}
			return "当你成为其他角色【杀】的目标后，你可以与其各摸一张牌，然后其本回合内不能再对你使用牌";
		},
	},
	trigger: {
		player: "useCardToPlayered",
		target: "useCardToTargeted",
	},
	filter(event, player) {
		if (event.card.name != "sha") return false;
		if (!player.storage.nzry_juzhan) return player != event.player;
		return player == event.player && event.target.countGainableCards(player, "he");
	},
	logTarget(event, player) {
		return player.storage.nzry_juzhan ? event.target : event.player;
	},
	check(event, player) {
		const target = get.info("nzry_juzhan").logTarget(event, player);
		return get.attitude(player, target) < 0;
	},
	async content(event, trigger, player) {
		const { name: skill } = event;
		const target = get.info(skill).logTarget(trigger, player);
		player.changeZhuanhuanji(skill);
		const storage = player.storage[skill];
		const list = [player, target];
		if (storage) {
			await game.asyncDraw([player, target].sortBySeat());
			await game.delayx();
			list.reverse();
		} else {
			await player.gainPlayerCard(target, "he", true);
		}
		list[0].addTempSkill(skill + "_effect");
		list[0].markAuto(skill + "_effect", [list[1]]);
	},
	subSkill: {
		effect: {
			charlotte: true,
			onremove: true,
			mod: {
				playerEnabled(card, player, target) {
					if (player.getStorage("nzry_juzhan_effect").includes(target)) {
						return false;
					}
				},
			},
			intro: { content: "本回合不能对$使用牌" },
		},
	},
},
```

---

## 范例 9：改判技（监听 `global: "judge"` + 打出替换判定牌）— 司马懿〖鬼才〗

- **真实路径**：`noname/apps/core/character/standard/skill.js`（`guicai`）
- **机制类型**：改判技
- **核心钩子**：`trigger: { global: "judge" }`、`trigger.judge(card) - trigger.judge(judging)`、`popup: false`、`player.respond`、替换 `trigger.player.judging[0]`、`ai.rejudge`

```js
guicai: {
	audio: 2,
	trigger: { global: "judge" },
	preHidden: true,
	filter(event, player) {
		return player.hasCards(get.mode() === "guozhan" ? "hes" : "hs");
	},
	async cost(event, trigger, player) {
		event.result = await player
			.chooseCard({
				prompt: `${get.translation(trigger.player)}的${trigger.judgestr || ""}判定为${get.translation(trigger.player.judging[0])}，${get.prompt(event.skill)}`,
				filterCard(card) {
					const player = get.player();
					const mod2 = game.checkMod(card, player, "unchanged", "cardEnabled2", player);
					if (mod2 !== "unchanged") return !!mod2;
					const mod = game.checkMod(card, player, "unchanged", "cardRespondable", player);
					if (mod !== "unchanged") return !!mod;
					return true;
				},
				position: get.mode() === "guozhan" ? "hes" : "hs",
				ai(card) {
					const trigger = get.event().getTrigger();
					const { player, judging } = get.event();
					const result = trigger.judge(card) - trigger.judge(judging);
					const attitude = get.attitude(player, trigger.player);
					const val = get.value(card) / (get.subtype(card) == "equip2" ? 2 : 4);
					if (attitude == 0 || result == 0) return 0;
					return attitude > 0 ? result - val : -result - val;
				},
			})
			.set("judging", trigger.player.judging[0])
			.setHiddenSkill(event.skill)
			.forResult();
	},
	popup: false,
	async content(event, trigger, player) {
		const next = player.respond({
			cards: event.cards,
			skill: event.name,
			highlight: true,
			noOrdering: true,
		});
		await next;
		const { cards } = next;
		if (cards?.length) {
			await game.cardsDiscard(trigger.player.judging[0]);
			trigger.player.judging[0] = cards[0];
			trigger.orderingCards.addArray(cards);
			game.log(trigger.player, "的判定牌改为", cards);
			await game.delay(2);
		}
	},
	ai: {
		rejudge: true,
		tag: { rejudge: 1 },
	},
},
```

---

## 范例 10：全局规则修改技（`mod`）与标准失牌监听 — 〖咆哮〗/〖马术〗/〖奇才〗/〖连营〗

- **真实路径**：`noname/apps/core/character/standard/skill.js`（`paoxiao`、`mashu`、`qicai`、`lianying`）
- **机制类型**：规则修改技（`mod`）+ 完整失牌时机监听模板
- **核心钩子**：`mod.cardUsable`、`mod.globalFrom`、`mod.targetInRange`、`event.getl(player)`

```js
// 1) 无限出杀（mod.cardUsable）
paoxiao: {
	mod: {
		cardUsable(card, player, num) {
			if (card.name == "sha") return Infinity;
		},
	},
},

// 2) 距离 -1（mod.globalFrom）
mashu: {
	mod: {
		globalFrom(from, to, distance) {
			return distance - 1;
		},
	},
},

// 3) 锦囊无距离限制（mod.targetInRange）
qicai: {
	mod: {
		targetInRange(card, player, target, now) {
			if (["trick", "delay"].includes(get.type(card))) return true;
		},
	},
},

// 4) 失去最后手牌摸牌（标准失牌多时机监听 + event.getl）
lianying: {
	audio: 2,
	trigger: {
		player: "loseAfter",
		global: ["equipAfter", "addJudgeAfter", "gainAfter", "loseAsyncAfter", "addToExpansionAfter"],
	},
	frequent: true,
	filter(event, player) {
		if (player.hasCards("h")) return false;
		const evt = event.getl(player);
		return evt && evt.player === player && evt.hs && evt.hs.length > 0;
	},
	async content(event, trigger, player) {
		await player.draw();
	},
	ai: {
		threaten: 0.8,
		noh: true,
		freeSha: true,
		freeShan: true,
		skillTagFilter(player) {
			if (player.countCards("h") !== 1) return false;
		},
	},
},
```
