import http from "node:http";
import { loadConfig } from "./config.ts";
import { decideAction, reflectMatch } from "./llm.ts";
import { loadMemoriesForGenerals, mergeGeneralMemory, readGeneralMemory } from "./memory.ts";
import type { DecideRequest, ReflectRequest } from "./types.ts";

const config = loadConfig();
let decideCalls = 0;
let reflectCalls = 0;
const recentBubbles: string[] = [];

function sendJson(res: http.ServerResponse, status: number, payload: unknown) {
	res.writeHead(status, {
		"Content-Type": "application/json; charset=utf-8",
		"Access-Control-Allow-Origin": "*",
		"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
		"Access-Control-Allow-Headers": "Content-Type, Authorization",
	});
	res.end(JSON.stringify(payload));
}

async function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
	const chunks: Buffer[] = [];
	for await (const chunk of req) {
		chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
	}
	const raw = Buffer.concat(chunks).toString("utf8");
	return JSON.parse(raw) as T;
}

const server = http.createServer(async (req, res) => {
	const url = new URL(req.url || "/", `http://127.0.0.1:${config.port}`);

	if (req.method === "OPTIONS") {
		res.writeHead(204, {
			"Access-Control-Allow-Origin": "*",
			"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
			"Access-Control-Allow-Headers": "Content-Type, Authorization",
		});
		res.end();
		return;
	}

	try {
		if (req.method === "GET" && url.pathname === "/health") {
			sendJson(res, 200, {
				ok: true,
				model: config.model,
				reasoning_effort: config.reasoningEffort,
				llm_configured: Boolean(config.apiKey),
				decide_calls: decideCalls,
				reflect_calls: reflectCalls,
				recent_bubbles: recentBubbles.slice(-10),
				memory_dir: config.memoryDir,
			});
			return;
		}

		if (req.method === "GET" && url.pathname.startsWith("/memory/")) {
			const generalId = decodeURIComponent(url.pathname.slice("/memory/".length));
			const items = await readGeneralMemory(config.memoryDir, generalId);
			sendJson(res, 200, { general_id: generalId, count: items.length, items });
			return;
		}

		if (req.method === "POST" && url.pathname === "/decide") {
			const body = await readJsonBody<DecideRequest>(req);
			if (!body || !Array.isArray(body.legal_actions) || body.legal_actions.length === 0) {
				sendJson(res, 400, { error: "Missing legal_actions" });
				return;
			}
			const ids = [body.self?.general_id, ...(body.players || []).map(p => p.general_id)].filter(Boolean);
			const memories = await loadMemoriesForGenerals(config.memoryDir, ids);
			const decision = await decideAction(config, body, memories);
			decideCalls++;
			if (decision.bubble_text) {
				recentBubbles.push(`[${body.self?.general_name}] ${decision.bubble_text}`);
				if (recentBubbles.length > 30) {
					recentBubbles.shift();
				}
			}
			sendJson(res, 200, decision);
			return;
		}

		if (req.method === "POST" && url.pathname === "/reflect") {
			const body = await readJsonBody<ReflectRequest>(req);
			if (!body || !Array.isArray(body.generals)) {
				sendJson(res, 400, { error: "Missing generals summary" });
				return;
			}
			const ids = body.generals.map(g => g.general_id);
			const existing = await loadMemoriesForGenerals(config.memoryDir, ids);
			const newInsights = await reflectMatch(config, body, existing);
			const updated: string[] = [];
			for (const g of body.generals) {
				const tips = newInsights[g.general_id];
				if (Array.isArray(tips) && tips.length > 0) {
					await mergeGeneralMemory(config.memoryDir, g.general_id, g.general_name, tips, config.maxMemoryItems);
					updated.push(g.general_id);
				}
			}
			reflectCalls++;
			sendJson(res, 200, {
				ok: true,
				updated_generals: updated,
				insights: newInsights,
			});
			return;
		}

		sendJson(res, 404, { error: "Not Found" });
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		sendJson(res, 500, { error: message });
	}
});

server.listen(config.port, "127.0.0.1", () => {
	console.log(`[ai-companion-server] listening on http://127.0.0.1:${config.port} (llm=${config.apiKey ? config.model : "heuristic-fallback"})`);
});
