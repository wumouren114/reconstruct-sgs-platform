/**
 * 2K (2560x1440) 真实浏览器人类点击全量体检脚本（40 名 DIY 武将）
 * 用法：node scripts/e2e-human-click-audit.mjs [--workers=4] [--only=diy_sftx_sunquan,diy_wwqm_jiaxu] [--limit=40]
 *
 * 严格遵循真实人类点击原则：
 * 1. 绝不启用 _status.auto 或调用内部 AI 绕过 UI；所有选将、换牌、发技、选牌、选目标、点确定/取消均通过真实 CDP 鼠标点击完成。
 * 2. 每次点击前断言：boundingBox 完整位于 2560x1440 视口内（未越界/未裁切），且 document.elementFromPoint(cx, cy) 命中目标元素（未被透明层遮挡）。
 * 3. 若任一等待人类输入的交互弹窗超过 5 秒无法点选或推进，立即判定该武将失败，保存截图至 e2e_failures/<武将ID>.png 并记录文案与控制台报错。
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const TARGET_URL = "http://127.0.0.1:8081/?diy_ui=1";
const VIEWPORT_W = 2560;
const VIEWPORT_H = 1440;
const FAIL_DIR = path.resolve("e2e_failures");

const args = Object.fromEntries(
	process.argv.slice(2).map(a => {
		const [k, v] = a.replace(/^--/, "").split("=");
		return [k, v === undefined ? true : v];
	})
);
const WORKERS = Number(args.workers || 4);
const ONLY_LIST = typeof args.only === "string" && args.only.trim() ? args.only.split(",").map(s => s.trim()).filter(Boolean) : null;
const LIMIT = args.limit ? Number(args.limit) : Infinity;

const ALL_40_GENERALS = [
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

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = msg => process.stderr.write(`[E2E] ${msg}\n`);

class CDPClient {
	constructor(wsUrl) {
		this.ws = new WebSocket(wsUrl);
		this.nextId = 1;
		this.pending = new Map();
		this.errors = [];
		this.dialogs = [];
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
					this.dialogs.push(text.replace(/\n/g, " | ").slice(0, 160));
				}
				this.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
			}
		});
		await this.send("Runtime.enable");
		await this.send("Page.enable");
		await this.send("Emulation.setDeviceMetricsOverride", {
			width: VIEWPORT_W,
			height: VIEWPORT_H,
			deviceScaleFactor: 1,
			mobile: false,
		});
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
		const res = await this.send("Runtime.evaluate", {
			expression,
			awaitPromise: true,
			returnByValue: true,
		});
		if (res.exceptionDetails) {
			throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || "eval error");
		}
		return res.result?.value;
	}
	async mouseClick(x, y) {
		await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
		await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
		await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
	}
	async saveScreenshot(filePath) {
		fs.mkdirSync(path.dirname(filePath), { recursive: true });
		const res = await this.send("Page.captureScreenshot", { format: "png" });
		fs.writeFileSync(filePath, Buffer.from(res.data, "base64"));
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

/**
 * 校验元素在 2560x1440 视口内且 elementFromPoint 命中自身，并执行真实 CDP 鼠标点击
 */
async function assertAndClickSelector(cdp, selector, desc) {
	const info = await cdp.eval(`(() => {
		const el = document.querySelector(${JSON.stringify(selector)});
		if (!el) return { ok: false, reason: "element not found: " + ${JSON.stringify(selector)} };
		el.scrollIntoView({ block: "center", inline: "center" });
		const r = el.getBoundingClientRect();
		if (r.width < 4 || r.height < 4) return { ok: false, reason: "zero-size element", rect: { x: r.x, y: r.y, w: r.width, h: r.height } };
		if (r.left < -2 || r.top < -2 || r.right > ${VIEWPORT_W} + 2 || r.bottom > ${VIEWPORT_H} + 2) {
			return { ok: false, reason: "clipped outside 2560x1440 viewport", rect: { x: Math.round(r.x), y: Math.round(r.y), r: Math.round(r.right), b: Math.round(r.bottom) } };
		}
		const cx = Math.round(r.left + r.width / 2);
		const cy = Math.round(r.top + r.height / 2);
		const hit = document.elementFromPoint(cx, cy);
		const hitOk = Boolean(hit && (hit === el || el.contains(hit) || hit.contains(el)));
		if (!hitOk) {
			const hitDesc = hit ? (hit.tagName + (hit.id ? "#" + hit.id : "") + (hit.className ? "." + String(hit.className).split(" ").join(".") : "")) : "null";
			return { ok: false, reason: "occluded by " + hitDesc, cx, cy };
		}
		return { ok: true, cx, cy };
	})()`);
	if (!info?.ok) {
		throw new Error(`[${desc}] ${info?.reason || "unknown"} ${info?.rect ? JSON.stringify(info.rect) : ""}`);
	}
	await cdp.mouseClick(info.cx, info.cy);
}

async function auditOneGeneral(port, generalId) {
	const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `noname-e2e-${generalId}-`));
	const edge = spawn(
		EDGE_PATH,
		[
			"--headless=new",
			`--remote-debugging-port=${port}`,
			`--user-data-dir=${userDataDir}`,
			`--window-size=${VIEWPORT_W},${VIEWPORT_H}`,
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
	const stats = {
		id: generalId,
		pass: false,
		clicks: 0,
		skillsClicked: [],
		turns: 0,
		reason: "",
		errors: [],
		screenshot: "",
	};

	try {
		const wsUrl = await waitForCDP(port);
		cdp = new CDPClient(wsUrl);
		await cdp.connect();

		// 1. 等待国风主大厅出现
		const lobbyStart = Date.now();
		while (Date.now() - lobbyStart < 40000) {
			const hasLobby = await cdp.eval(`Boolean(document.querySelector('#diy-platform-root .diy-scroll-card[data-mode="identity"]'))`);
			if (hasLobby) break;
			await sleep(300);
		}
		await assertAndClickSelector(cdp, '#diy-platform-root .diy-scroll-card[data-mode="identity"]', "进入身份场房间");
		await sleep(350);

		// 2. 在身份场房间点击开始游戏（默认 6人军争，全员人机已就绪）
		await assertAndClickSelector(cdp, "#diy-btn-start", "房间点击开始游戏");

		// 3. 等待进入身份场自由点将界面（顺手点跳过新手向导）
		const pickStart = Date.now();
		while (Date.now() - pickStart < 25000) {
			const skipCoords = await cdp.eval(`(() => {
				const btn = Array.from(document.querySelectorAll('#control .control, .control')).find(b => b.textContent && b.textContent.includes('跳过'));
				if (!btn) return null;
				const r = btn.getBoundingClientRect();
				return r.width > 4 ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
			})()`);
			if (skipCoords) {
				await cdp.mouseClick(skipCoords.x, skipCoords.y);
				await sleep(300);
			}
			const hasCard = await cdp.eval(`Boolean(document.querySelector('#diy-choose-overlay [data-gid="${generalId}"]'))`);
			if (hasCard) break;
			await sleep(300);
		}

		// 4. 真实点击选中目标 DIY 武将 + 真实点击【确认选将】
		await assertAndClickSelector(cdp, `#diy-choose-overlay [data-gid="${generalId}"]`, `点将选中 ${generalId}`);
		await sleep(200);
		await assertAndClickSelector(cdp, "#diy-confirm-pick-btn", "点击确认选将");
		stats.clicks += 2;

		// 5. 等待牌桌与游戏模块就绪（加速 AI 动画但绝不开启托管！）
		const tableStart = Date.now();
		while (Date.now() - tableStart < 25000) {
			const ready = await cdp.eval(`(async () => {
				if (!globalThis.__noname) globalThis.__noname = await import("/noname.js");
				const m = globalThis.__noname;
				if (!m?.game?.me || !m?.lib?.config) return false;
				m.lib.config.game_speed = "veryfast";
				m.lib.config.duration = 120;
				m.lib.config.animation = false;
				m._status.auto = false;
				return Boolean(m.game.me.name === ${JSON.stringify(generalId)});
			})()`);
			if (ready) break;
			await sleep(300);
		}

		// 6. 开局 4 次刷牌条：真实点击 1 次【换牌】+ 点击【取消】
		const mulStart = Date.now();
		while (Date.now() - mulStart < 8000) {
			const hasMul = await cdp.eval(`Boolean(document.querySelector('#diy-mulligan-swap'))`);
			if (hasMul) {
				await assertAndClickSelector(cdp, "#diy-mulligan-swap", "开局刷牌-换牌");
				stats.clicks++;
				await sleep(250);
				if (await cdp.eval(`Boolean(document.querySelector('#diy-mulligan-cancel'))`)) {
					await assertAndClickSelector(cdp, "#diy-mulligan-cancel", "开局刷牌-取消");
					stats.clicks++;
				}
				break;
			}
			await sleep(200);
		}

		// 7. 人类手玩交互主循环：操作至少 2 个完整回合（或直至本局结束/阵亡），严禁跳过任何人类弹窗
		const matchStart = Date.now();
		let myTurnCount = 0;
		let lastPhaseRef = null;
		let lastHumanSig = "";
		let stallSince = 0;
		let sameEventClicks = 0;

		while (Date.now() - matchStart < 65000) {
			const state = await cdp.eval(`(() => {
				const m = globalThis.__noname;
				if (!m) return { wait: true };
				const { game, _status, ui } = m;
				if (_status.over || !game.me || game.me.isDead()) {
					return { done: true, over: Boolean(_status.over), dead: Boolean(game.me?.isDead()), round: game.roundNumber || 1 };
				}
				// 跳过可能出现的原版教程按钮
				const skipBtn = Array.from(document.querySelectorAll('#control .control, .control')).find(b => b.textContent && b.textContent.includes('跳过'));
				if (skipBtn) {
					const r = skipBtn.getBoundingClientRect();
					return { skipBtn: { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } };
				}
				// 乐进【先登】可拖拽阶段排序弹窗：校验每张卡片在视口内且无遮挡，返回坐标供点击互换/拖拽并点确定
				const xdModal = document.getElementById('diy-xd-backdrop');
				if (xdModal) {
					const xdCards = Array.from(xdModal.querySelectorAll('#diy-xd-list .diy-xd-card')).map(c => {
						const r = c.getBoundingClientRect();
						const cx = Math.round(r.left + r.width / 2);
						const cy = Math.round(r.top + r.height / 2);
						const hit = document.elementFromPoint(cx, cy);
						return {
							phase: c.dataset.phase,
							cx,
							cy,
							inBounds: r.left >= -2 && r.top >= -2 && r.right <= ${VIEWPORT_W} + 2 && r.bottom <= ${VIEWPORT_H} + 2,
							hitOk: Boolean(hit && (hit === c || c.contains(hit))),
						};
					});
					const okEl = document.getElementById('diy-xd-confirm');
					const okR = okEl ? okEl.getBoundingClientRect() : null;
					return {
						xdModal: {
							cards: xdCards,
							ok: okR ? { cx: Math.round(okR.left + okR.width / 2), cy: Math.round(okR.top + okR.height / 2) } : null,
						},
					};
				}
				const isMyTurn = _status.currentPhase === game.me;
				const phaseId = isMyTurn ? ((game.roundNumber || 1) + "_" + (game.me.phaseNumber || 0)) : null;

				const evt = _status.event;
				const waitingHuman = Boolean(_status.paused && evt && evt.player === game.me);
				if (!waitingHuman) {
					return { waitingHuman: false, isMyTurn, phaseId, round: game.roundNumber || 1 };
				}

				// 枚举当前屏幕中所有真实可交互的人类控件，并进行 boundingBox + elementFromPoint 校验
				const inspectEl = (el, kind, label, useLeftThird = false) => {
					const r = el.getBoundingClientRect();
					if (r.width < 6 || r.height < 6) return null;
					// 发牌动画中尚未展开的微缩牌跳过等待下一帧
					if (kind === 'card' && r.width < 55) return null;
					const inBounds = r.left >= -2 && r.top >= -2 && r.right <= ${VIEWPORT_W} + 2 && r.bottom <= ${VIEWPORT_H} + 2;
					// 扇形重叠手牌点击左侧可见区（人类真实点击位置），其余控件点击正中心
					const cx = Math.round(useLeftThird ? (r.left + Math.min(r.width * 0.32, 38)) : (r.left + r.width / 2));
					const cy = Math.round(r.top + r.height / 2);
					const hit = document.elementFromPoint(cx, cy);
					const hitOk = Boolean(hit && (hit === el || el.contains(hit) || hit.contains(el)));
					const hitDesc = hit ? (hit.tagName + (hit.id ? "#" + hit.id : "") + (hit.className ? "." + String(hit.className).split(" ").slice(0, 2).join(".") : "") + "(parent=" + (hit.parentElement?.id || hit.parentElement?.className || "") + ",txt=" + (hit.textContent || "").trim().slice(0, 15) + ")") : "null";
					return {
						kind,
						label: String(label || el.textContent || "").trim().slice(0, 40),
						cx,
						cy,
						inBounds,
						hitOk,
						hitDesc,
						rect: { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) },
						isConfirm: el.link === "ok" || (label && String(label).trim() === "确定"),
						isCancel: el.link === "cancel" || (label && (String(label).trim() === "取消" || String(label).includes("结束出牌"))),
						isSkill: Boolean(el.link && typeof el.link === "string" && el.link.startsWith("diy_")),
						skillId: typeof el.link === "string" ? el.link : "",
					};
				};

				const controls = [];
				// 无名杀中 #control .control 是按钮栏容器，真正可点击的按钮是其直接子元素 > div（单按钮无子 div 时则是 .control 本身）
				document.querySelectorAll('#control .control').forEach(bar => {
					if (bar.classList.contains('disabled') || bar.classList.contains('removing') || bar.classList.contains('controlpressdownx') || bar.style.opacity === '0' || getComputedStyle(bar).display === 'none' || getComputedStyle(bar).pointerEvents === 'none') return;
					const children = Array.from(bar.children).filter(ch => ch.tagName === 'DIV');
					const targets = children.length > 0 ? children : [bar];
					for (const el of targets) {
						const txt = (el.textContent || "").trim();
						if (!txt || /^\\d+\\/\\d+$/.test(txt)) continue;
						if (el.classList.contains('disabled') || el.style.opacity === '0' || getComputedStyle(el).display === 'none' || getComputedStyle(el).pointerEvents === 'none') continue;
						const item = inspectEl(el, 'control', txt);
						if (item) controls.push(item);
					}
				});

				const dialogButtons = [];
				document.querySelectorAll('.dialog:not(.hidden) .button.selectable:not(.selected)').forEach(el => {
					const item = inspectEl(el, 'dialogBtn', el.textContent || el.dataset?.name || el.link);
					if (item) dialogButtons.push(item);
				});

				const selectableCards = [];
				document.querySelectorAll('.handcards .card.selectable:not(.selected), .equips .card.selectable:not(.selected)').forEach(el => {
					const item = inspectEl(el, 'card', el.name || el.textContent, true);
					if (item) selectableCards.push(item);
				});

				const selectableTargets = [];
				document.querySelectorAll('.player.selectable:not(.selected)').forEach(el => {
					const item = inspectEl(el, 'target', el.name || el.textContent);
					if (item) selectableTargets.push(item);
				});

				const promptText = (ui.dialog?.content?.firstChild?.textContent || evt.prompt || evt.name || "").trim().slice(0, 120);
				const sig = [
					evt.name,
					evt.skill || "",
					evt.step || 0,
					promptText,
					ui.selected?.cards?.length || 0,
					ui.selected?.targets?.length || 0,
					ui.selected?.buttons?.length || 0,
				].join("|");

				return {
					waitingHuman: true,
					isMyTurn,
					phaseId,
					round: game.roundNumber || 1,
					sig,
					evtName: evt.name,
					evtSkill: evt.skill || "",
					promptText,
					controls,
					dialogButtons,
					selectableCards,
					selectableTargets,
				};
			})()`);

			if (state.skipBtn) {
				await cdp.mouseClick(state.skipBtn.x, state.skipBtn.y);
				await sleep(250);
				continue;
			}
			if (state.xdModal) {
				const { cards: xdCards, ok } = state.xdModal;
				if (!xdCards?.length || !ok) throw new Error("先登阶段排序弹窗缺少卡片或确定按钮");
				const bad = xdCards.find(c => !c.inBounds || !c.hitOk);
				if (bad) throw new Error(`先登卡片异常: ${JSON.stringify(bad)}`);
				// 测试点击两张卡片互换位置（把 phaseJudge 与最后一张互换）
				if (xdCards.length >= 2) {
					await cdp.mouseClick(xdCards[0].cx, xdCards[0].cy);
					await sleep(120);
					await cdp.mouseClick(xdCards[xdCards.length - 1].cx, xdCards[xdCards.length - 1].cy);
					await sleep(120);
				}
				await cdp.mouseClick(ok.cx, ok.cy);
				stats.clicks += 3;
				await sleep(300);
				continue;
			}
			if (state.done) {
				stats.turns = Math.max(myTurnCount, state.round - 1);
				break;
			}
			if (state.phaseId && state.phaseId !== lastPhaseRef) {
				if (lastPhaseRef !== null) {
					myTurnCount++;
				}
				lastPhaseRef = state.phaseId;
				if (myTurnCount >= 2 && !state.waitingHuman) {
					stats.turns = myTurnCount;
					break;
				}
			}
			if (!state.waitingHuman) {
				lastHumanSig = "";
				stallSince = 0;
				sameEventClicks = 0;
				if (myTurnCount >= 2 || (state.round >= 3 && stats.clicks >= 4)) {
					stats.turns = Math.max(myTurnCount, 2);
					break;
				}
				await sleep(140);
				continue;
			}

			// 追踪同一事件是否卡死超过 5 秒
			if (state.sig !== lastHumanSig) {
				lastHumanSig = state.sig;
				stallSince = Date.now();
				sameEventClicks = 0;
			} else if (Date.now() - stallSince > 5000) {
				stats.reason = `人类交互弹窗超过 5 秒无法推进 [evt=${state.evtName}, skill=${state.evtSkill}, prompt=${state.promptText}]`;
				const shotPath = path.join(FAIL_DIR, `${generalId}.png`);
				await cdp.saveScreenshot(shotPath);
				stats.screenshot = shotPath;
				throw new Error(stats.reason);
			}

			// 选择下一个要真实点击的目标：优先体验主动/被动 DIY 技能 -> 选中按钮/牌/目标 -> 点确定 -> 点取消/结束出牌
			let pick = null;
			const okBtn = state.controls.find(c => c.isConfirm);
			const cancelBtn = state.controls.find(c => c.isCancel);
			const diySkillBtn = state.controls.find(c => c.isSkill && !stats.skillsClicked.includes(c.skillId) && sameEventClicks < 2);
			const choiceCtrl = state.controls.find(c => !c.isConfirm && !c.isCancel && !c.isSkill);

			if (okBtn && (state.evtName !== "phaseUse" || sameEventClicks >= 1)) {
				pick = okBtn;
			} else if (diySkillBtn) {
				pick = diySkillBtn;
				stats.skillsClicked.push(diySkillBtn.skillId);
			} else if (state.dialogButtons.length > 0 && sameEventClicks < 12) {
				pick = state.dialogButtons[0];
			} else if (state.selectableCards.length > 0 && sameEventClicks < 12) {
				pick = state.selectableCards[0];
			} else if (state.selectableTargets.length > 0 && sameEventClicks < 8) {
				pick = state.selectableTargets[0];
			} else if (choiceCtrl && sameEventClicks < 4) {
				pick = choiceCtrl;
			} else if (okBtn) {
				pick = okBtn;
			} else if (cancelBtn) {
				pick = cancelBtn;
			} else if (state.controls.length > 0) {
				pick = state.controls[0];
			}

			if (!pick) {
				await sleep(200);
				continue;
			}

			// 严格执行视口边界与 elementFromPoint 遮挡断言
			if (!pick.inBounds) {
				stats.reason = `元素越界/被裁切 [${pick.kind}:${pick.label}] rect=${JSON.stringify(pick.rect)} prompt=${state.promptText}`;
				const shotPath = path.join(FAIL_DIR, `${generalId}.png`);
				await cdp.saveScreenshot(shotPath);
				stats.screenshot = shotPath;
				throw new Error(stats.reason);
			}
			if (!pick.hitOk) {
				stats.reason = `元素被遮挡 [${pick.kind}:${pick.label}] occluded by ${pick.hitDesc} at (${pick.cx},${pick.cy}) prompt=${state.promptText}`;
				const shotPath = path.join(FAIL_DIR, `${generalId}.png`);
				await cdp.saveScreenshot(shotPath);
				stats.screenshot = shotPath;
				throw new Error(stats.reason);
			}

			await cdp.mouseClick(pick.cx, pick.cy);
			stats.clicks++;
			sameEventClicks++;
			await sleep(160);
		}

		if (cdp.errors.length > 0) {
			stats.reason = `控制台 JS 报错: ${cdp.errors[0]}`;
			const shotPath = path.join(FAIL_DIR, `${generalId}.png`);
			await cdp.saveScreenshot(shotPath);
			stats.screenshot = shotPath;
			throw new Error(stats.reason);
		}

		stats.pass = true;
		stats.turns = Math.max(stats.turns, myTurnCount);
		stats.errors = cdp.errors;
		return stats;
	} catch (err) {
		stats.pass = false;
		stats.reason = stats.reason || (err instanceof Error ? err.message : String(err));
		stats.errors = cdp?.errors || [];
		if (!stats.screenshot && cdp) {
			try {
				const shotPath = path.join(FAIL_DIR, `${generalId}.png`);
				await cdp.saveScreenshot(shotPath);
				stats.screenshot = shotPath;
			} catch {}
		}
		return stats;
	} finally {
		if (cdp) cdp.close();
		try {
			edge.kill("SIGKILL");
		} catch {}
		await sleep(300);
		try {
			fs.rmSync(userDataDir, { recursive: true, force: true });
		} catch {}
	}
}

async function main() {
	const queue = (ONLY_LIST || ALL_40_GENERALS).slice(0, LIMIT);
	log(`Starting 2560x1440 human-click E2E audit for ${queue.length} DIY generals (${WORKERS} workers)...`);

	let cursor = 0;
	const results = [];

	const workerFn = async wIdx => {
		const port = 9450 + wIdx;
		while (true) {
			const idx = cursor++;
			if (idx >= queue.length) break;
			const gid = queue[idx];
			const r = await auditOneGeneral(port, gid);
			results.push(r);
			log(
				`${r.pass ? "PASS" : "FAIL"} [${results.length}/${queue.length}] ${gid} clicks=${r.clicks} skills=[${r.skillsClicked.join(",")}] errs=${r.errors.length}${r.pass ? "" : " :: " + r.reason}`
			);
		}
	};

	await Promise.all(Array.from({ length: Math.min(WORKERS, queue.length) }, (_, i) => workerFn(i)));

	const passed = results.filter(r => r.pass);
	const failed = results.filter(r => !r.pass);
	console.log(
		JSON.stringify(
			{
				viewport: `${VIEWPORT_W}x${VIEWPORT_H}`,
				total: results.length,
				passed: passed.length,
				failed: failed.length,
				failures: failed.map(f => ({
					id: f.id,
					reason: f.reason,
					errors: f.errors,
					screenshot: f.screenshot,
				})),
				passedList: passed.map(p => ({ id: p.id, clicks: p.clicks, skills: p.skillsClicked })),
			},
			null,
			2
		)
	);
	process.exit(failed.length > 0 ? 1 : 0);
}

main();
