/**
 * 四大模块实机 DOM 自动化验收脚本（1920x1080 ?diy_ui=1）
 * 验证：
 *  1. 武将图鉴：衍生技/「连」机制面板、双原画「切换原画 (1/2)」与高清大图鉴赏弹窗
 *  2. 局内手牌：12 张与 20 张手牌自动折叠、左侧牌名完整露出、绝不与右下角武将牌重叠、点击弹出
 *  3. 神张角独立【閃電】（♠9，fullimage=true）不可弃置且详情文案完整
 *  4. 0 JS 运行时报错
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const TARGET_URL = "http://127.0.0.1:8081/?diy_ui=1";
const PORT = 9455;
const sleep = ms => new Promise(r => setTimeout(r, ms));

class CDPClient {
	constructor(wsUrl) {
		this.ws = new WebSocket(wsUrl);
		this.nextId = 1;
		this.pending = new Map();
		this.errors = [];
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
	throw new Error("CDP timeout");
}

async function waitForNoname(cdp) {
	const start = Date.now();
	while (Date.now() - start < 35000) {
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
				return Boolean(m?.lib?.character && Object.keys(m.lib.character).length > 10 && m?.game && m?.ui);
			})()`);
			if (ok) return;
		} catch {}
		await sleep(400);
	}
	throw new Error("Noname boot timeout");
}

async function main() {
	const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-ui-milestone-"));
	const edge = spawn(
		EDGE_PATH,
		[
			`--remote-debugging-port=${PORT}`,
			`--user-data-dir=${profileDir}`,
			"--headless=new",
			"--disable-gpu",
			"--no-first-run",
			"--no-default-browser-check",
			"--autoplay-policy=no-user-gesture-required",
			"--mute-audio",
			"--window-size=1920,1080",
			TARGET_URL,
		],
		{ stdio: "ignore" }
	);
	let cdp;
	try {
		const wsUrl = await waitForCDP(PORT);
		cdp = new CDPClient(wsUrl);
		await cdp.connect();
		await waitForNoname(cdp);

		// 启用 reconstruct_sgs 扩展并刷新进入定制宣纸大厅
		await cdp.eval(`(async () => {
			await game.promises.saveConfig("extensions", ["reconstruct_sgs"]);
			await game.promises.saveConfig("extension_reconstruct_sgs_enable", true);
			await game.promises.saveConfig("new_tutorial", true);
		})()`);
		await cdp.send("Page.reload", { ignoreCache: true });
		await sleep(2200);
		await waitForNoname(cdp);

		// 1. 验证图鉴：打开武将图鉴 -> 检查李儒「连」机制、神许攸双原画切换与大图鉴赏、神张角閃電说明
		const codexReport = await cdp.eval(`(async () => {
			const sleep = ms => new Promise(r => setTimeout(r, ms));
			const codexBtn = Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes("武将图鉴"));
			if (!codexBtn) return { ok: false, reason: "no codex button" };
			codexBtn.click();
			await sleep(400);

			const openByName = async name => {
				const card = Array.from(document.querySelectorAll(".diy-codex-card")).find(el => el.textContent?.includes(name));
				if (!card) return null;
				card.click();
				await sleep(250);
				return document.getElementById("diy-general-detail-modal");
			};

			// 李儒
			const liruModal = await openByName("李儒");
			const liruHasLinkedPanel = Boolean(liruModal?.textContent?.includes("「连」牌联动"));
			liruModal?.querySelector(".diy-modal-close")?.click();
			await sleep(150);

			// 神许攸（双原画 + 大图鉴赏）
			const xyModal = await openByName("神许攸");
			const switchBtn = xyModal?.querySelector("#diy-skin-switch-btn");
			const imgEl = xyModal?.querySelector("#diy-detail-portrait-img");
			const srcBefore = imgEl?.getAttribute("src") || "";
			const btnTextBefore = switchBtn?.textContent || "";
			switchBtn?.click();
			await sleep(150);
			const srcAfter = imgEl?.getAttribute("src") || "";
			const btnTextAfter = switchBtn?.textContent || "";
			xyModal?.querySelector("#diy-detail-portrait-box")?.click();
			await sleep(150);
			const lightboxOpened = Boolean(document.getElementById("diy-portrait-lightbox"));
			document.querySelector("#diy-lb-close")?.click();
			await sleep(100);
			xyModal?.querySelector(".diy-modal-close")?.click();
			await sleep(150);

			// 神张角
			const zjModal = await openByName("神张角");
			const zjHasShandianPanel = Boolean(zjModal?.textContent?.includes("閃電") && zjModal?.textContent?.includes("♠9"));
			zjModal?.querySelector(".diy-modal-close")?.click();
			await sleep(150);

			return {
				ok: true,
				totalCardsInCodex: document.querySelectorAll(".diy-codex-card").length,
				liruHasLinkedPanel,
				xySwitchWorked: Boolean(switchBtn && srcBefore !== srcAfter && btnTextBefore.includes("1/2") && btnTextAfter.includes("2/2")),
				lightboxOpened,
				zjHasShandianPanel,
			};
		})()`);

		// 2. 进入 2v2 实机牌桌：验证 12 张 / 20 张手牌折叠防遮挡 + 点击弹出 + 神张角独立【閃電】♠9 不可弃置
		const inGameReport = await cdp.eval(`(async () => {
			const sleep = ms => new Promise(r => setTimeout(r, ms));
			const backBtn = Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes("返回大厅"));
			backBtn?.click();
			await sleep(300);
			const card2v2 = document.querySelector('.diy-scroll-card[data-mode="two"]');
			card2v2?.click();
			await sleep(300);
			const startBtn = Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes("开始游戏"));
			startBtn?.click();
			await sleep(1800);
			return { triggeredReload: true };
		})()`);

		await sleep(2500);
		await waitForNoname(cdp);

		// 完成选将进入牌桌
		await cdp.eval(`(async () => {
			const sleep = ms => new Promise(r => setTimeout(r, ms));
			for (let i = 0; i < 20; i++) {
				const confirmBtn = document.getElementById("diy-confirm-pick-btn");
				if (confirmBtn) {
					confirmBtn.click();
					await sleep(500);
				}
				const cancelMulligan = document.getElementById("diy-mulligan-cancel");
				if (cancelMulligan) {
					cancelMulligan.click();
				}
				if (_status.gameStarted && game.me && game.me.name) break;
				await sleep(400);
			}
		})()`);
		await sleep(1200);

		const handAndShandianReport = await cdp.eval(`(async () => {
			const sleep = ms => new Promise(r => setTimeout(r, ms));
			const cancelMulligan = document.getElementById("diy-mulligan-cancel");
			if (cancelMulligan) cancelMulligan.click();
			await sleep(300);

			const measureHand = async targetCount => {
				const cur = game.me.countCards("h");
				if (cur < targetCount) {
					const extra = get.cards(targetCount - cur);
					game.me.directgain(extra);
				}
				ui.updatehl?.();
				await sleep(450);
				const meWrap = document.getElementById("me");
				const heroEl = document.querySelector('#arena > .player[data-position="0"]');
				const hc = document.querySelector("#me #handcards1 > div") || document.querySelector("#me .handcards");
				const cards = Array.from(hc?.children || []).filter(el => el.classList.contains("card") && !el.classList.contains("removing"));
				const heroRect = heroEl.getBoundingClientRect();
				const meRect = meWrap.getBoundingClientRect();
				const firstRect = cards[0]?.getBoundingClientRect();
				const secondRect = cards[1]?.getBoundingClientRect();
				const step = firstRect && secondRect ? Math.round(secondRect.left - firstRect.left) : 0;
				const gapToHero = Math.round(heroRect.left - meRect.right);

				// 点击第 3 张牌测试弹出
				if (cards[2]) {
					cards[2].classList.add("selected");
					ui.updatehl?.();
					await sleep(250);
				}
				const poppedTransform = cards[2]?.style.transform || "";
				const poppedZ = cards[2]?.style.zIndex || "";
				cards[2]?.classList.remove("selected");
				ui.updatehl?.();

				return {
					count: cards.length,
					collapsed: Boolean(hc?.classList.contains("diy-hand-collapsed")),
					stepPx: step,
					gapToHeroPx: gapToHero,
					noOverlapHero: gapToHero >= 20,
					poppedUp: poppedTransform.includes("-22px") && poppedZ === "60",
				};
			};

			const hand12 = await measureHand(12);
			const hand20 = await measureHand(20);

			// 验证神张角独立【閃電】♠9 实体牌与不可弃置保护
			const shandianInfo = lib.card.diy_shenzhangjiao_shandian;
			const shandianCard = game.createCard2("diy_shenzhangjiao_shandian", "spade", 9);
			game.me.addSkill("diy_swyl_wangyu_lock");
			const discardable = lib.filter.cardDiscardable(shandianCard, game.me);
			game.me.removeSkill("diy_swyl_wangyu_lock");

			return {
				hand12,
				hand20,
				shandian: {
					exists: Boolean(shandianInfo),
					fullimage: Boolean(shandianInfo?.fullimage),
					suit: shandianCard.suit,
					number: shandianCard.number,
					translateName: lib.translate.diy_shenzhangjiao_shandian,
					hasInfo: Boolean(lib.translate.diy_shenzhangjiao_shandian_info?.includes("♠9")),
					cannotBeDiscarded: discardable === false,
				},
			};
		})()`);

		console.log(
			JSON.stringify(
				{
					codexReport,
					handAndShandianReport,
					jsErrors: cdp.errors,
				},
				null,
				2
			)
		);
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

main();
