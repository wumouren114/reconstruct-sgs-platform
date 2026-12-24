import fs from "node:fs/promises";
import path from "node:path";

function sanitizeId(generalId: string): string {
	return generalId.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function normalizeLine(text: string): string {
	return text
		.replace(/^[-*•\d.\s]+/, "")
		.replace(/\s+/g, " ")
		.trim();
}

export async function readGeneralMemory(memoryDir: string, generalId: string): Promise<string[]> {
	const filePath = path.join(memoryDir, `${sanitizeId(generalId)}.md`);
	try {
		const raw = await fs.readFile(filePath, "utf8");
		const bullets: string[] = [];
		for (const line of raw.split(/\r?\n/)) {
			if (line.trim().startsWith("- ")) {
				const clean = normalizeLine(line);
				if (clean) {
					bullets.push(clean);
				}
			}
		}
		return bullets;
	} catch {
		return [];
	}
}

export async function loadMemoriesForGenerals(memoryDir: string, generalIds: string[]): Promise<Record<string, string[]>> {
	const out: Record<string, string[]> = {};
	const unique = Array.from(new Set(generalIds.filter(Boolean)));
	await Promise.all(
		unique.map(async id => {
			const items = await readGeneralMemory(memoryDir, id);
			if (items.length > 0) {
				out[id] = items;
			}
		})
	);
	return out;
}

export async function mergeGeneralMemory(
	memoryDir: string,
	generalId: string,
	generalName: string,
	newInsights: string[],
	maxItems: number
): Promise<string[]> {
	await fs.mkdir(memoryDir, { recursive: true });
	const existing = await readGeneralMemory(memoryDir, generalId);
	const merged: string[] = [...existing];
	for (const rawItem of newInsights) {
		const clean = normalizeLine(rawItem);
		if (!clean || clean.length < 4) {
			continue;
		}
		const isDup = merged.some(old => {
			if (old === clean) {
				return true;
			}
			// 简单高重合度去重：前 14 字完全一致视为重复经验
			const prefixA = old.slice(0, 14);
			const prefixB = clean.slice(0, 14);
			return prefixA.length >= 10 && prefixA === prefixB;
		});
		if (!isDup) {
			merged.push(clean);
		}
	}
	// 优胜劣汰：保留最新且高密度的 maxItems 条
	const trimmed = merged.length > maxItems ? merged.slice(merged.length - maxItems) : merged;
	const now = new Date().toISOString().slice(0, 19).replace("T", " ");
	const content = [
		`# ${generalName}（\`${generalId}\`）实战策略记忆`,
		"",
		`> 最近复盘更新：${now} | 当前条目：${trimmed.length}/${maxItems}`,
		"",
		...trimmed.map(item => `- ${item}`),
		"",
	].join("\n");
	const filePath = path.join(memoryDir, `${sanitizeId(generalId)}.md`);
	await fs.writeFile(filePath, content, "utf8");
	return trimmed;
}
