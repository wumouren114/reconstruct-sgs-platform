/**
 * 军争六人身份局（军六）AI 自动化测试脚本
 * 用法：node scripts/ai-jun6-test.mjs [--games=8] [--workers=4]
 * - 开启标准 + 军争牌堆，6 人身份局（1主1忠3反1内），主公优先从三国主公（曹操/刘备/孙权）中抽取，其余 5 席覆盖全部 27 名 DIY 武将。
 * - 自动上报战报到 ai-companion-server (/reflect) 积累武将记忆，同时检测 0 报错稳定性与各阵营/武将数据。
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const TARGET_URL = "http://127.0.0.1:8081/";
const COMPANION_URL = "http://127.0.0.1:8787";

const args = Object.fromEntries(
	process.argv.slice(2).map(a => {
		const [k, v] = a.replace(/^--/, "").split("=");
		return [k, v === undefined ? true : v];
	})
);
const TOTAL_GAMES = Number(args.games || 6);
const WORKERS = Number(args.workers || 3);
const PLAYER_NUM = Number(args.players || 8);

const ZHU_POOL = ["diy_sftx_caocao", "diy_sftx_liubei", "diy_sftx_sunquan"];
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
	"diy_jbhc_mou_xusheng",
	"diy_jbhc_taishici",
	"diy_jbhc_sunjian",
	"diy_xmfw_zhangling",
	"diy_xmfw_zuoci",
	"diy_xmfw_majun",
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
	"diy_xjyh_limi",
	"diy_xjyh_zhanghua",
	"diy_xjyh_yanghu",
	"diy_wwqm_liru",
	"diy_wwqm_jiaxu",
	"diy_swyl_shen_zhangjiao",
	"diy_swyl_shen_xuyou",
];

function buildJunLineups(totalGames) {
	const othersNeeded = PLAYER_NUM - 1;
	const othersPool = [];
	while (othersPool.length < totalGames * othersNeeded) {
		othersPool.push(...ALL_28_GENERALS.slice().sort(() => Math.random() - 0.5));
	}
	const lineups = [];
	for (let i = 0; i < totalGames; i++) {
		const zhu = ZHU_POOL[i % ZHU_POOL.length];
		const seats = [zhu];
		for (let s = 0; s < othersNeeded; s++) {
			const idx = othersPool.findIndex(g => !seats.includes(g));
			seats.push(othersPool.splice(idx >= 0 ? idx : 0, 1)[0]);
		}
		lineups.push(seats);
	}
	return lineups;
}

const log = msg => process.stderr.write(`[JUN${PLAYER_NUM}] ${msg}\n`);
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

async function waitForReady(cdp, timeoutMs = 45000) {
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

async function runJun6Game(port, gameIdx, lineup, maxMs = 50000) {
	const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `noname-jun6-${gameIdx}-`));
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
		await waitForReady(cdp);

		await cdp.eval(`(async () => {
			await game.promises.saveConfig("mode", "identity");
			await game.promises.saveConfig("player_number", "${PLAYER_NUM}", "identity");
			await game.promises.saveConfig("cards", ["standard", "extra"]);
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
		await waitForReady(cdp);

		const prepStart = Date.now();
		while (Date.now() - prepStart < 20000) {
			const state = await cdp.eval(`(() => {
				const charBtns = document.querySelectorAll(".dialog .button.character");
				if (charBtns.length > 0 && (!_status.gameStarted || !game.me?.name)) charBtns[0].click();
				const okBtn = Array.from(document.querySelectorAll("#control .control, .control")).find(b => b.textContent && b.textContent.includes("确定"));
				if (okBtn && !_status.gameStarted) okBtn.click();
				return { started: Boolean(_status.gameStarted), players: game.players?.length || 0, meName: game.me?.name || null };
			})()`);
			if (state.started && state.players === PLAYER_NUM && state.meName) break;
			await sleep(350);
		}

		await cdp.eval(`(() => {
			const lineup = ${JSON.stringify(lineup)};
			const zhu = game.zhu || game.players.find(p => p.identity === "zhu") || game.players[0];
			const others = game.players.filter(p => p !== zhu);
			zhu.init(lineup[0]);
			zhu.maxHp++;
			zhu.hp++;
			zhu.update();
			for (let i = 0; i < Math.min(${PLAYER_NUM - 1}, others.length); i++) {
				others[i].init(lineup[i + 1]);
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
					const o2 = game.filterPlayer(q => q !== p && q.isAlive()).slice(0, 2);
					if (o2.length === 2) {
						p.storage.diy_dingzhi = [p, ...o2];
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
				if (!_status.auto) try { ui.click.auto(); } catch {}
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
			const zhu = allP.find(p => p.identity === "zhu");
			const finished = Boolean(_status.over);
			let winnerCamp = "timeout";
			if (finished) {
				if (zhu && zhu.isAlive()) winnerCamp = "主忠胜";
				else if (allP.filter(p => p.isAlive()).every(p => p.identity === "nei")) winnerCamp = "内奸胜";
				else winnerCamp = "反贼胜";
			}
			return {
				finished,
				winnerCamp,
				round: game.roundNumber || 1,
				phase: game.phaseNumber || 0,
				players: allP.map(p => {
					const dmg = (p.getAllHistory("sourceDamage") || []).reduce((a, e) => a + (e.num || 1), 0);
					const sk = (p.getAllHistory("useSkill") || []).filter(e => String(e.skill || "").startsWith("diy_")).length;
					return {
						id: p.name,
						name: get.translation(p.name),
						role: p.identity,
						alive: p.isAlive(),
						hp: p.hp,
						maxHp: p.maxHp,
						dmg,
						sk,
					};
				}),
			};
		})()`);

		log(
			`G${gameIdx}: ${res.finished ? res.winnerCamp : "超时"} R${res.round} P${res.phase} [${res.players
				.map(p => `${p.name}(${p.role}${p.alive ? "" : "阵亡"})`)
				.join(" ")}] errs=${cdp.errors.length}`
		);

		// Report to local ai-companion-server /reflect for memory accumulation
		try {
			await fetch(`${COMPANION_URL}/reflect`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					mode: "identity_6p",
					rounds: res.round,
					winner: res.winnerCamp,
					generals: res.players.map(p => ({
						general_id: p.id,
						general_name: p.name,
						role: p.role,
						survived: p.alive,
						damage_dealt: p.dmg,
						skill_triggers: p.sk,
						won:
							res.winnerCamp === "主忠胜"
								? p.role === "zhu" || p.role === "zhong"
								: res.winnerCamp === "反贼胜"
									? p.role === "fan"
									: p.alive,
					})),
					key_events: [`军六第${gameIdx}局：${res.winnerCamp}，进行至第${res.round}轮第${res.phase}回合`],
				}),
			});
		} catch {}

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
		for (let i = 0; i < 4; i++) {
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
	const lineups = buildJunLineups(TOTAL_GAMES);
	const results = [];
	let cursor = 0;
	async function worker(wId) {
		while (true) {
			const idx = cursor++;
			if (idx >= lineups.length) return;
			try {
				results.push(await runJun6Game(9700 + wId * 20 + (idx % 6), idx + 1, lineups[idx], 55000));
			} catch (e) {
				log(`G${idx + 1} err: ${e.message}`);
			}
		}
	}
	log(`Starting ${TOTAL_GAMES}-game Junzheng ${PLAYER_NUM}-player Identity test (28 DIY generals, ${WORKERS} workers)...`);
	await Promise.all(Array.from({ length: WORKERS }, (_, w) => worker(w)));

	const allErrors = results.flatMap(r => [...r.errors, ...r.alerts]);
	const campStats = { 主忠胜: 0, 反贼胜: 0, 内奸胜: 0, timeout: 0 };
	const genStats = new Map();
	for (const g of results) {
		campStats[g.winnerCamp] = (campStats[g.winnerCamp] || 0) + 1;
		for (const p of g.players) {
			if (!String(p.id).startsWith("diy_")) continue;
			const s = genStats.get(p.id) || { id: p.id, name: p.name, games: 0, survived: 0, totalDmg: 0, totalSkills: 0 };
			s.games++;
			if (p.alive) s.survived++;
			s.totalDmg += p.dmg;
			s.totalSkills += p.sk;
			genStats.set(p.id, s);
		}
	}
	const sorted = Array.from(genStats.values()).sort((a, b) => b.totalDmg / b.games - a.totalDmg / a.games);
	console.log(
		JSON.stringify(
			{
				totalGames: results.length,
				campStats,
				totalErrors: allErrors.length,
				sampleErrors: allErrors.slice(0, 6),
				topDamageGenerals: sorted.slice(0, 12).map(s => ({
					name: s.name,
					games: s.games,
					surviveRate: `${Math.round((s.survived / s.games) * 100)}%`,
					avgDmg: Number((s.totalDmg / s.games).toFixed(2)),
					avgSkills: Number((s.totalSkills / s.games).toFixed(1)),
				})),
				lowActivityGenerals: sorted.slice(-6).map(s => ({
					name: s.name,
					games: s.games,
					surviveRate: `${Math.round((s.survived / s.games) * 100)}%`,
					avgDmg: Number((s.totalDmg / s.games).toFixed(2)),
					avgSkills: Number((s.totalSkills / s.games).toFixed(1)),
				})),
			},
			null,
			2
		)
	);
}

main().catch(e => {
	log(`FATAL: ${e.stack || e.message}`);
	process.exit(1);
});
