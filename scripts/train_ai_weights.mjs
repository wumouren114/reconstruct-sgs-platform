/**
 * 零 Token 纯本地 CPU 镜像自我博弈进化训练脚本
 *
 * 用法：
 *   1. 进化训练：
 *      node scripts/train_ai_weights.mjs --generations 8 --pop 5 --pairs 15 --mode 2v2 --workers 4
 *   2. 新大脑 vs 原始无名杀默认 AI 镜像对抗评测：
 *      node scripts/train_ai_weights.mjs --benchmark 20 --mode 2v2 --workers 4
 *
 * 特点：
 *   - 镜像公平对抗（1 Pair = 2 局）：完全相同武将阵容，第 1 局甲挂候选/乙挂基准，第 2 局镜像换边，彻底消除阵容与先手运气误差。
 *   - 支持按阵营/座位动态注入 _customAiWeights，无需反复重编扩展即可在同一批次内评估不同候选权重。
 *   - 晋级自动回写 noname/packages/extension/reconstruct_sgs/src/ai_weights.json，并记录迭代日志至 ai_training_log.json。
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const TARGET_URL = "http://127.0.0.1:8081/";
const WEIGHTS_JSON_PATH = path.resolve("noname/packages/extension/reconstruct_sgs/src/ai_weights.json");
const TRAINING_LOG_PATH = path.resolve("ai_training_log.json");

function parseCliArgs(argv) {
	const out = {};
	for (let i = 0; i < argv.length; i++) {
		const tok = argv[i];
		if (!tok.startsWith("--")) continue;
		const clean = tok.slice(2);
		if (clean.includes("=")) {
			const [k, v] = clean.split("=");
			out[k] = v;
		} else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
			out[clean] = argv[++i];
		} else {
			out[clean] = true;
		}
	}
	return out;
}

const cli = parseCliArgs(process.argv.slice(2));
const MODE = String(cli.mode || "2v2").toLowerCase(); // "2v2" | "doudizhu"
const GENERATIONS = Number(cli.generations || 4);
const POP_SIZE = Number(cli.pop || 4);
const PAIRS = Number(cli.pairs || 10);
const WORKERS = Number(cli.workers || 4);
const THRESHOLD = Number(cli.threshold || 0.54);
const BENCHMARK_GAMES = cli.benchmark ? Number(cli.benchmark) : 0;

const ROLE_MAP = {
	diy_jbhc_mou_xusheng: { role: "burst", dizhu: 1.2 },
	diy_whxh_zhangfei: { role: "burst", dizhu: 1.2 },
	diy_whxh_machao: { role: "burst", dizhu: 1.2 },
	diy_whxh_huangzhong: { role: "burst", dizhu: 0.4 },
	diy_jbhc_taishici: { role: "burst", dizhu: 0.5 },
	diy_cbfj_mou_huanggai: { role: "burst", dizhu: 1.2 },
	diy_cbfj_zhouyu: { role: "burst", dizhu: 1.2 },
	diy_wwqm_liru: { role: "burst", dizhu: 1.2 },
	diy_swyl_shen_xuyou: { role: "burst", dizhu: 1.2 },
	diy_xjyh_zhanghua: { role: "burst", dizhu: 1.2 },
	diy_dwhs_zhugeke: { role: "burst", dizhu: 0.4 },
	diy_wzlj_zhangliao: { role: "burst", dizhu: 1.2 },
	diy_xmfw_huangyueying: { role: "burst", dizhu: 1.2 },
	diy_xjyh_simazhao: { role: "burst", dizhu: 1.2 },
	diy_jbhc_sunshangxiang: { role: "burst", dizhu: 1.1 },
	diy_wzlj_yuejin: { role: "burst", dizhu: 1.2 },
	diy_whxh_zhaoyun: { role: "bruiser", dizhu: 1.2 },
	diy_jhbf_jiangwei: { role: "bruiser", dizhu: 1.2 },
	diy_jbhc_sunjian: { role: "bruiser", dizhu: 0 },
	diy_dwhs_mou_lukang: { role: "bruiser", dizhu: 1.2 },
	diy_cwwz_zhonghui: { role: "bruiser", dizhu: 1.2 },
	diy_jhbf_mouweiyan: { role: "bruiser", dizhu: 1.1 },
	diy_whxh_guanyu: { role: "bruiser", dizhu: 1.2 },
	diy_wzlj_yujin: { role: "bruiser", dizhu: 1.0 },
	diy_wzlj_xuhuang: { role: "bruiser", dizhu: 1.1 },
	diy_cwwz_xunxu: { role: "control", dizhu: 1.2 },
	diy_sftx_caocao: { role: "control", dizhu: 1.2 },
	diy_jhbf_feiyi: { role: "control", dizhu: 1.2 },
	diy_xmfw_majun: { role: "control", dizhu: 1.2 },
	diy_cbfj_pangtong: { role: "control", dizhu: 1.2 },
	diy_jhbf_mou_zhugeliang: { role: "control", dizhu: 1.2 },
	diy_sftx_sunquan: { role: "control", dizhu: 1.1 },
	diy_cwwz_zhongyao: { role: "control", dizhu: 0.8 },
	diy_xmfw_zhangling: { role: "control", dizhu: 0.8 },
	diy_jhbf_masu: { role: "control", dizhu: 1.1 },
	diy_cwwz_wanglang: { role: "control", dizhu: 0.8 },
	diy_dwhs_luxun: { role: "control", dizhu: 0 },
	diy_wzlj_zhanghe: { role: "control", dizhu: 0 },
	diy_xmfw_zuoci: { role: "control", dizhu: 0 },
	diy_wwqm_jiaxu: { role: "control", dizhu: 0.9 },
	diy_xjyh_yanghu: { role: "control", dizhu: 1.0 },
	diy_xjyh_wangyuanji: { role: "control", dizhu: 0.9 },
	diy_cwwz_zhenji: { role: "control", dizhu: 1.2 },
	diy_cbfj_lusu: { role: "control", dizhu: 0.9 },
	diy_swyl_shenmaliang: { role: "control", dizhu: 1.2 },
	diy_xjyh_simayi: { role: "control", dizhu: 1.2 },
	diy_nmrq_wutugu: { role: "bruiser", dizhu: 1.0 },
	diy_nmrq_zhurong: { role: "burst", dizhu: 1.1 },
	diy_nmrq_huaman: { role: "control", dizhu: 0.9 },
	diy_nmrq_menghuo: { role: "bruiser", dizhu: 1.2 },
	diy_swyl_shen_zhangjiao: { role: "combo", dizhu: 0 },
	diy_cwwz_dongzhao: { role: "combo", dizhu: 0 },
	diy_cwwz_xunyu: { role: "support", dizhu: 0 },
	diy_sftx_liubei: { role: "support", dizhu: 0 },
	diy_xjyh_limi: { role: "support", dizhu: 0 },
};

const ALL_GENERALS = Object.keys(ROLE_MAP);

const PARAM_BOUNDS = {
	focusTargetBonus: [0.4, 3.2],
	lethalBurstBonus: [0.6, 4.0],
	noShanAggression: [0.3, 3.0],
	noWuxieAggression: [0.3, 2.8],
	lowHpFinishWeight: [0.6, 3.5],
	antiCounterPenalty: [-3.5, -0.3],
	dismantleBeforeAttackWeight: [0.3, 3.0],
	saveDefensiveWeight: [0.5, 3.0],
	aoeNoWuxieBonus: [0.5, 2.5],
	equipArmorFocusPenalty: [-2.0, 0.0],
	handEmptyBonus: [0.3, 2.8],
	partnerSyncWeight: [0.2, 2.8],
	lethalThresholdMargin: [-0.8, 0.8],
	jiuLethalOrderBonus: [0.5, 3.8],
	discardDefenseBoost: [0.5, 3.0],
	discardOffensePenalty: [-2.0, 0.0],
	"roleThreat.burst": [0.7, 2.0],
	"roleThreat.bruiser": [0.6, 1.8],
	"roleThreat.control": [0.7, 1.9],
	"roleThreat.combo": [0.7, 2.0],
	"roleThreat.support": [0.5, 1.7],
};

const log = msg => process.stderr.write(`[TRAIN] ${msg}\n`);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function randn() {
	let u = 0;
	let v = 0;
	while (u === 0) u = Math.random();
	while (v === 0) v = Math.random();
	return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function clamp(v, lo, hi) {
	return Math.max(lo, Math.min(hi, v));
}

function round3(v) {
	return Math.round(v * 1000) / 1000;
}

function loadWeights() {
	return JSON.parse(fs.readFileSync(WEIGHTS_JSON_PATH, "utf8"));
}

function saveWeights(w) {
	fs.writeFileSync(WEIGHTS_JSON_PATH, JSON.stringify(w, null, "\t") + "\n", "utf8");
}

function mutateWeights(base, sigma = 0.16) {
	const next = JSON.parse(JSON.stringify(base));
	for (const [key, [lo, hi]] of Object.entries(PARAM_BOUNDS)) {
		const span = hi - lo;
		if (key.includes(".")) {
			const [p1, p2] = key.split(".");
			const cur = next[p1][p2];
			const mutated = clamp(cur + randn() * span * sigma * 0.5, lo, hi);
			next[p1][p2] = round3(mutated);
		} else {
			const cur = next[key];
			const mutated = clamp(cur + randn() * span * sigma * 0.5, lo, hi);
			next[key] = round3(mutated);
		}
	}
	return next;
}

function isPairLegal(a, b) {
	const ra = ROLE_MAP[a]?.role;
	const rb = ROLE_MAP[b]?.role;
	if (ra === "support" && rb === "support") return false;
	if ((ra === "support" && rb === "combo") || (rb === "support" && ra === "combo")) return false;
	if ((a === "diy_swyl_shen_zhangjiao" && b === "diy_xmfw_zuoci") || (b === "diy_swyl_shen_zhangjiao" && a === "diy_xmfw_zuoci")) return false;
	return true;
}

function sampleLineup(mode) {
	const pool = ALL_GENERALS.slice().sort(() => Math.random() - 0.5);
	if (mode === "doudizhu") {
		const dizhuPool = pool.filter(id => (ROLE_MAP[id]?.dizhu || 0) > 0);
		const dizhu = dizhuPool[Math.floor(Math.random() * dizhuPool.length)];
		const rest = pool.filter(id => id !== dizhu);
		for (let i = 0; i < rest.length - 1; i++) {
			for (let j = i + 1; j < rest.length; j++) {
				if (isPairLegal(rest[i], rest[j])) {
					return { mode: "doudizhu", dizhu, farmers: [rest[i], rest[j]] };
				}
			}
		}
		return { mode: "doudizhu", dizhu, farmers: [rest[0], rest[1]] };
	}
	for (let attempt = 0; attempt < 30; attempt++) {
		const q = ALL_GENERALS.slice().sort(() => Math.random() - 0.5).slice(0, 4);
		if (isPairLegal(q[0], q[1]) && isPairLegal(q[2], q[3])) {
			return { mode: "2v2", teamA: [q[0], q[1]], teamB: [q[2], q[3]] };
		}
	}
	return { mode: "2v2", teamA: [pool[0], pool[1]], teamB: [pool[2], pool[3]] };
}

class CDPClient {
	constructor(wsUrl) {
		this.ws = new WebSocket(wsUrl);
		this.nextId = 1;
		this.pending = new Map();
		this.errors = [];
		this.alerts = [];
	}
	async connect() {
		await new Promise((resolve, reject) => {
			this.ws.addEventListener("open", resolve, { once: true });
			this.ws.addEventListener("error", reject, { once: true });
		});
		this.ws.addEventListener("message", ev => {
			const msg = JSON.parse(ev.data.toString());
			if (msg.id && this.pending.has(msg.id)) {
				const { resolve, reject, timer } = this.pending.get(msg.id);
				clearTimeout(timer);
				this.pending.delete(msg.id);
				if (msg.error) reject(new Error(msg.error.message));
				else resolve(msg.result);
			} else if (msg.method === "Runtime.exceptionThrown") {
				const desc = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || "";
				this.errors.push(desc.split("\n")[0]);
			} else if (msg.method === "Page.javascriptDialogOpening") {
				const text = msg.params?.message || "";
				if (!text.includes("GPLv3")) {
					this.alerts.push(text.replace(/\n/g, " | ").slice(0, 200));
				}
				this.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
			}
		});
		await this.send("Runtime.enable");
		await this.send("Page.enable");
	}
	send(method, params = {}, timeoutMs = 25000) {
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new Error(`CDP timeout on ${method}`));
			}, timeoutMs);
			this.pending.set(id, { resolve, reject, timer });
			this.ws.send(JSON.stringify({ id, method, params }));
		});
	}
	async eval(expression) {
		const res = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
		if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
		return res.result?.value;
	}
	close() {
		try {
			this.ws.close();
		} catch {}
	}
}

async function waitForCDP(port, timeoutMs = 20000) {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		try {
			const res = await fetch(`http://127.0.0.1:${port}/json/list`);
			const list = await res.json();
			const page = list.find(t => t.type === "page" && t.url.startsWith("http://127.0.0.1:8081"));
			if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
		} catch {}
		await sleep(300);
	}
	throw new Error(`CDP timeout on port ${port}`);
}

async function waitForNonameReady(cdp, timeoutMs = 45000) {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		try {
			const ok = await cdp.eval(`(async () => {
				const skipBtn = Array.from(document.querySelectorAll("#control .control, .control")).find(b => b.textContent && b.textContent.includes("跳过"));
				if (skipBtn) skipBtn.click();
				if (!globalThis.__noname && document.body && document.body.children.length > 0) globalThis.__noname = await import("/noname.js");
				const m = globalThis.__noname;
				if (m) {
					globalThis.lib = m.lib; globalThis.game = m.game; globalThis.ui = m.ui;
					globalThis.get = m.get; globalThis.ai = m.ai; globalThis._status = m._status;
				}
				return Boolean(m?.lib?.character && Object.keys(m.lib.character).length > 10 && m?.game && m?.ui && m?._status);
			})()`);
			if (ok) return;
		} catch {}
		await sleep(500);
	}
	throw new Error("Noname ready timeout");
}

/**
 * 运行单局镜像比赛
 * @param sideAWeights 阵营 A（2v2: side===true；斗地主: 地主）挂载权重（null 表示默认）
 * @param sideBWeights 阵营 B（2v2: side===false；斗地主: 农民）挂载权重
 * @param sideADisabled 阵营 A 是否关闭 ai_brain（供新大脑 vs 原版默认 AI 对抗）
 * @param sideBDisabled 阵营 B 是否关闭 ai_brain
 */
async function runMirrorGame(port, tag, lineup, sideAWeights, sideBWeights, sideADisabled = false, sideBDisabled = false, maxMs = 42000) {
	const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `noname-tr-${tag}-`));
	const edge = spawn(
		EDGE_PATH,
		[
			"--headless=new",
			`--remote-debugging-port=${port}`,
			`--user-data-dir=${userDataDir}`,
			"--disable-gpu",
			"--no-first-run",
			"--no-default-browser-check",
			"--autoplay-policy=no-user-gesture-required",
			"--mute-audio",
			"--disk-cache-size=1",
			"--media-cache-size=1",
			TARGET_URL,
		],
		{ stdio: "ignore" }
	);

	let cdp;
	try {
		const wsUrl = await waitForCDP(port);
		cdp = new CDPClient(wsUrl);
		await cdp.connect();
		await waitForNonameReady(cdp);

		const isDdz = lineup.mode === "doudizhu";
		await cdp.eval(`(async () => {
			if (${isDdz}) {
				await game.promises.saveConfig("mode", "doudizhu");
				await game.promises.saveConfig("doudizhu_mode", "normal", "doudizhu");
			} else {
				await game.promises.saveConfig("mode", "versus");
				await game.promises.saveConfig("versus_mode", "two", "versus");
			}
			await game.promises.saveConfig("extensions", ["reconstruct_sgs"]);
			await game.promises.saveConfig("extension_reconstruct_sgs_enable", true);
			await game.promises.saveConfig("characters", []);
			await game.promises.saveConfig("new_tutorial", true);
			await game.promises.saveConfig("change_card", "disabled");
			await game.promises.saveConfig("auto_confirm", true);
			await game.promises.saveConfig("skip_shan", true);
			await game.promises.saveConfig("animation", false);
			await game.promises.saveConfig("low_performance", true);
			await game.promises.saveConfig("duration", "10");
		})()`);
		await cdp.send("Page.reload", { ignoreCache: true });
		await sleep(1600);
		await waitForNonameReady(cdp);

		const expectedPlayers = isDdz ? 3 : 4;
		const prepStart = Date.now();
		while (Date.now() - prepStart < 18000) {
			const state = await cdp.eval(`(() => {
				const charBtns = document.querySelectorAll(".dialog .button.character");
				if (charBtns.length > 0 && (!_status.gameStarted || !game.me?.name)) charBtns[0].click();
				const okBtn = Array.from(document.querySelectorAll("#control .control, .control")).find(b => b.textContent && (b.textContent.includes("确定") || b.textContent.includes("叫地主") || b.textContent.includes("不叫")));
				if (okBtn && !_status.gameStarted) okBtn.click();
				return { started: Boolean(_status.gameStarted), players: game.players?.length || 0, meName: game.me?.name || null };
			})()`);
			if (state.started && state.players === expectedPlayers && state.meName) break;
			await sleep(350);
		}

		await cdp.eval(`(() => {
			const lineup = ${JSON.stringify(lineup)};
			const wA = ${JSON.stringify(sideAWeights)};
			const wB = ${JSON.stringify(sideBWeights)};
			const disA = ${JSON.stringify(sideADisabled)};
			const disB = ${JSON.stringify(sideBDisabled)};

			let teamAPlayers = [];
			let teamBPlayers = [];
			if (lineup.mode === "doudizhu") {
				const zhu = game.players.find(p => p.identity === "zhu") || game.players[0];
				const fans = game.players.filter(p => p !== zhu);
				zhu.init(lineup.dizhu);
				if (zhu.maxHp < 5) { zhu.maxHp += 1; zhu.hp += 1; zhu.update(); }
				if (fans[0]) fans[0].init(lineup.farmers[0]);
				if (fans[1]) fans[1].init(lineup.farmers[1]);
				teamAPlayers = [zhu];
				teamBPlayers = fans;
			} else {
				const sideTrue = game.players.filter(p => p.side === true);
				const sideFalse = game.players.filter(p => p.side === false);
				if (sideTrue.length === 2 && sideFalse.length === 2) {
					sideTrue[0].init(lineup.teamA[0]);
					sideTrue[1].init(lineup.teamA[1]);
					sideFalse[0].init(lineup.teamB[0]);
					sideFalse[1].init(lineup.teamB[1]);
					teamAPlayers = sideTrue;
					teamBPlayers = sideFalse;
				}
			}

			if (globalThis.__diyAiBrain?.setTeamWeights) {
				globalThis.__diyAiBrain.setTeamWeights(teamAPlayers, wA, disA);
				globalThis.__diyAiBrain.setTeamWeights(teamBPlayers, wB, disB);
			} else {
				for (const p of teamAPlayers) { p._customAiWeights = wA; p._diyAiBrainDisabled = disA; }
				for (const p of teamBPlayers) { p._customAiWeights = wB; p._diyAiBrainDisabled = disB; }
			}

			for (const p of game.players) {
				if (p.name === "diy_swyl_shen_zhangjiao" && !p.isOut()) {
					p.out("diy_swyl_wangyu");
					const host = game.players.find(q => q !== p && q.isIn() && !q.isDisabledJudge());
					if (host && !host.hasJudge("diy_shenzhangjiao_shandian")) {
						const ex = game.createCard2("diy_shenzhangjiao_shandian", "spade", 9);
						ex.storage = { diy_swyl_owner: p };
						p.storage.diy_swyl_shandian_card = ex;
						host.addJudge(ex, [ex]);
					}
				}
				if (p.name === "diy_sftx_caocao" && !p.storage.diy_dingzhi?.length) {
					const others = game.filterPlayer(q => q !== p && q.isAlive()).slice(0, 2);
					if (others.length === 2) {
						p.storage.diy_dingzhi = [p, ...others];
						p.storage.diy_dingzhi_tiers = { t3: false, t2: false, t1: false };
						lib.skill.diy_dingzhi.syncTiers(p);
					}
				}
			}
			game.delay = () => {};
			game.delayx = () => {};
			lib.config.duration = "10";
			if (!_status.auto) ui.click.auto();
		})()`);

		const startMs = Date.now();
		let lastPhase = -1;
		let stallTicks = 0;
		while (Date.now() - startMs < maxMs) {
			await sleep(1100);
			const tick = await cdp.eval(`(() => {
				if (!_status.auto) { try { ui.click.auto(); } catch {} }
				return { round: game.roundNumber || 1, phase: game.phaseNumber || 0, over: Boolean(_status.over) };
			})()`);
			if (tick.over) break;
			if (tick.phase === lastPhase) stallTicks++;
			else {
				stallTicks = 0;
				lastPhase = tick.phase;
			}
			if (stallTicks >= 12) break;
		}

		const res = await cdp.eval(`(() => {
			const allP = [...(game.players || []), ...(game.dead || [])];
			const finished = Boolean(_status.over);
			const isDdz = ${isDdz};
			let teamAWon = false;
			if (isDdz) {
				const zhu = allP.find(p => p.identity === "zhu");
				const fans = allP.filter(p => p.identity !== "zhu");
				if (finished) {
					teamAWon = Boolean(zhu && zhu.isAlive());
				} else {
					const zhuScore = zhu && zhu.isAlive() ? zhu.hp * 2.2 + zhu.countCards("h") * 0.4 : 0;
					const fanScore = fans.reduce((a, p) => a + (p.isAlive() ? p.hp * 2 + p.countCards("h") * 0.4 : 0), 0);
					teamAWon = zhuScore >= fanScore;
				}
			} else {
				const aliveSides = new Set(allP.filter(p => p.isAlive()).map(p => p.side));
				if (finished && aliveSides.size === 1) {
					teamAWon = aliveSides.has(true);
				} else {
					const sA = allP.filter(p => p.side === true).reduce((a, p) => a + (p.isAlive() ? p.hp * 2 + p.countCards("h") * 0.4 : 0), 0);
					const sB = allP.filter(p => p.side === false).reduce((a, p) => a + (p.isAlive() ? p.hp * 2 + p.countCards("h") * 0.4 : 0), 0);
					teamAWon = sA >= sB;
				}
			}
			const dmgA = allP.filter(p => (isDdz ? p.identity === "zhu" : p.side === true)).reduce((a, p) => a + (p.getAllHistory("sourceDamage") || []).reduce((s, e) => s + (e.num || 1), 0), 0);
			const dmgB = allP.filter(p => (isDdz ? p.identity !== "zhu" : p.side === false)).reduce((a, p) => a + (p.getAllHistory("sourceDamage") || []).reduce((s, e) => s + (e.num || 1), 0), 0);
			return { finished, teamAWon, dmgA, dmgB, round: game.roundNumber || 1 };
		})()`);

		return { ...res, errors: cdp.errors.length, errorList: cdp.errors.slice(0, 3), infraError: false };
	} catch (err) {
		return { finished: false, teamAWon: false, dmgA: 0, dmgB: 0, round: 0, errors: 0, errorList: [String(err?.message || err)], infraError: true };
	} finally {
		if (cdp) cdp.close();
		try {
			edge.kill("SIGKILL");
		} catch {}
		try {
			spawnSync("taskkill", ["/F", "/T", "/PID", String(edge.pid)], { stdio: "ignore" });
		} catch {}
		try {
			fs.rmSync(userDataDir, { recursive: true, force: true });
		} catch {}
	}
}

/**
 * 并行跑完 N 对镜像比赛（共 2N 局），返回候选方净胜率、场均伤差与报错数
 */
async function evaluateMirrorBatch(lineups, candWeights, baseWeights, opts = {}) {
	const { candDisabled = false, baseDisabled = false, label = "eval", basePort = 9420 } = opts;
	const tasks = [];
	lineups.forEach((lineup, idx) => {
		// Game 1: Team A = cand, Team B = base
		tasks.push({ pairIdx: idx, swap: false, lineup });
		// Game 2 (Mirror): Team A = base, Team B = cand
		tasks.push({ pairIdx: idx, swap: true, lineup });
	});

	let cursor = 0;
	let candWins = 0;
	let validGames = 0;
	let totalErrors = 0;
	let candDmgSum = 0;
	let baseDmgSum = 0;

	async function worker(wid) {
		while (true) {
			const i = cursor++;
			if (i >= tasks.length) break;
			const t = tasks[i];
			let r = null;
			for (let attempt = 0; attempt < 2; attempt++) {
				const port = basePort + wid * 25 + ((i * 2 + attempt) % 20);
				r = t.swap
					? await runMirrorGame(port, `${label}-w${wid}-${i}-a${attempt}`, t.lineup, baseWeights, candWeights, baseDisabled, candDisabled)
					: await runMirrorGame(port, `${label}-w${wid}-${i}-a${attempt}`, t.lineup, candWeights, baseWeights, candDisabled, baseDisabled);
				if (!r.infraError) break;
				await sleep(400);
			}
			totalErrors += r.errors;
			if (r.errors && r.errorList?.length) {
				log(`[JS ERR ${label}-w${wid}-${i}] ${r.errorList.join(" | ")}`);
			}
			if (r.round > 0) {
				validGames++;
				const cWon = t.swap ? !r.teamAWon : r.teamAWon;
				if (cWon) candWins++;
				candDmgSum += t.swap ? r.dmgB : r.dmgA;
				baseDmgSum += t.swap ? r.dmgA : r.dmgB;
			}
		}
	}

	await Promise.all(Array.from({ length: Math.min(WORKERS, tasks.length) }, (_, wid) => worker(wid)));
	const winRate = validGames > 0 ? candWins / validGames : 0;
	const dmgDiff = validGames > 0 ? (candDmgSum - baseDmgSum) / validGames : 0;
	return { candWins, validGames, winRate, dmgDiff, candAvgDmg: validGames ? candDmgSum / validGames : 0, baseAvgDmg: validGames ? baseDmgSum / validGames : 0, totalErrors };
}

async function runBenchmark(totalGames) {
	const pairCount = Math.max(1, Math.floor(totalGames / 2));
	const weights = loadWeights();
	const lineups = Array.from({ length: pairCount }, () => sampleLineup(MODE));
	log(`=== 新大脑 (ai_brain.ts) vs 原始无名杀默认 AI 镜像对抗 (${pairCount} 对 = ${pairCount * 2} 局, mode=${MODE}) ===`);
	const res = await evaluateMirrorBatch(lineups, weights, null, {
		candDisabled: false,
		baseDisabled: true,
		label: "bench",
		basePort: 9460,
	});
	const summary = {
		mode: MODE,
		pairs: pairCount,
		validGames: res.validGames,
		brainWins: res.candWins,
		brainWinRate: Number((res.winRate * 100).toFixed(1)),
		brainAvgDmg: Number(res.candAvgDmg.toFixed(2)),
		vanillaAvgDmg: Number(res.baseAvgDmg.toFixed(2)),
		dmgDiff: Number(res.dmgDiff.toFixed(2)),
		errors: res.totalErrors,
	};
	log(
		`[BENCHMARK RESULT] 新大脑胜率: ${summary.brainWinRate}% (${summary.brainWins}/${summary.validGames}) | 新大脑场均伤: ${summary.brainAvgDmg} vs 默认AI: ${summary.vanillaAvgDmg} (差值 ${summary.dmgDiff >= 0 ? "+" : ""}${summary.dmgDiff}) | 报错: ${summary.errors}`
	);
	console.log(JSON.stringify(summary, null, 2));
}

async function runEvolution() {
	let baseline = loadWeights();
	let history = [];
	if (fs.existsSync(TRAINING_LOG_PATH)) {
		try {
			history = JSON.parse(fs.readFileSync(TRAINING_LOG_PATH, "utf8"));
			if (!Array.isArray(history)) history = [];
		} catch {
			history = [];
		}
	}

	log(`=== 启动镜像自我博弈进化训练 | mode=${MODE} | generations=${GENERATIONS} | pop=${POP_SIZE} | pairs=${PAIRS} (${PAIRS * 2}局/候选) | threshold=${(THRESHOLD * 100).toFixed(0)}% ===`);

	for (let gen = 1; gen <= GENERATIONS; gen++) {
		const sigma = Math.max(0.08, 0.18 - (gen - 1) * 0.02);
		const lineups = Array.from({ length: PAIRS }, () => sampleLineup(MODE));
		let bestCand = null;
		let bestRes = null;

		for (let p = 1; p <= POP_SIZE; p++) {
			const cand = mutateWeights(baseline, sigma);
			const res = await evaluateMirrorBatch(lineups, cand, baseline, {
				label: `g${gen}p${p}`,
				basePort: 9420,
			});
			log(
				`[Gen ${gen}/${GENERATIONS} | Cand ${p}/${POP_SIZE}] 镜像胜率=${(res.winRate * 100).toFixed(1)}% (${res.candWins}/${res.validGames}) | 场均伤差=${res.dmgDiff >= 0 ? "+" : ""}${res.dmgDiff.toFixed(2)} | 报错=${res.totalErrors}`
			);
			if (
				res.totalErrors === 0 &&
				(!bestRes || res.winRate > bestRes.winRate || (res.winRate === bestRes.winRate && res.dmgDiff > bestRes.dmgDiff))
			) {
				bestCand = cand;
				bestRes = res;
			}
		}

		const minValid = Math.max(4, PAIRS);
		const promoted = Boolean(bestCand && bestRes && bestRes.validGames >= minValid && bestRes.winRate >= THRESHOLD && bestRes.totalErrors === 0);
		if (promoted) {
			baseline = bestCand;
			saveWeights(baseline);
			log(`>>> [Gen ${gen}] 候选权重晋级！胜率 ${(bestRes.winRate * 100).toFixed(1)}% >= ${(THRESHOLD * 100).toFixed(0)}%，已写入 ai_weights.json`);
		} else {
			log(`--- [Gen ${gen}] 未达晋级阈值 (${bestRes ? (bestRes.winRate * 100).toFixed(1) + "%" : "N/A"})，保留当前基准权重`);
		}

		history.push({
			timestamp: new Date().toISOString(),
			generation: gen,
			mode: MODE,
			pairs: PAIRS,
			pop: POP_SIZE,
			sigma: round3(sigma),
			bestWinRate: bestRes ? Number((bestRes.winRate * 100).toFixed(1)) : 0,
			bestDmgDiff: bestRes ? Number(bestRes.dmgDiff.toFixed(2)) : 0,
			errors: bestRes ? bestRes.totalErrors : -1,
			promoted,
			weights: baseline,
		});
		fs.writeFileSync(TRAINING_LOG_PATH, JSON.stringify(history, null, "\t") + "\n", "utf8");
	}

	log(`=== 进化训练完成！日志已保存至 ai_training_log.json ===`);
}

if (BENCHMARK_GAMES > 0) {
	runBenchmark(BENCHMARK_GAMES).catch(err => {
		console.error(err);
		process.exit(1);
	});
} else {
	runEvolution().catch(err => {
		console.error(err);
		process.exit(1);
	});
}
