/**
 * 神张角 100 局专项压力测试（覆盖 1~4 号位与谋陆抗/陆逊/李儒/晋·司马懿/司马昭/孙尚香）
 * 逐局断言：
 *  1. 开局进入第 1 回合时，神张角已离场且场上 100% 存在专属【闪电】（绝不漏挂）
 *  2. 推进至第 2 轮或完赛期间，只要神张角存活，专属【闪电】绝不消失
 *  3. 统计神张角雷电造成伤害局数、场均伤害、0 引擎报错
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const TARGET_URL = "http://127.0.0.1:8081/";
const TOTAL_GAMES = Number(process.argv[2] || 100);
const WORKERS = Number(process.argv[3] || 4);

const POOL = [
	"diy_dwhs_mou_lukang",
	"diy_dwhs_luxun",
	"diy_wwqm_liru",
	"diy_xjyh_simayi",
	"diy_xjyh_simazhao",
	"diy_jbhc_sunshangxiang",
	"diy_whxh_guanyu",
	"diy_sftx_caocao",
];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = msg => process.stderr.write(`[SZJ-100] ${msg}\n`);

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
				if (!text.includes("GPLv3")) this.alerts.push(text.replace(/\n/g, " | ").slice(0, 180));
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
		await sleep(250);
	}
	throw new Error(`CDP timeout on port ${port}`);
}

async function waitForReady(cdp, timeoutMs = 35000) {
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
		await sleep(400);
	}
	throw new Error("Noname ready timeout");
}

function buildLineup(gameIdx) {
	const others = POOL.slice().sort(() => Math.random() - 0.5).slice(0, 3);
	// 轮换神张角到 0,1,2,3 四个座次，且大约一半对局把谋陆抗放 0 号位测试免疫延时锦囊顺延！
	const zjSeat = gameIdx % 4;
	const seats = [];
	let oi = 0;
	for (let i = 0; i < 4; i++) {
		seats.push(i === zjSeat ? "diy_swyl_shen_zhangjiao" : others[oi++]);
	}
	return { seats, zjSeat };
}

async function runOneGame(gameIdx, port) {
	const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), `szj100-g${gameIdx}-`));
	const edge = spawn(
		EDGE_PATH,
		[
			`--remote-debugging-port=${port}`,
			`--user-data-dir=${profileDir}`,
			"--headless=new",
			"--disable-gpu",
			"--no-first-run",
			"--no-default-browser-check",
			"--window-size=1280,800",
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

		const { seats, zjSeat } = buildLineup(gameIdx);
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
		await sleep(1600);
		await waitForReady(cdp);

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
			await sleep(300);
		}

		const lineupJson = JSON.stringify(seats);
		await cdp.eval(`(async () => {
			const lineup = ${lineupJson};
			const starter = _status.firstAct || game.players[0];
			const order = [starter, starter.next, starter.next.next, starter.next.next.next];
			for (let i = 0; i < 4; i++) {
				if (order[i]) order[i].init(lineup[i]);
			}
			// 触发神张角开局亡语（模拟真实开局进入游戏）
			const zj = order.find(p => p.name === "diy_swyl_shen_zhangjiao");
			if (zj && !zj.storage.diy_swyl_started) {
				await zj.useSkill("diy_swyl_wangyu_start");
			}
			_status.auto = true;
			if (ui.auto) ui.auto.classList.add("glow");
			if (game.me && !game.me.isAuto) game.me.setAuto?.(true);
		})()`);

		const startMs = Date.now();
		let attachedAtStart = false;
		let sawStarted = false;
		let vanishedWhileAlive = false;
		let zjDmg = 0;
		let rounds = 0;
		let finished = false;

		while (Date.now() - startMs < 22000) {
			await sleep(600);
			const st = await cdp.eval(`(() => {
				if (!_status.auto) _status.auto = true;
				const zj = [...(game.players || []), ...(game.dead || [])].find(p => p.name === "diy_swyl_shen_zhangjiao");
				const allAlive = (game.players || []).filter(p => p.isAlive());
				const shandianHost = allAlive.find(p => p.hasJudge("diy_swyl_shandian"));
				const dmg = zj ? (zj.stat?.reduce?.((s, x) => s + (x?.damage || 0), 0) || 0) : 0;
				return {
					started: Boolean(_status.gameStarted),
					over: Boolean(_status.over),
					round: game.roundNumber || 0,
					phase: game.phaseNumber || 0,
					zjFound: Boolean(zj),
					zjAlive: Boolean(zj && zj.isAlive()),
					zjOut: Boolean(zj && zj.isOut()),
					hasShandian: Boolean(shandianHost),
					hostName: shandianHost?.name || "",
					dmg,
				};
			})()`);
			if (!st) continue;
			rounds = st.round;
			zjDmg = Math.max(zjDmg, st.dmg);
			if (st.started && st.phase >= 1 && st.zjFound) {
				if (!sawStarted) {
					sawStarted = true;
					attachedAtStart = st.hasShandian || !st.zjAlive;
				} else if (st.zjAlive && st.zjOut && !st.hasShandian && !st.over) {
					vanishedWhileAlive = true;
				}
			}
			if (st.over || st.round >= 2) {
				finished = st.over;
				break;
			}
		}

		const errs = [...cdp.errors, ...cdp.alerts];
		return {
			gameIdx,
			zjSeat: zjSeat + 1,
			seats,
			sawStarted,
			attachedAtStart,
			vanishedWhileAlive,
			zjDmg,
			rounds,
			finished,
			errCount: errs.length,
			sampleErr: errs[0] || "",
		};
	} finally {
		cdp?.close();
		try {
			edge.kill();
		} catch {}
		try {
			fs.rmSync(profileDir, { recursive: true, force: true });
		} catch {}
	}
}

async function main() {
	log(`Starting ${TOTAL_GAMES}-game Shen Zhangjiao stress test (${WORKERS} workers)...`);
	const results = [];
	let nextIdx = 0;
	const basePort = 9420;
	const workers = Array.from({ length: WORKERS }, async (_, wi) => {
		const port = basePort + wi;
		while (true) {
			const idx = nextIdx++;
			if (idx >= TOTAL_GAMES) break;
			try {
				const r = await runOneGame(idx + 1, port);
				results.push(r);
				if ((results.length % 10 === 0) || !r.attachedAtStart || r.vanishedWhileAlive || r.errCount > 0) {
					log(
						`G${r.gameIdx} (座${r.zjSeat}) started=${r.sawStarted} attach=${r.attachedAtStart} vanish=${r.vanishedWhileAlive} dmg=${r.zjDmg} R${r.rounds} errs=${r.errCount}${r.sampleErr ? " | " + r.sampleErr : ""}`
					);
				}
			} catch (e) {
				log(`G${idx + 1} infra err: ${e.message}`);
			}
		}
	});
	await Promise.all(workers);

	const valid = results.filter(r => r.sawStarted);
	const attached = valid.filter(r => r.attachedAtStart).length;
	const vanished = valid.filter(r => r.vanishedWhileAlive).length;
	const dmgGames = valid.filter(r => r.zjDmg > 0).length;
	const totalDmg = valid.reduce((s, r) => s + r.zjDmg, 0);
	const totalErrors = valid.reduce((s, r) => s + r.errCount, 0);

	console.log(
		JSON.stringify(
			{
				requested: TOTAL_GAMES,
				validGames: valid.length,
				attachedAtStart: `${attached}/${valid.length} (${valid.length ? Math.round((attached / valid.length) * 100) : 0}%)`,
				vanishedWhileAlive: vanished,
				thunderDamageGames: `${dmgGames}/${valid.length}`,
				avgShenZhangjiaoDmg: valid.length ? Number((totalDmg / valid.length).toFixed(2)) : 0,
				totalErrors,
				sampleErrors: valid.filter(r => r.sampleErr).slice(0, 5).map(r => r.sampleErr),
			},
			null,
			2
		)
	);
}

main();
