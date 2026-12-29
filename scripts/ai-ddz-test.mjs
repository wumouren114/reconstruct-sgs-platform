/**
 * 智能配阵 斗地主（1v2）专项测试脚本
 * 用法：node scripts/ai-ddz-test.mjs [--games=50] [--workers=4]
 * - 地主选将：仅从适合地主位的核心输出/全能将中轮转选取（绝不给纯辅助当地主）
 * - 农民配阵：严禁双纯辅助，结合地主将面自动搭配「保核+输出」或「双核心」反制阵容
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const TARGET_URL = "http://127.0.0.1:8081/";
const DIZHU_WEIGHTS_FILE = path.resolve("noname/packages/extension/reconstruct_sgs/src/ai_dizhu_weights.ts");

const args = Object.fromEntries(
	process.argv.slice(2).map(a => {
		const [k, v] = a.replace(/^--/, "").split("=");
		return [k, v === undefined ? true : v];
	})
);
const CALIBRATE = Boolean(args.calibrate);
const GAMES_PER_CONTESTED = Number(args["per-general"] || 4);
const TOTAL_GAMES = Number(args.games || 30);
const WORKERS = Number(args.workers || 4);
const DIZHU_POOL = typeof args["dizhu-pool"] === "string" && args["dizhu-pool"].trim()
	? args["dizhu-pool"].split(",").map(s => s.trim()).filter(Boolean)
	: null;

const CONTESTED_DIZHU = [
	"diy_jhbf_masu",
	"diy_cwwz_wanglang",
	"diy_sftx_sunquan",
	"diy_cwwz_zhongyao",
	"diy_xmfw_zhangling",
	"diy_whxh_huangzhong",
	"diy_dwhs_zhugeke",
	"diy_whxh_zhaoyun",
	"diy_jhbf_jiangwei",
	"diy_jbhc_taishici",
];

const ROLE_MAP = {
	// burst（爆发输出，11 人）
	diy_jbhc_mou_xusheng: { role: "burst", tags: ["wu"] },
	diy_whxh_zhangfei: { role: "burst", tags: ["shu"] },
	diy_whxh_machao: { role: "burst", tags: ["shu"] },
	diy_whxh_huangzhong: { role: "burst", tags: ["shu"] },
	diy_jbhc_taishici: { role: "burst", tags: ["wu"] },
	diy_cbfj_mou_huanggai: { role: "burst", tags: ["wu"] },
	diy_cbfj_zhouyu: { role: "burst", tags: ["fragile", "wu"] },
	diy_wwqm_liru: { role: "burst", tags: ["link", "fragile"] },
	diy_swyl_shen_xuyou: { role: "burst", tags: ["draw"] },
	diy_xjyh_zhanghua: { role: "burst", tags: ["draw"] },
	diy_dwhs_zhugeke: { role: "burst", tags: ["fragile", "wu"] },
	diy_wzlj_zhangliao: { role: "burst", tags: ["wei"] },
	diy_xmfw_huangyueying: { role: "burst", tags: ["draw", "fragile"] },
	diy_xjyh_simazhao: { role: "burst", tags: ["draw", "jin"] },
	diy_jbhc_sunshangxiang: { role: "burst", tags: ["draw", "wu"] },
	diy_wzlj_yuejin: { role: "burst", tags: ["draw", "wei"] },
	// bruiser（前排战士，5 人）
	diy_whxh_zhaoyun: { role: "bruiser", tags: ["sustain", "shu"] },
	diy_jhbf_jiangwei: { role: "bruiser", tags: ["sustain", "shu"] },
	diy_jbhc_sunjian: { role: "bruiser", tags: ["protect", "tank", "wu"] },
	diy_dwhs_mou_lukang: { role: "bruiser", tags: ["sustain", "wu"] },
	diy_cwwz_zhonghui: { role: "bruiser", tags: ["sustain", "wei"] },
	diy_jhbf_mouweiyan: { role: "bruiser", tags: ["sustain", "shu"] },
	diy_whxh_guanyu: { role: "bruiser", tags: ["protect", "shu"] },
	diy_wzlj_yujin: { role: "bruiser", tags: ["protect", "tank", "wei"] },
	diy_wzlj_xuhuang: { role: "bruiser", tags: ["sustain", "wei"] },
	// control（谋略运营，14 人）
	diy_cwwz_xunxu: { role: "control", tags: ["draw", "wei"] },
	diy_sftx_caocao: { role: "control", tags: ["sustain", "wei"] },
	diy_jhbf_feiyi: { role: "control", tags: ["draw", "shu"] },
	diy_xmfw_majun: { role: "control", tags: ["draw", "wei"] },
	diy_cbfj_pangtong: { role: "control", tags: ["draw", "shu"] },
	diy_jhbf_mou_zhugeliang: { role: "control", tags: ["shu"] },
	diy_sftx_sunquan: { role: "control", tags: ["draw", "wu"] },
	diy_cwwz_zhongyao: { role: "control", tags: ["draw", "wei"] },
	diy_xmfw_zhangling: { role: "control", tags: [] },
	diy_jhbf_masu: { role: "control", tags: ["draw", "shu"] },
	diy_cwwz_wanglang: { role: "control", tags: ["wei"] },
	diy_dwhs_luxun: { role: "control", tags: ["link", "draw", "wu"] },
	diy_wzlj_zhanghe: { role: "control", tags: ["wei"] },
	diy_xmfw_zuoci: { role: "control", tags: ["fragile"] },
	diy_wwqm_jiaxu: { role: "control", tags: ["control"] },
	diy_xjyh_yanghu: { role: "control", tags: ["draw", "jin"] },
	diy_xjyh_wangyuanji: { role: "control", tags: ["draw", "protect", "jin"] },
	diy_cwwz_zhenji: { role: "control", tags: ["draw", "wei"] },
	diy_cbfj_lusu: { role: "control", tags: ["draw", "protect", "wu"] },
	diy_swyl_shenmaliang: { role: "control", tags: ["draw", "shen"] },
	diy_xjyh_simayi: { role: "control", tags: ["draw", "jin"] },
	diy_nmrq_wutugu: { role: "bruiser", tags: ["tank", "nanman"] },
	diy_nmrq_zhurong: { role: "burst", tags: ["nanman", "shu"] },
	diy_nmrq_huaman: { role: "control", tags: ["draw", "protect", "nanman", "shu"] },
	diy_nmrq_menghuo: { role: "bruiser", tags: ["sustain", "nanman", "shu"] },
	// combo（强联动核，2 人）
	diy_swyl_shen_zhangjiao: { role: "combo", tags: ["combo"] },
	diy_cwwz_dongzhao: { role: "combo", tags: ["combo", "wei"] },
	// support（纯保核辅，3 人）
	diy_cwwz_xunyu: { role: "support", tags: ["protect", "draw", "wei"] },
	diy_sftx_liubei: { role: "support", tags: ["protect", "draw", "shu"] },
	diy_xjyh_limi: { role: "support", tags: ["protect", "tank"] },
};

const ALL_GENERALS = Object.keys(ROLE_MAP);

function loadDizhuWeights() {
	const txt = fs.readFileSync(DIZHU_WEIGHTS_FILE, "utf8");
	const weights = {};
	const re = /(diy_[a-z0-9_]+)\s*:\s*([0-9.]+)/g;
	let m;
	while ((m = re.exec(txt))) {
		weights[m[1]] = Number(m[2]);
	}
	return weights;
}

function saveDizhuWeights(weights) {
	const entries = Object.entries(weights)
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.map(([k, v]) => `\t${k}: ${Number(v.toFixed(2))},`)
		.join("\n");
	const out = `/**\n * 斗地主地主位连续权重表（dizhuWeight）\n * 自动校准更新于 ${new Date().toISOString()}\n */\nexport const AI_DIZHU_WEIGHTS: Record<string, number> = {\n${entries}\n};\n`;
	fs.writeFileSync(DIZHU_WEIGHTS_FILE, out, "utf8");
}

function sampleWeightedDizhu(weights) {
	const candidates = ALL_GENERALS.filter(id => (weights[id] || 0) > 0);
	const total = candidates.reduce((acc, id) => acc + weights[id], 0);
	let r = Math.random() * total;
	for (const id of candidates) {
		r -= weights[id];
		if (r <= 0) return id;
	}
	return candidates[candidates.length - 1];
}

function scoreFarmersVsDizhu(f1Id, f2Id, dizhuId) {
	const f1 = ROLE_MAP[f1Id];
	const f2 = ROLE_MAP[f2Id];
	const dz = ROLE_MAP[dizhuId];
	// 硬禁：support + support、support + combo
	if (f1.role === "support" && f2.role === "support") return -100;
	if ((f1.role === "support" && f2.role === "combo") || (f2.role === "support" && f1.role === "combo")) return -100;
	let s = 0;
	if (f1Id === "diy_swyl_shen_zhangjiao" || f2Id === "diy_swyl_shen_zhangjiao") {
		const partnerId = f1Id === "diy_swyl_shen_zhangjiao" ? f2Id : f1Id;
		if (partnerId === "diy_xmfw_zuoci") return -80;
		if (ROLE_MAP[partnerId]?.role === "bruiser") s += 10;
	}
	// 保核（孙坚/荀彧/刘备/李密）配输出核加权
	if (
		(f1.tags.includes("protect") && (f2.role === "burst" || f2.role === "control")) ||
		(f2.tags.includes("protect") && (f1.role === "burst" || f1.role === "control"))
	) {
		s += 8;
	}
	// 面对 burst 地主，保核农民额外加分
	if (dz?.role === "burst" && (f1.tags.includes("protect") || f2.tags.includes("protect"))) s += 5;
	// 陆逊 + 李儒连牌联动
	if (f1.tags.includes("link") && f2.tags.includes("link")) s += 12;
	return s;
}

function buildDdzLineups(totalGames, weights) {
	const dizhuList = [];
	if (DIZHU_POOL && DIZHU_POOL.length) {
		for (let i = 0; i < totalGames; i++) {
			dizhuList.push(DIZHU_POOL[i % DIZHU_POOL.length]);
		}
		dizhuList.sort(() => Math.random() - 0.5);
	} else if (CALIBRATE) {
		for (const id of CONTESTED_DIZHU) {
			for (let k = 0; k < GAMES_PER_CONTESTED; k++) {
				dizhuList.push(id);
			}
		}
		dizhuList.sort(() => Math.random() - 0.5);
	} else {
		for (let i = 0; i < totalGames; i++) {
			dizhuList.push(sampleWeightedDizhu(weights));
		}
	}

	const fanBag = [];
	while (fanBag.length < dizhuList.length * 2 + 25) {
		fanBag.push(...ALL_GENERALS.slice().sort(() => Math.random() - 0.5));
	}

	const lineups = [];
	for (const dizhu of dizhuList) {
		let i1 = fanBag.findIndex(g => g !== dizhu);
		const f1 = fanBag.splice(i1 >= 0 ? i1 : 0, 1)[0];

		let bestIdx = -1;
		let bestScore = -Infinity;
		const scanLimit = Math.min(fanBag.length, 16);
		for (let j = 0; j < scanLimit; j++) {
			const cand = fanBag[j];
			if (cand === dizhu || cand === f1) continue;
			const sc = scoreFarmersVsDizhu(f1, cand, dizhu) + Math.random() * 2;
			if (sc <= -50) continue;
			if (sc > bestScore) {
				bestScore = sc;
				bestIdx = j;
			}
		}
		let f2;
		if (bestIdx >= 0) {
			f2 = fanBag.splice(bestIdx, 1)[0];
		} else {
			f2 = ALL_GENERALS.find(g => g !== dizhu && g !== f1 && scoreFarmersVsDizhu(f1, g, dizhu) > -50) || ALL_GENERALS[0];
		}
		lineups.push({ dizhu, farmers: [f1, f2] });
	}
	return lineups;
}

const log = msg => process.stderr.write(`[DDZ] ${msg}\n`);
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
	send(method, params = {}) {
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new Error(`CDP timeout on ${method}`));
			}, 25000);
			this.pending.set(id, { resolve, reject, timer });
			this.ws.send(JSON.stringify({ id, method, params }));
		});
	}
	async eval(expression) {
		const res = await this.send("Runtime.evaluate", {
			expression,
			awaitPromise: true,
			returnByValue: true,
		});
		if (res.exceptionDetails) {
			throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
		}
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
			const res = await fetch(`http://127.0.0.1:${port}/json`);
			const list = await res.json();
			const page = list.find(t => t.type === "page" && t.webSocketDebuggerUrl);
			if (page) return page.webSocketDebuggerUrl;
		} catch {}
		await sleep(300);
	}
	throw new Error(`CDP port ${port} timeout`);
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

async function runSingleDdzGame(gameIdx, port, lineup) {
	const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `noname-ddz-${gameIdx}-`));
	const edge = spawn(
		EDGE_PATH,
		[
			"--headless=new",
			"--disable-gpu",
			"--no-first-run",
			"--no-default-browser-check",
			"--autoplay-policy=no-user-gesture-required",
			"--mute-audio",
			"--disk-cache-size=1",
			"--media-cache-size=1",
			"--disable-application-cache",
			"--window-size=1280,800",
			`--remote-debugging-port=${port}`,
			`--user-data-dir=${userDataDir}`,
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

		await cdp.eval(`(async () => {
			await game.promises.saveConfig("mode", "doudizhu");
			await game.promises.saveConfig("doudizhu_mode", "normal", "doudizhu");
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
		await sleep(1800);
		await waitForNonameReady(cdp);

		// 等待进入斗地主开局（自动点击叫地主/选将确认）
		const prepStart = Date.now();
		while (Date.now() - prepStart < 22000) {
			const state = await cdp.eval(`(() => {
				if (!_status.gameStarted) {
					const charBtns = document.querySelectorAll(".dialog .button.character");
					if (charBtns.length > 0) charBtns[0].click();
					const ctrls = Array.from(document.querySelectorAll("#control .control, .control"));
					const pick = ctrls.find(b => b.textContent && (b.textContent.includes("确定") || b.textContent.includes("叫地主") || b.textContent.includes("不叫")));
					if (pick) pick.click();
				}
				return {
					started: Boolean(_status.gameStarted),
					players: game.players?.length || 0,
					hasZhu: Boolean(game.zhu && game.zhu.name),
				};
			})()`);
			if (state.started && state.players === 3 && state.hasZhu) break;
			await sleep(350);
		}

		// 按智能配阵替换地主与两名农民（保留地主 +1 血量上限与飞扬/跋扈）
		await cdp.eval(`(() => {
			const lineup = ${JSON.stringify(lineup)};
			const zhu = game.zhu || game.players.find(p => p.identity === "zhu") || game.players[0];
			const fans = game.players.filter(p => p !== zhu);
			if (zhu) {
				zhu.init(lineup.dizhu);
				zhu.maxHp++;
				zhu.hp++;
				zhu.update();
				zhu.addSkill(["feiyang", "bahu"]);
			}
			for (let i = 0; i < Math.min(2, fans.length); i++) {
				fans[i].init(lineup.farmers[i]);
			}
			for (const p of game.players) {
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

		const battleStart = Date.now();
		let finalState = null;
		while (Date.now() - battleStart < 55000) {
			await sleep(900);
			finalState = await cdp.eval(`(() => {
				if (!_status.auto && _status.gameStarted && !_status.over) ui.click.auto();
				const all = [...(game.players || []), ...(game.dead || [])];
				const zhu = game.zhu || all.find(p => p.identity === "zhu");
				const fans = all.filter(p => p !== zhu);
				const zhuAlive = Boolean(zhu && zhu.isAlive());
				const fansAlive = fans.some(p => p.isAlive());
				const over = Boolean(_status.over || !zhuAlive || !fansAlive);

				let winnerSide = null;
				if (!zhuAlive) winnerSide = "fan";
				else if (!fansAlive) winnerSide = "zhu";

				const players = all.map(p => {
					const dmg = p.getAllHistory("sourceDamage").reduce((acc, e) => acc + (e.num || 0), 0);
					const skills = p.getAllHistory("useSkill").filter(e => String(e.skill || "").startsWith("diy_")).length;
					return {
						id: p.name,
						name: get.translation(p.name),
						role: p === zhu ? "zhu" : "fan",
						alive: p.isAlive(),
						hp: p.hp,
						maxHp: p.maxHp,
						hand: p.countCards("h"),
						dmg,
						skills,
					};
				});
				return {
					over,
					winnerSide,
					round: game.roundNumber || 0,
					phases: game.getGlobalHistory("everything", e => e.name === "phase").length,
					players,
				};
			})()`);
			if (finalState.over) break;
		}

		// 若超时未自然分胜负，按残局净优势判定
		if (finalState && !finalState.winnerSide) {
			const zhuP = finalState.players.find(p => p.role === "zhu");
			const fanPs = finalState.players.filter(p => p.role === "fan");
			const zScore = zhuP ? (zhuP.alive ? zhuP.hp * 2.2 + zhuP.hand * 0.6 + zhuP.dmg * 1.1 : -99) : -99;
			const fScore = fanPs.reduce((s, p) => s + (p.alive ? p.hp * 2 + p.hand * 0.5 + p.dmg : 0), 0);
			finalState.winnerSide = zScore >= fScore ? "zhu" : "fan";
			finalState.decidedByScore = true;
		}

		const summary = finalState.players
			.map(p => `${p.name}(${p.role === "zhu" ? "地主" : "农民"}${p.role === finalState.winnerSide ? "✓" : ""})`)
			.join(" ");
		log(
			`G${gameIdx}: ${finalState.over ? "完赛" : "超时"} R${finalState.round} P${finalState.phases} [${summary}] errs=${cdp.errors.length + cdp.alerts.length}`
		);
		return {
			gameIdx,
			...finalState,
			errors: [...cdp.errors, ...cdp.alerts],
		};
	} finally {
		if (cdp) cdp.close();
		try {
			if (edge.pid) spawnSync("taskkill", ["/F", "/T", "/PID", String(edge.pid)], { stdio: "ignore" });
			else edge.kill("SIGKILL");
		} catch {}
		await sleep(300);
		for (let tries = 0; tries < 5; tries++) {
			try {
				fs.rmSync(userDataDir, { recursive: true, force: true });
				break;
			} catch {
				await sleep(300);
			}
		}
	}
}

async function main() {
	const weights = loadDizhuWeights();
	const lineups = buildDdzLineups(TOTAL_GAMES, weights);
	log(
		`Starting ${lineups.length}-game ${CALIBRATE ? "Contested-Dizhu Calibration" : "Weighted Smart-Draft Doudizhu"} (${WORKERS} workers)...`
	);
	const results = [];
	let nextIdx = 0;

	async function worker(workerId) {
		const port = 9620 + workerId;
		while (true) {
			const idx = nextIdx++;
			if (idx >= lineups.length) break;
			try {
				const r = await runSingleDdzGame(idx + 1, port, lineups[idx]);
				results.push(r);
			} catch (e) {
				log(`G${idx + 1} err: ${e.message}`);
			}
		}
	}

	await Promise.all(Array.from({ length: WORKERS }, (_, i) => worker(i)));

	let zhuWins = 0;
	let fanWins = 0;
	let totalErrors = 0;
	const sampleErrors = [];
	const stats = new Map();

	for (const r of results) {
		if (r.winnerSide === "zhu") zhuWins++;
		else if (r.winnerSide === "fan") fanWins++;
		totalErrors += r.errors.length;
		for (const e of r.errors) {
			if (sampleErrors.length < 6) sampleErrors.push(e);
		}
		for (const p of r.players || []) {
			if (!stats.has(p.id)) {
				stats.set(p.id, {
					id: p.id,
					name: p.name,
					games: 0,
					wins: 0,
					zhuGames: 0,
					zhuWins: 0,
					fanGames: 0,
					fanWins: 0,
					dmg: 0,
					skills: 0,
				});
			}
			const s = stats.get(p.id);
			s.games++;
			if (p.role === r.winnerSide) s.wins++;
			if (p.role === "zhu") {
				s.zhuGames++;
				if (r.winnerSide === "zhu") s.zhuWins++;
			} else {
				s.fanGames++;
				if (r.winnerSide === "fan") s.fanWins++;
			}
			s.dmg += p.dmg;
			s.skills += p.skills;
		}
	}

	const leaderboard = Array.from(stats.values())
		.map(s => ({
			name: s.name,
			id: s.id,
			games: s.games,
			winRate: `${Math.round((s.wins / s.games) * 100)}% (${s.wins}/${s.games})`,
			zhuRecord: s.zhuGames ? `${s.zhuWins}/${s.zhuGames}` : "-",
			fanRecord: s.fanGames ? `${s.fanWins}/${s.fanGames}` : "-",
			avgDmg: Number((s.dmg / s.games).toFixed(2)),
			avgSkills: Number((s.skills / s.games).toFixed(1)),
			_wr: s.wins / s.games,
		}))
		.sort((a, b) => b._wr - a._wr || b.avgDmg - a.avgDmg)
		.map(({ _wr, ...rest }) => rest);

	let calibratedChanges = null;
	if (CALIBRATE && results.length > 0) {
		calibratedChanges = {};
		for (const id of CONTESTED_DIZHU) {
			const s = stats.get(id);
			if (!s || s.zhuGames === 0) continue;
			const wr = s.zhuWins / s.zhuGames;
			let nextW;
			if (wr >= 0.5) {
				nextW = Number((1.4 + (wr - 0.5) * 0.8).toFixed(2));
			} else if (wr >= 0.25) {
				nextW = Number((0.7 + ((wr - 0.25) / 0.25) * 0.3).toFixed(2));
			} else {
				nextW = Number((0.2 + (wr / 0.25) * 0.1).toFixed(2));
			}
			weights[id] = nextW;
			calibratedChanges[id] = {
				name: s.name,
				zhuRecord: `${s.zhuWins}/${s.zhuGames}`,
				zhuWinRate: `${Math.round(wr * 100)}%`,
				newDizhuWeight: nextW,
			};
		}
		saveDizhuWeights(weights);
		log(`Updated dizhuWeight table -> ${DIZHU_WEIGHTS_FILE}`);
	}

	console.log(
		JSON.stringify(
			{
				mode: CALIBRATE ? "calibrate" : "weighted",
				totalGames: results.length,
				finishedNaturally: results.filter(r => r.over).length,
				zhuWinRate: results.length ? `${Math.round((zhuWins / results.length) * 100)}% (${zhuWins}/${results.length})` : "0%",
				fanWinRate: results.length ? `${Math.round((fanWins / results.length) * 100)}% (${fanWins}/${results.length})` : "0%",
				totalErrors,
				sampleErrors,
				calibratedChanges,
				leaderboard,
			},
			null,
			2
		)
	);
}

main().catch(e => {
	console.error(e);
	process.exit(1);
});
