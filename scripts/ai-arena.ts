import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const EDGE_PATHS = [
	"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
	"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
	"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
];

function findBrowser(): string {
	for (const p of EDGE_PATHS) {
		if (fs.existsSync(p)) {
			return p;
		}
	}
	throw new Error("未找到本地 Edge/Chrome 浏览器，请安装 Edge 或 Chrome 后重试");
}

function sleep(ms: number) {
	return new Promise(r => setTimeout(r, ms));
}

class CDPClient {
	ws: WebSocket;
	nextId = 1;
	pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
	errors: string[] = [];
	alerts: string[] = [];

	constructor(wsUrl: string) {
		this.ws = new WebSocket(wsUrl);
	}

	async connect() {
		await new Promise<void>((resolve, reject) => {
			this.ws.addEventListener("open", () => resolve(), { once: true });
			this.ws.addEventListener("error", () => reject(new Error("CDP WebSocket error")), { once: true });
		});
		this.ws.addEventListener("message", ev => {
			const msg = JSON.parse(String(ev.data));
			if (msg.id && this.pending.has(msg.id)) {
				const { resolve, reject, timer } = this.pending.get(msg.id)!;
				clearTimeout(timer);
				this.pending.delete(msg.id);
				if (msg.error) {
					reject(new Error(msg.error.message));
				} else {
					resolve(msg.result);
				}
			} else if (msg.method === "Runtime.exceptionThrown") {
				const desc = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || "";
				this.errors.push(desc.split("\n")[0]);
			} else if (msg.method === "Page.javascriptDialogOpening") {
				const text = String(msg.params?.message || "");
				if (!text.includes("GPLv3")) {
					this.alerts.push(text.replace(/\n/g, " | ").slice(0, 260));
				}
				this.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
			}
		});
		await this.send("Runtime.enable");
		await this.send("Page.enable");
	}

	send(method: string, params: Record<string, any> = {}, timeoutMs = 20000): Promise<any> {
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

	async eval<T = any>(expression: string): Promise<T> {
		const res = await this.send("Runtime.evaluate", {
			expression,
			awaitPromise: true,
			returnByValue: true,
		});
		if (res.exceptionDetails) {
			throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
		}
		return res.result?.value as T;
	}

	close() {
		try {
			this.ws.close();
		} catch {}
	}
}

async function waitForCDP(port: number, urlPrefix: string, timeoutMs = 20000): Promise<string> {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		try {
			const res = await fetch(`http://127.0.0.1:${port}/json/list`);
			const list = (await res.json()) as any[];
			const page = list.find(t => t.type === "page" && String(t.url).startsWith(urlPrefix));
			if (page?.webSocketDebuggerUrl) {
				return page.webSocketDebuggerUrl;
			}
		} catch {}
		await sleep(400);
	}
	throw new Error("等待浏览器 CDP 调试端口超时");
}

async function waitForNonameReady(cdp: CDPClient, timeoutMs = 45000): Promise<void> {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		try {
			const ok = await cdp.eval<boolean>(`(async () => {
				const skipBtn = Array.from(document.querySelectorAll("#control .control, .control")).find(b => b.textContent && b.textContent.includes("跳过"));
				if (skipBtn) skipBtn.click();
				if (!globalThis.__noname && document.body && document.body.children.length > 0) {
					globalThis.__noname = await import("/noname.js");
				}
				const m = globalThis.__noname;
				if (m) {
					globalThis.lib = m.lib;
					globalThis.game = m.game;
					globalThis.ui = m.ui;
					globalThis.get = m.get;
					globalThis.ai = m.ai;
					globalThis._status = m._status;
				}
				return Boolean(m?.lib?.character && Object.keys(m.lib.character).length > 10 && m?.game && m?.ui && m?._status);
			})()`);
			if (ok) {
				return;
			}
		} catch {}
		await sleep(800);
	}
	throw new Error("等待无名杀初始化超时");
}

interface AggStat {
	general_id: string;
	general_name: string;
	games: number;
	wins: number;
	totalRounds: number;
	totalDamage: number;
	totalDraws: number;
	skillTriggers: number;
	insights: string[];
}

async function runSingleMatch(
	browserPath: string,
	port: number,
	nonameUrl: string,
	serverUrl: string,
	durationSec: number,
	pool: string[]
) {
	const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "noname-arena-"));
	const proc = spawn(
		browserPath,
		[
			"--headless=new",
			`--remote-debugging-port=${port}`,
			`--user-data-dir=${userDataDir}`,
			"--disable-gpu",
			"--no-first-run",
			"--no-default-browser-check",
			"--autoplay-policy=no-user-gesture-required",
			"--mute-audio",
			nonameUrl,
		],
		{ stdio: "ignore" }
	);

	let cdp: CDPClient | undefined;
	try {
		const wsUrl = await waitForCDP(port, nonameUrl);
		cdp = new CDPClient(wsUrl);
		await cdp.connect();
		await waitForNonameReady(cdp);

		await cdp.eval(`(async () => {
			await game.promises.saveConfig("extensions", ["reconstruct_sgs", "ai_companion"]);
			await game.promises.saveConfig("extension_reconstruct_sgs_enable", true);
			await game.promises.saveConfig("extension_ai_companion_enable", true);
			await game.promises.saveConfig("extension_ai_companion_server_url", ${JSON.stringify(serverUrl)});
			await game.promises.saveConfig("characters", []);
			await game.promises.saveConfig("new_tutorial", true);
			await game.promises.saveConfig("change_card", "disabled");
			await game.promises.saveConfig("auto_confirm", true);
			await game.promises.saveConfig("skip_shan", true);
			await game.promises.saveConfig("duration", "100");
		})()`);

		await cdp.send("Page.reload", { ignoreCache: true });
		await sleep(2500);
		await waitForNonameReady(cdp);

		const prepStart = Date.now();
		while (Date.now() - prepStart < 20000) {
			const state = await cdp.eval<any>(`(() => {
				const charBtns = document.querySelectorAll(".dialog .button.character");
				if (charBtns.length > 0 && (!_status.gameStarted || !game.me?.name)) charBtns[0].click();
				const okBtn = Array.from(document.querySelectorAll("#control .control")).find(b => b.textContent.includes("确定"));
				if (okBtn && (!_status.gameStarted || !game.me?.name)) okBtn.click();
				if (_status.gameStarted && !_status.auto) {
					try { ui.click.auto(); } catch {}
				}
				return { started: Boolean(_status.gameStarted), players: game.players?.length || 0, meName: game.me?.name || null };
			})()`);
			if (state.started && state.players >= 2 && state.meName) {
				break;
			}
			await sleep(500);
		}

		// 若用户指定了参战武将池，按池覆盖本局出场武将
		if (pool.length > 0) {
			await cdp.eval(`(() => {
				const pool = ${JSON.stringify(pool)};
				for (let i = 0; i < game.players.length && i < pool.length; i++) {
					if (lib.character[pool[i]]) {
						game.players[i].init(pool[i]);
					}
				}
				if (!_status.auto) ui.click.auto();
			})()`);
		}

		const startMs = Date.now();
		let lastPhase = -1;
		let stalled = false;
		let sameTicks = 0;
		while (Date.now() - startMs < durationSec * 1000) {
			await sleep(3000);
			const tick = await cdp.eval<any>(`(() => {
				if (!_status.auto) {
					try { ui.click.auto(); } catch {}
				}
				return {
					round: game.roundNumber || 1,
					phase: game.phaseNumber || 0,
					over: Boolean(_status.over),
				};
			})()`);
			if (tick.over) {
				break;
			}
			if (tick.phase === lastPhase) {
				sameTicks++;
			} else {
				sameTicks = 0;
				lastPhase = tick.phase;
			}
			if (sameTicks >= 6) {
				stalled = true;
				break;
			}
		}

		const summary = await cdp.eval<any>(`(() => {
			const allP = [...(game.players || []), ...(game.dead || [])];
			const dmgStats = _status._aiCompanionDamageStats || {};
			const drawStats = _status._aiCompanionDrawStats || {};
			const skillStats = _status._aiCompanionSkillStats || {};
			const diySkillsContext = {};
			for (const p of allP) {
				for (const s of p.skills || []) {
					if (String(s).startsWith("diy_") && !diySkillsContext[s]) {
						diySkillsContext[s] = {
							name: get.translation(s),
							desc: lib.translate[s + "_info"] || "",
						};
					}
				}
			}
			return {
				rounds: game.roundNumber || 1,
				phase: game.phaseNumber || 0,
				over: Boolean(_status.over),
				winner_side: _status.over ? "finished" : "timeout_eval",
				generals: allP.map(p => ({
					general_id: p.name,
					general_name: get.translation(p.name),
					identity: p.identity || "unknown",
					won: p.isAlive(),
					survived_rounds: game.roundNumber || 1,
					damage_dealt: dmgStats[p.name] || 0,
					cards_drawn: drawStats[p.name] || 0,
					skill_triggers: skillStats[p.name] || {},
				})),
				key_events: (_status._aiCompanionLogs || []).slice(-20),
				diy_skills_context: diySkillsContext,
			};
		})()`);

		return {
			summary,
			stalled,
			errors: cdp.errors.slice(),
			alerts: cdp.alerts.slice(),
		};
	} finally {
		if (cdp) {
			cdp.close();
		}
		proc.kill();
		try {
			fs.rmSync(userDataDir, { recursive: true, force: true });
		} catch {}
	}
}

async function main() {
	const { values } = parseArgs({
		args: process.argv.slice(2),
		options: {
			games: { type: "string", default: "2" },
			duration: { type: "string", default: "30" },
			generals: { type: "string", default: "" },
			noname: { type: "string", default: "http://127.0.0.1:8081/" },
			server: { type: "string", default: "http://127.0.0.1:8787" },
			out: { type: "string", default: "reports/balance-report.md" },
		},
	});

	const gamesCount = Math.max(1, Number(values.games) || 2);
	const durationSec = Math.max(10, Number(values.duration) || 30);
	const pool = (values.generals || "")
		.split(",")
		.map(s => s.trim())
		.filter(Boolean);
	const nonameUrl = values.noname!;
	const serverUrl = values.server!.replace(/\/+$/, "");
	const outPath = path.resolve(process.cwd(), values.out!);
	const browserPath = findBrowser();

	const agg = new Map<string, AggStat>();
	const anomalies: string[] = [];

	console.log(`[ai-arena] 启动自动互殴训练：共 ${gamesCount} 局，每局最长 ${durationSec}s，陪玩服务=${serverUrl}`);

	for (let i = 1; i <= gamesCount; i++) {
		console.log(`[ai-arena] === 第 ${i}/${gamesCount} 局开始 ===`);
		const result = await runSingleMatch(browserPath, 9240 + i, nonameUrl, serverUrl, durationSec, pool);
		if (result.stalled) {
			anomalies.push(`第 ${i} 局出现单阶段超过 18 秒停滞（疑似技能卡手或长连招动画）`);
		}
		for (const err of [...result.errors, ...result.alerts]) {
			anomalies.push(`第 ${i} 局异常：${err}`);
		}

		// 调用本地 /reflect 积累武将实战记忆
		let reflectInsights: Record<string, string[]> = {};
		try {
			const res = await fetch(`${serverUrl}/reflect`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(result.summary),
			});
			if (res.ok) {
				const data = (await res.json()) as any;
				reflectInsights = data.insights || {};
				console.log(`[ai-arena] 第 ${i} 局复盘记忆已写入：${(data.updated_generals || []).join(", ")}`);
			}
		} catch {
			console.log(`[ai-arena] 第 ${i} 局跳过 /reflect（本地陪玩服务未启动，已优雅降级）`);
		}

		for (const g of result.summary.generals || []) {
			if (!String(g.general_id).startsWith("diy_")) {
				continue;
			}
			const cur = agg.get(g.general_id) ?? {
				general_id: g.general_id,
				general_name: g.general_name,
				games: 0,
				wins: 0,
				totalRounds: 0,
				totalDamage: 0,
				totalDraws: 0,
				skillTriggers: 0,
				insights: [],
			};
			cur.games++;
			if (g.won) {
				cur.wins++;
			}
			cur.totalRounds += g.survived_rounds || 1;
			cur.totalDamage += g.damage_dealt || 0;
			cur.totalDraws += g.cards_drawn || 0;
			cur.skillTriggers += Object.values(g.skill_triggers || {}).reduce<number>((a, b) => a + Number(b || 0), 0);
			const tips = reflectInsights[g.general_id] || [];
			for (const t of tips) {
				if (!cur.insights.includes(t)) {
					cur.insights.push(t);
				}
			}
			agg.set(g.general_id, cur);
		}
	}

	const rows = Array.from(agg.values()).sort((a, b) => b.wins / b.games - a.wins / a.games);
	const overpowered = rows.filter(r => r.games >= 2 && r.wins / r.games >= 0.75 && r.totalDamage / r.games >= 3);
	const underperforming = rows.filter(r => r.skillTriggers === 0 || (r.games >= 2 && r.wins / r.games <= 0.25));

	const md = [
		"# DIY 武将自动互殴与平衡性体检报告",
		"",
		`- 生成时间：${new Date().toISOString().slice(0, 19).replace("T", " ")}`,
		`- 对局数：${gamesCount} 局（单局时长上限 ${durationSec}s）`,
		`- 复盘记忆目录：\`ai-companion-server/memory/generals/\``,
		"",
		"## 一、参战武将核心数据",
		"",
		"| 武将 | ID | 出场 | 存活/胜率 | 场均轮数 | 场均伤害 | 场均摸牌 | 技能触发总次 |",
		"| --- | --- | --- | --- | --- | --- | --- | --- |",
		...rows.map(r => {
			const wr = `${Math.round((r.wins / r.games) * 100)}%`;
			return `| ${r.general_name} | \`${r.general_id}\` | ${r.games} | ${wr} | ${(r.totalRounds / r.games).toFixed(1)} | ${(r.totalDamage / r.games).toFixed(1)} | ${(r.totalDraws / r.games).toFixed(1)} | ${r.skillTriggers} |`;
		}),
		"",
		"## 二、平衡性与机制体检结论",
		"",
		"### 疑似超模点",
		...(overpowered.length > 0
			? overpowered.map(r => `- **${r.general_name}**（\`${r.general_id}\`）：胜率 ${Math.round((r.wins / r.games) * 100)}%，场均伤害 ${(r.totalDamage / r.games).toFixed(1)}，建议复核数值上限。`)
			: ["- 本批次暂未发现显著超模武将（可增加 `--games 10` 扩大样本量）。"]),
		"",
		"### 疑似机制卡手 / 触发偏低",
		...(underperforming.length > 0
			? underperforming.map(r => `- **${r.general_name}**（\`${r.general_id}\`）：技能触发次数 ${r.skillTriggers}，建议检查发动条件门槛或 AI 权重。`)
			: ["- 本批次未发现明显零触发卡手武将。"]),
		"",
		"### 运行时异常与停滞记录",
		...(anomalies.length > 0 ? anomalies.map(a => `- ${a}`) : ["- 0 运行时异常，0 引擎报错弹窗。"]),
		"",
		"## 三、本轮 AI 复盘提炼摘要",
		"",
		...rows.flatMap(r => (r.insights.length > 0 ? [`- **${r.general_name}**：${r.insights.slice(0, 2).join("；")}`] : [])),
		"",
	].join("\n");

	await fsp.mkdir(path.dirname(outPath), { recursive: true });
	await fsp.writeFile(outPath, md, "utf8");
	console.log(`[ai-arena] 体检报告已生成：${outPath}`);
}

main().catch(err => {
	console.error("[ai-arena] 失败:", err);
	process.exit(1);
});
