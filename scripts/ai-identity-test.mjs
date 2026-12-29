/**
 * 全 55 将军争身份场（6人标准军争：1主 1忠 3反 1内）批量 AI 测试脚本
 * 用法：node scripts/ai-identity-test.mjs [--games=100] [--workers=3] [--players=6]
 * - 统计全 55 将胜率、场均伤害、技能触发、以及 主公/忠臣/反贼/内奸 阵营胜率
 * - 使用 taskkill /F /T + 重试清理临时目录，绝不堆积 C 盘缓存
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const TARGET_URL = "http://127.0.0.1:8081/";

const args = Object.fromEntries(
	process.argv.slice(2).map(a => {
		const [k, v] = a.replace(/^--/, "").split("=");
		return [k, v === undefined ? true : v];
	})
);
const TOTAL_GAMES = Number(args.games || 100);
const WORKERS = Number(args.workers || 3);
const PLAYER_NUM = Number(args.players || 6);

const ALL_GENERALS = [
	"diy_sftx_sunquan", "diy_sftx_liubei", "diy_sftx_caocao",
	"diy_cbfj_mou_huanggai", "diy_cbfj_zhouyu", "diy_cbfj_pangtong", "diy_cbfj_lusu",
	"diy_cwwz_zhongyao", "diy_cwwz_xunxu", "diy_cwwz_dongzhao", "diy_cwwz_zhonghui", "diy_cwwz_xunyu", "diy_cwwz_wanglang", "diy_cwwz_zhenji",
	"diy_jbhc_mou_xusheng", "diy_jbhc_taishici", "diy_jbhc_sunjian", "diy_jbhc_sunshangxiang",
	"diy_xmfw_zhangling", "diy_xmfw_zuoci", "diy_xmfw_majun", "diy_xmfw_huangyueying",
	"diy_jhbf_mou_zhugeliang", "diy_jhbf_feiyi", "diy_jhbf_jiangwei", "diy_jhbf_masu", "diy_jhbf_mouweiyan",
	"diy_dwhs_zhugeke", "diy_dwhs_mou_lukang", "diy_dwhs_luxun",
	"diy_whxh_huangzhong", "diy_whxh_machao", "diy_whxh_zhaoyun", "diy_whxh_zhangfei", "diy_whxh_guanyu",
	"diy_wzlj_zhanghe", "diy_wzlj_zhangliao", "diy_wzlj_yujin", "diy_wzlj_xuhuang", "diy_wzlj_yuejin",
	"diy_xjyh_limi", "diy_xjyh_zhanghua", "diy_xjyh_yanghu", "diy_xjyh_wangyuanji", "diy_xjyh_simazhao", "diy_xjyh_simayi",
	"diy_wwqm_liru", "diy_wwqm_jiaxu", "diy_wwqm_fazheng",
	"diy_swyl_shen_zhangjiao", "diy_swyl_shen_xuyou", "diy_swyl_shenmaliang", "diy_swyl_modiaochan",
	"diy_nmrq_wutugu", "diy_nmrq_zhurong", "diy_nmrq_huaman", "diy_nmrq_menghuo",
	"diy_qgjs_daqiao", "diy_qgjs_xiaoqiao", "diy_qgjs_caiwenji",
	"diy_qxgj_yuanshao", "diy_qxgj_liuyan",
];

const PREFERRED_LORDS = new Set([
	"diy_sftx_caocao", "diy_sftx_liubei", "diy_sftx_sunquan", "diy_xjyh_simazhao",
	"diy_dwhs_mou_lukang", "diy_cwwz_xunxu", "diy_jhbf_feiyi", "diy_cwwz_zhonghui",
	"diy_whxh_guanyu", "diy_wzlj_yujin", "diy_nmrq_menghuo", "diy_nmrq_wutugu",
]);

const log = msg => process.stderr.write(`[JUNZHENG] ${msg}\n`);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function pickLineup(playerNum) {
	// 主公禁用神张角，且一定概率优先选常驻主公将
	const lordPool = ALL_GENERALS.filter(id => id !== "diy_swyl_shen_zhangjiao");
	const prefPool = lordPool.filter(id => PREFERRED_LORDS.has(id));
	const zhuId = Math.random() < 0.45 ? prefPool[Math.floor(Math.random() * prefPool.length)] : lordPool[Math.floor(Math.random() * lordPool.length)];
	const rest = ALL_GENERALS.filter(id => id !== zhuId).sort(() => Math.random() - 0.5);
	return [zhuId, ...rest.slice(0, playerNum - 1)];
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
				if (!desc.includes("NotAllowedError")) {
					this.errors.push(desc.split("\n")[0]);
				}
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
		await sleep(450);
	}
	throw new Error("Noname ready timeout");
}

async function runGame(gameIdx, lineup, port, maxMs = 60000) {
	const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `noname-jz-g${gameIdx}-`));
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
			await game.promises.saveConfig("mode", "identity");
			await game.promises.saveConfig("identity_mode", "normal", "identity");
			await game.promises.saveConfig("player_number", "${PLAYER_NUM}", "identity");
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
			if (zhu && lineup[0]) {
				zhu.init(lineup[0]);
				if (!zhu.isInitFilter("noZhuHp")) {
					zhu.maxHp++;
					zhu.hp++;
					zhu.update();
				}
			}
			for (let i = 0; i < others.length; i++) {
				if (lineup[i + 1]) others[i].init(lineup[i + 1]);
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
			if (!_status.auto) {
				try { ui.click.auto(); } catch {}
			}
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
			const finished = Boolean(_status.over);
			const zhu = allP.find(p => p.identity === "zhu");
			const aliveFans = allP.filter(p => p.identity === "fan" && p.isAlive());
			const aliveNeis = allP.filter(p => p.identity === "nei" && p.isAlive());
			const aliveZhuZhong = allP.filter(p => (p.identity === "zhu" || p.identity === "zhong") && p.isAlive());

			let winCamp = "fan";
			if (finished) {
				if (zhu && zhu.isAlive()) {
					winCamp = "zhu";
				} else if (aliveNeis.length > 0 && aliveFans.length === 0 && aliveZhuZhong.length === 0) {
					winCamp = "nei";
				} else {
					winCamp = "fan";
				}
			} else {
				// 超时按阵营剩余有效战力估算
				const scoreOf = p => (p.isAlive() ? Math.max(0, p.hp) * 2 + p.countCards("h") * 0.4 : 0);
				const zzScore = allP.filter(p => p.identity === "zhu" || p.identity === "zhong").reduce((s, p) => s + scoreOf(p), 0);
				const fanScore = allP.filter(p => p.identity === "fan").reduce((s, p) => s + scoreOf(p), 0);
				const neiScore = allP.filter(p => p.identity === "nei").reduce((s, p) => s + scoreOf(p), 0);
				if (zzScore >= fanScore && zzScore >= neiScore) winCamp = "zhu";
				else if (neiScore > fanScore && neiScore > zzScore) winCamp = "nei";
				else winCamp = "fan";
			}

			return {
				finished,
				winCamp,
				round: game.roundNumber || 1,
				phase: game.phaseNumber || 0,
				players: allP.map(p => {
					const id = p.identity;
					const won =
						winCamp === "zhu"
							? id === "zhu" || id === "zhong"
							: winCamp === "nei"
								? id === "nei"
								: id === "fan";
					const dmg = (p.getAllHistory("sourceDamage") || []).reduce((acc, e) => acc + (e.num || 1), 0);
					const sk = (p.getAllHistory("useSkill") || []).filter(e => String(e.skill || "").startsWith("diy_")).length;
					return {
						id: p.name,
						name: get.translation(p.name),
						identity: id,
						alive: p.isAlive(),
						won,
						dmg,
						sk,
					};
				}),
			};
		})()`);

		const campLabel = res.winCamp === "zhu" ? "主忠胜" : res.winCamp === "nei" ? "内奸胜" : "反贼胜";
		log(`G${gameIdx}: ${res.finished ? "完赛" : "超时"} ${campLabel} R${res.round} P${res.phase} errs=${cdp.errors.length}`);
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
	log(`Starting ${TOTAL_GAMES}-game ${PLAYER_NUM}-player Junzheng Identity test (${ALL_GENERALS.length} generals, ${WORKERS} workers)...`);
	const results = [];
	let cursor = 0;

	async function workerLoop(wId) {
		while (true) {
			const idx = cursor++;
			if (idx >= TOTAL_GAMES) return;
			const lineup = pickLineup(PLAYER_NUM);
			try {
				const r = await runGame(idx + 1, lineup, 9340 + wId);
				results.push(r);
			} catch (e) {
				log(`G${idx + 1} err: ${e.message}`);
			}
		}
	}

	await Promise.all(Array.from({ length: WORKERS }, (_, i) => workerLoop(i)));

	const totalGames = results.length;
	const finishedNaturally = results.filter(r => r.finished).length;
	const zhuCampWins = results.filter(r => r.winCamp === "zhu").length;
	const fanCampWins = results.filter(r => r.winCamp === "fan").length;
	const neiCampWins = results.filter(r => r.winCamp === "nei").length;

	const stats = new Map();
	for (const r of results) {
		for (const p of r.players) {
			if (!p.id?.startsWith("diy_")) continue;
			const cur = stats.get(p.id) || {
				id: p.id,
				name: p.name,
				games: 0,
				wins: 0,
				dmg: 0,
				sk: 0,
				byRole: { zhu: [0, 0], zhong: [0, 0], fan: [0, 0], nei: [0, 0] },
			};
			cur.games++;
			if (p.won) cur.wins++;
			cur.dmg += p.dmg;
			cur.sk += p.sk;
			if (cur.byRole[p.identity]) {
				cur.byRole[p.identity][1]++;
				if (p.won) cur.byRole[p.identity][0]++;
			}
			stats.set(p.id, cur);
		}
	}

	const leaderboard = [...stats.values()]
		.sort((a, b) => b.wins / b.games - a.wins / a.games || b.dmg / b.games - a.dmg / a.games)
		.map(s => ({
			name: s.name,
			id: s.id,
			games: s.games,
			winRate: `${Math.round((s.wins / s.games) * 100)}% (${s.wins}/${s.games})`,
			zhu: s.byRole.zhu[1] ? `${s.byRole.zhu[0]}/${s.byRole.zhu[1]}` : "-",
			zhong: s.byRole.zhong[1] ? `${s.byRole.zhong[0]}/${s.byRole.zhong[1]}` : "-",
			fan: s.byRole.fan[1] ? `${s.byRole.fan[0]}/${s.byRole.fan[1]}` : "-",
			nei: s.byRole.nei[1] ? `${s.byRole.nei[0]}/${s.byRole.nei[1]}` : "-",
			avgDmg: Number((s.dmg / s.games).toFixed(2)),
			avgSkills: Number((s.sk / s.games).toFixed(1)),
		}));

	const allErrors = results.flatMap(r => [...r.errors, ...r.alerts]);
	console.log(
		JSON.stringify(
			{
				mode: `junzheng_${PLAYER_NUM}p`,
				totalGames,
				finishedNaturally,
				factionWinRates: {
					zhuAndZhong: `${totalGames ? Math.round((zhuCampWins / totalGames) * 100) : 0}% (${zhuCampWins}/${totalGames})`,
					fan: `${totalGames ? Math.round((fanCampWins / totalGames) * 100) : 0}% (${fanCampWins}/${totalGames})`,
					nei: `${totalGames ? Math.round((neiCampWins / totalGames) * 100) : 0}% (${neiCampWins}/${totalGames})`,
				},
				totalErrors: allErrors.length,
				sampleErrors: allErrors.slice(0, 6),
				leaderboard,
			},
			null,
			2
		)
	);
}

main();
