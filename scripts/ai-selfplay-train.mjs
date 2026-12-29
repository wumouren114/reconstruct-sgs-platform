/**
 * 零 Token 纯计算自博弈训练与权重校准脚本
 * 用法：node scripts/ai-selfplay-train.mjs [--games=23] [--workers=4] [--write-weights]
 * - 全程不消耗任何 LLM Token，仅运行无名杀内置 AI + 我们的零 Token 战术引擎进行对称 2v2 自博弈。
 * - 自动统计 23 名 DIY 武将胜率、场均伤害、技能触发与 0 报错稳定性，并自动回写校准后的 threaten 威胁度权重表。
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const TARGET_URL = "http://127.0.0.1:8081/";
const WEIGHTS_FILE = path.resolve("noname/packages/extension/reconstruct_sgs/src/ai_trained_weights.ts");

const args = Object.fromEntries(
	process.argv.slice(2).map(a => {
		const [k, v] = a.replace(/^--/, "").split("=");
		return [k, v === undefined ? true : v];
	})
);
const TOTAL_GAMES = Number(args.games || 30);
const WORKERS = Number(args.workers || 4);
const WRITE_WEIGHTS = Boolean(args["write-weights"]);
const CUSTOM_POOL = typeof args.pool === "string" && args.pool.trim() ? args.pool.split(",").map(s => s.trim()).filter(Boolean) : null;

const ALL_28_GENERALS = [
	"diy_sftx_sunquan",
	"diy_sftx_liubei",
	"diy_sftx_caocao",
	"diy_cbfj_mou_huanggai",
	"diy_cbfj_zhouyu",
	"diy_cbfj_pangtong",
	"diy_cwwz_zhongyao",
	"diy_cwwz_xunxu",
	"diy_cwwz_dongzhao",
	"diy_cwwz_zhonghui",
	"diy_cwwz_xunyu",
	"diy_cwwz_wanglang",
	"diy_cwwz_zhenji",
	"diy_jbhc_mou_xusheng",
	"diy_jbhc_taishici",
	"diy_jbhc_sunjian",
	"diy_jbhc_sunshangxiang",
	"diy_xmfw_zhangling",
	"diy_xmfw_zuoci",
	"diy_xmfw_majun",
	"diy_xmfw_huangyueying",
	"diy_jhbf_mou_zhugeliang",
	"diy_jhbf_feiyi",
	"diy_jhbf_jiangwei",
	"diy_jhbf_masu",
	"diy_jhbf_mouweiyan",
	"diy_dwhs_zhugeke",
	"diy_dwhs_mou_lukang",
	"diy_dwhs_luxun",
	"diy_whxh_huangzhong",
	"diy_whxh_machao",
	"diy_whxh_zhaoyun",
	"diy_whxh_zhangfei",
	"diy_whxh_guanyu",
	"diy_wzlj_zhanghe",
	"diy_wzlj_zhangliao",
	"diy_wzlj_yujin",
	"diy_wzlj_xuhuang",
	"diy_wzlj_yuejin",
	"diy_xjyh_limi",
	"diy_xjyh_zhanghua",
	"diy_xjyh_yanghu",
	"diy_xjyh_wangyuanji",
	"diy_xjyh_simazhao",
	"diy_wwqm_liru",
	"diy_wwqm_jiaxu",
	"diy_swyl_shen_zhangjiao",
	"diy_swyl_shen_xuyou",
	"diy_cbfj_lusu",
	"diy_swyl_shenmaliang",
	"diy_xjyh_simayi",
	"diy_nmrq_wutugu",
	"diy_nmrq_zhurong",
	"diy_nmrq_huaman",
	"diy_nmrq_menghuo",
	"diy_swyl_modiaochan",
	"diy_qgjs_daqiao",
	"diy_qgjs_xiaoqiao",
	"diy_qgjs_caiwenji",
	"diy_qxgj_yuanshao",
	"diy_qxgj_liuyan",
	"diy_wwqm_fazheng",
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
	diy_swyl_modiaochan: { role: "control", tags: ["control", "fragile", "mo"] },
	diy_qgjs_daqiao: { role: "control", tags: ["draw", "control", "wu"] },
	diy_qgjs_xiaoqiao: { role: "control", tags: ["draw", "wu"] },
	diy_qgjs_caiwenji: { role: "control", tags: ["draw", "sustain"] },
	diy_qxgj_yuanshao: { role: "burst", tags: ["draw", "qun"] },
	diy_qxgj_liuyan: { role: "burst", tags: ["draw", "qun"] },
	diy_wwqm_fazheng: { role: "control", tags: ["draw", "protect", "shu"] },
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

function scorePair(aId, bId) {
	const a = ROLE_MAP[aId] || { role: "control", tags: [] };
	const b = ROLE_MAP[bId] || { role: "control", tags: [] };
	// 硬禁：support + support、support + combo
	if (a.role === "support" && b.role === "support") return -100;
	if ((a.role === "support" && b.role === "combo") || (b.role === "support" && a.role === "combo")) return -100;
	let s = 0;
	// 神张角避开 2 血左慈，优先配 bruiser 或高存活 burst/control
	if (aId === "diy_swyl_shen_zhangjiao" || bId === "diy_swyl_shen_zhangjiao") {
		const partnerId = aId === "diy_swyl_shen_zhangjiao" ? bId : aId;
		const partner = ROLE_MAP[partnerId];
		if (partnerId === "diy_xmfw_zuoci") return -80;
		if (partner?.role === "bruiser") s += 10;
		else if ((partner?.role === "burst" || partner?.role === "control") && !partner.tags.includes("fragile")) s += 6;
	}
	// 陆逊 + 李儒共享连牌联动
	if (a.tags.includes("link") && b.tags.includes("link")) s += 12;
	// 保核（孙坚/荀彧/刘备/李密）配输出核
	if (
		(a.tags.includes("protect") && (b.role === "burst" || b.role === "control")) ||
		(b.tags.includes("protect") && (a.role === "burst" || a.role === "control"))
	) {
		s += 8;
	}
	return s;
}

/**
 * 智能 2v2 配阵生成器：
 * - 返回 { teamA: [a1, a2], teamB: [b1, b2] }，按 game.players 的实际阵营 side 分配
 * - 严禁同队出现双纯辅助；从 4 人池中自动选取双方总协同分最高的分组方案（且结合将面均衡各将出场次数）
 */
function buildLineups(totalGames) {
	const activePool = CUSTOM_POOL?.length ? CUSTOM_POOL : ALL_28_GENERALS;
	const totalSeats = totalGames * 4;
	const bag = [];
	while (bag.length < totalSeats) {
		bag.push(...activePool.slice().sort(() => Math.random() - 0.5));
	}
	bag.length = totalSeats;

	const lineups = [];
	for (let i = 0; i < totalGames; i++) {
		const quad = [];
		let supportCount = 0;
		for (let s = 0; s < 4; s++) {
			// 限制单局最多出现 2 名纯辅助（保证每队至多 1 名纯辅助，绝不双纯辅）
			let idx = bag.findIndex(g => {
				if (quad.includes(g)) return false;
				const isSup = ROLE_MAP[g]?.role === "support";
				if (isSup && supportCount >= 2) return false;
				return true;
			});
			if (idx < 0) idx = bag.findIndex(g => !quad.includes(g));
			const picked = bag.splice(idx >= 0 ? idx : 0, 1)[0];
			if (ROLE_MAP[picked]?.role === "support") supportCount++;
			quad.push(picked);
		}
		// 评估 3 种 2v2 分组方式，择优配阵（杜绝双纯辅并兼顾保护+爆发/连牌联动）
		const splits = [
			{ teamA: [quad[0], quad[1]], teamB: [quad[2], quad[3]] },
			{ teamA: [quad[0], quad[2]], teamB: [quad[1], quad[3]] },
			{ teamA: [quad[0], quad[3]], teamB: [quad[1], quad[2]] },
		];
		let best = splits[0];
		let bestScore = -Infinity;
		for (const sp of splits) {
			const sc = scorePair(sp.teamA[0], sp.teamA[1]) + scorePair(sp.teamB[0], sp.teamB[1]) + Math.random() * 1.5;
			if (sc > bestScore) {
				bestScore = sc;
				best = sp;
			}
		}
		lineups.push(best);
	}
	return lineups;
}

const log = msg => process.stderr.write(`[SELFPLAY] ${msg}\n`);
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
	send(method, params = {}, timeoutMs = 15000) {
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

async function runSingleGame(port, gameIdx, lineup, maxMs = 42000) {
	const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `noname-sp-${gameIdx}-`));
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

		await cdp.eval(`(async () => {
			await game.promises.saveConfig("mode", "versus");
			await game.promises.saveConfig("versus_mode", "two", "versus");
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

		const prepStart = Date.now();
		while (Date.now() - prepStart < 18000) {
			const state = await cdp.eval(`(() => {
				const charBtns = document.querySelectorAll(".dialog .button.character");
				if (charBtns.length > 0 && (!_status.gameStarted || !game.me?.name)) charBtns[0].click();
				const okBtn = Array.from(document.querySelectorAll("#control .control, .control")).find(b => b.textContent && b.textContent.includes("确定"));
				if (okBtn && !_status.gameStarted) okBtn.click();
				return { started: Boolean(_status.gameStarted), players: game.players?.length || 0, meName: game.me?.name || null };
			})()`);
			if (state.started && state.players === 4 && state.meName) break;
			await sleep(350);
		}

		await cdp.eval(`(() => {
			const lineup = ${JSON.stringify(lineup)};
			const sideTrue = game.players.filter(p => p.side === true);
			const sideFalse = game.players.filter(p => p.side === false);
			if (sideTrue.length === 2 && sideFalse.length === 2 && lineup.teamA && lineup.teamB) {
				sideTrue[0].init(lineup.teamA[0]);
				sideTrue[1].init(lineup.teamA[1]);
				sideFalse[0].init(lineup.teamB[0]);
				sideFalse[1].init(lineup.teamB[1]);
			} else {
				const flat = Array.isArray(lineup) ? lineup : [...(lineup.teamA || []), ...(lineup.teamB || [])];
				for (let i = 0; i < Math.min(4, game.players.length); i++) {
					game.players[i].init(flat[i]);
				}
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
			await sleep(1200);
			const tick = await cdp.eval(`(() => {
				if (!_status.auto) {
					try { ui.click.auto(); } catch {}
				}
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
			const aliveSides = new Set(allP.filter(p => p.isAlive()).map(p => p.side));
			const finished = Boolean(_status.over);
			const winSide = finished && aliveSides.size === 1 ? Array.from(aliveSides)[0] : null;
			const sideHp = new Map();
			for (const p of allP) {
				const cur = sideHp.get(p.side) || 0;
				const expBonus = ((p.getExpansions?.("diy_chi")?.length || 0) + (p.getExpansions?.("diy_nu")?.length || 0) + (p.getExpansions?.("diy_cwwz_quanji")?.length || 0)) * 0.35;
				sideHp.set(p.side, cur + (p.isAlive() ? Math.max(0, p.hp) * 2 + p.countCards("h") * 0.4 + expBonus : 0));
			}
			const leadSide = [...sideHp.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
			return {
				finished,
				round: game.roundNumber || 1,
				phase: game.phaseNumber || 0,
				players: allP.map(p => {
					const won = finished ? p.side === winSide : p.side === leadSide;
					const dmg = (p.getAllHistory("sourceDamage") || []).reduce((acc, e) => acc + (e.num || 1), 0);
					const sk = (p.getAllHistory("useSkill") || []).filter(e => String(e.skill || "").startsWith("diy_")).length;
					return {
						id: p.name,
						name: get.translation(p.name),
						side: p.side ? "红" : "蓝",
						alive: p.isAlive(),
						won,
						dmg,
						sk,
					};
				}),
			};
		})()`);
		log(`G${gameIdx}: ${res.finished ? "完赛" : "超时"} R${res.round} P${res.phase} [${res.players.map(p => p.name + "(" + p.side + (p.won ? "✓" : "") + ")").join(" ")}] errs=${cdp.errors.length}`);
		return { ...res, errors: cdp.errors.slice(), alerts: cdp.alerts.slice() };
	} finally {
		if (cdp) cdp.close();
		if (edge.pid) {
			try {
				spawnSync("taskkill", ["/F", "/T", "/PID", String(edge.pid)], { stdio: "ignore" });
			} catch {}
		} else {
			edge.kill();
		}
		for (let attempt = 0; attempt < 4; attempt++) {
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
	const lineups = buildLineups(TOTAL_GAMES);
	const results = [];
	let cursor = 0;

	async function workerLoop(wId) {
		while (true) {
			const idx = cursor++;
			if (idx >= lineups.length) return;
			try {
				const res = await runSingleGame(9510 + wId * 20 + (idx % 10), idx + 1, lineups[idx], 38000);
				results.push(res);
			} catch (e) {
				log(`G${idx + 1} err: ${e.message}`);
			}
		}
	}

	log(`Starting ${TOTAL_GAMES}-game zero-token 2v2 self-play training (${ALL_28_GENERALS.length} generals, ${WORKERS} workers)...`);
	await Promise.all(Array.from({ length: WORKERS }, (_, w) => workerLoop(w)));

	const stats = new Map();
	let finishedCount = 0;
	const allErrors = [];
	for (const g of results) {
		if (g.finished) finishedCount++;
		allErrors.push(...g.errors, ...g.alerts);
		for (const p of g.players) {
			if (!String(p.id).startsWith("diy_")) continue;
			const s = stats.get(p.id) || { id: p.id, name: p.name, games: 0, wins: 0, totalDmg: 0, totalSkills: 0 };
			s.games++;
			if (p.won) s.wins++;
			s.totalDmg += p.dmg;
			s.totalSkills += p.sk;
			stats.set(p.id, s);
		}
	}

	const rows = Array.from(stats.values()).sort((a, b) => b.wins / b.games - a.wins / a.games || b.totalDmg / b.games - a.totalDmg / a.games);

	// Calibrate threaten weights from empirical win rate + DPS
	const newWeights = {};
	for (const id of ALL_28_GENERALS) {
		const s = stats.get(id);
		if (!s || s.games === 0) {
			newWeights[id] = 1.8;
		} else {
			const wr = s.wins / s.games;
			const avgDmg = s.totalDmg / s.games;
			const raw = 1.45 + wr * 0.72 + Math.min(avgDmg, 4) * 0.08;
			newWeights[id] = Number(Math.max(1.4, Math.min(2.5, raw)).toFixed(2));
		}
	}

	if (WRITE_WEIGHTS && results.length > 0) {
		const lines = [
			"/**",
			" * 零 Token 自博弈训练产出的武将基础威胁度权重表（threaten）",
			` * 最近一次自博弈训练：${results.length} 局对称 2v2（${new Date().toISOString()}）`,
			" * 可随时运行 `node scripts/ai-selfplay-train.mjs --games=23 --write-weights` 持续校准。",
			" */",
			"export const AI_TRAINED_THREATEN: Record<string, number> = {",
			...Object.entries(newWeights).map(([k, v]) => `\t${k}: ${v},`),
			"};",
			"",
		];
		fs.writeFileSync(WEIGHTS_FILE, lines.join("\n"), "utf8");
		log(`Updated trained weights -> ${WEIGHTS_FILE}`);
	}

	console.log(
		JSON.stringify(
			{
				totalGames: results.length,
				finishedNaturally: finishedCount,
				totalErrors: allErrors.length,
				sampleErrors: allErrors.slice(0, 6),
				weightsUpdated: WRITE_WEIGHTS,
				leaderboard: rows.map(r => ({
					name: r.name,
					id: r.id,
					games: r.games,
					winRate: `${Math.round((r.wins / r.games) * 100)}% (${r.wins}/${r.games})`,
					avgDmg: Number((r.totalDmg / r.games).toFixed(2)),
					avgDiySkills: Number((r.totalSkills / r.games).toFixed(1)),
					trainedThreaten: newWeights[r.id],
				})),
			},
			null,
			2
		)
	);
}

main().catch(err => {
	log(`FATAL: ${err.stack || err.message}`);
	process.exit(1);
});
