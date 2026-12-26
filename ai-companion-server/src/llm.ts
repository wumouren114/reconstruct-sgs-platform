import type { ServerConfig } from "./config.ts";
import type { DecideRequest, DecideResponse, ReflectRequest } from "./types.ts";

function extractJsonObject(raw: string): Record<string, any> | null {
	const trimmed = raw.trim();
	try {
		return JSON.parse(trimmed);
	} catch {
		const start = trimmed.indexOf("{");
		const end = trimmed.lastIndexOf("}");
		if (start >= 0 && end > start) {
			try {
				return JSON.parse(trimmed.slice(start, end + 1));
			} catch {
				return null;
			}
		}
		return null;
	}
}

async function callChatCompletion(
	config: ServerConfig,
	model: string,
	systemPrompt: string,
	userPrompt: string,
	timeoutMs: number
): Promise<string | null> {
	if (!config.apiKey) {
		return null;
	}
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const reqBody: Record<string, any> = {
			model,
			temperature: 0.4,
			response_format: { type: "json_object" },
			messages: [
				{ role: "system", content: systemPrompt },
				{ role: "user", content: userPrompt },
			],
		};
		if (config.reasoningEffort && config.reasoningEffort !== "none") {
			reqBody.reasoning_effort = config.reasoningEffort;
		}
		const res = await fetch(`${config.baseUrl}/chat/completions`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${config.apiKey}`,
			},
			body: JSON.stringify(reqBody),
			signal: controller.signal,
		});
		if (!res.ok) {
			return null;
		}
		const data = (await res.json()) as any;
		return data?.choices?.[0]?.message?.content ?? null;
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}

function buildHeuristicBubble(req: DecideRequest, chosenLabel: string): string {
	const name = req.self.general_name;
	if (chosenLabel.includes("结束")) {
		return "且蓄锐以待，下回合再决雌雄。";
	}
	const templates = [
		`看我${name}这一手：${chosenLabel}！`,
		`局势已明，正合此计！`,
		`哼，莫要小觑此招！`,
		`此消彼长，胜算在我！`,
	];
	return templates[(req.round + req.self.seat + req.legal_actions.length) % templates.length];
}

export async function decideAction(
	config: ServerConfig,
	req: DecideRequest,
	memories: Record<string, string[]>
): Promise<DecideResponse> {
	const t0 = Date.now();
	const validIds = new Set(req.legal_actions.map(a => a.action_id));
	const bestHeuristic = [...req.legal_actions].sort((a, b) => (b.heuristic_score ?? 0) - (a.heuristic_score ?? 0))[0] ?? req.legal_actions[0];

	const systemPrompt = [
		"你是三国杀（无名杀 DIY 武将）高阶陪玩 AI，精通身份局站边、过牌节奏、距离与集火。",
		"严格遵守以下规则：",
		"1. 你只能从 `legal_actions` 中选择一个已存在的 `action_id`，严禁编造动作。",
		"2. 只能依据公开信息与自身手牌决策，绝不臆测他人暗手牌。",
		"3. 必须仅输出合法 JSON：{\"action_id\": number, \"reason\": string, \"bubble_text\": string}。",
		"4. `bubble_text` 是一句 8~20 字的中文对局台词或风趣吐槽，贴合当前武将人设与局势。",
	].join("\n");

	const userPrompt = JSON.stringify({
		state: req,
		evolved_memories: memories,
	});

	const raw = await callChatCompletion(config, config.model, systemPrompt, userPrompt, config.timeoutMs);
	if (raw) {
		const parsed = extractJsonObject(raw);
		if (parsed && typeof parsed.action_id === "number" && validIds.has(parsed.action_id)) {
			return {
				action_id: parsed.action_id,
				reason: String(parsed.reason || "LLM 策略选择"),
				bubble_text: String(parsed.bubble_text || "").slice(0, 40),
				source: "llm",
				latency_ms: Date.now() - t0,
			};
		}
	}

	return {
		action_id: bestHeuristic?.action_id ?? 0,
		reason: "启发式兜底决策（未配置 API Key 或 LLM 超时）",
		bubble_text: buildHeuristicBubble(req, bestHeuristic?.label ?? "出牌"),
		source: "heuristic",
		latency_ms: Date.now() - t0,
	};
}

export async function reflectMatch(
	config: ServerConfig,
	req: ReflectRequest,
	existingMemories: Record<string, string[]>
): Promise<Record<string, string[]>> {
	const diyGenerals = req.generals.filter(g => g.general_id.startsWith("diy_"));
	const targetGenerals = diyGenerals.length > 0 ? diyGenerals : req.generals;

	const systemPrompt = [
		"你是三国杀 DIY 武将战后复盘教练。",
		"请根据本局战报，为每个参战武将提炼 2~3 条高密度、可复用的实战策略经验（每条不超过 45 字）。",
		"必须仅输出严格 JSON：{\"insights\": {\"<general_id>\": [\"经验1\", \"经验2\"]}}。",
		"经验要具体到技能联动、留牌倾向、克制关系或疑似卡手点，避免空话。",
	].join("\n");

	const userPrompt = JSON.stringify({
		rounds: req.rounds,
		winner_side: req.winner_side,
		generals: targetGenerals,
		key_events: req.key_events.slice(-20),
		diy_skills_context: req.diy_skills_context ?? {},
		existing_memories: existingMemories,
	});

	const raw = await callChatCompletion(config, config.reflectModel, systemPrompt, userPrompt, Math.max(config.timeoutMs * 3, 8000));
	if (raw) {
		const parsed = extractJsonObject(raw);
		if (parsed && parsed.insights && typeof parsed.insights === "object") {
			return parsed.insights as Record<string, string[]>;
		}
	}

	// 无 API Key 或超时时的规则化战后复盘提炼兜底
	const fallback: Record<string, string[]> = {};
	for (const g of targetGenerals) {
		const totalSkills = Object.values(g.skill_triggers || {}).reduce((a, b) => a + b, 0);
		const tips: string[] = [];
		if (g.won) {
			tips.push(`本局存活 ${g.survived_rounds} 轮并获胜（造成 ${g.damage_dealt} 伤、过牌 ${g.cards_drawn}），保持当前核心技能节奏。`);
		} else if (g.survived_rounds <= 2) {
			tips.push(`前期仅存活 ${g.survived_rounds} 轮即阵亡，前期应适当留防御牌避免过早卖血或拉满嘲讽。`);
		} else {
			tips.push(`本局造成 ${g.damage_dealt} 伤、触发技能 ${totalSkills} 次但未胜，中后期需加强集火收割与队友联动。`);
		}
		if (totalSkills === 0) {
			tips.push(`本局核心技能触发 0 次，需检查发动条件门槛或优先调整起手留牌以激活技能。`);
		}
		fallback[g.general_id] = tips;
	}
	return fallback;
}
