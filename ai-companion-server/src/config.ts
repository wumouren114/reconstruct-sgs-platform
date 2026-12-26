import fs from "node:fs";
import path from "node:path";

export interface ServerConfig {
	port: number;
	baseUrl: string;
	apiKey: string;
	model: string;
	reflectModel: string;
	reasoningEffort: string;
	timeoutMs: number;
	maxMemoryItems: number;
	memoryDir: string;
}

function loadDotEnv(envPath: string): Record<string, string> {
	const result: Record<string, string> = {};
	if (!fs.existsSync(envPath)) {
		return result;
	}
	const raw = fs.readFileSync(envPath, "utf8");
	for (const line of raw.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#")) {
			continue;
		}
		const eq = trimmed.indexOf("=");
		if (eq <= 0) {
			continue;
		}
		const key = trimmed.slice(0, eq).trim();
		let val = trimmed.slice(eq + 1).trim();
		if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
			val = val.slice(1, -1);
		}
		result[key] = val;
	}
	return result;
}

export function loadConfig(): ServerConfig {
	const rootDir = path.resolve(import.meta.dirname, "..");
	const envFile = loadDotEnv(path.join(rootDir, ".env"));
	const getEnv = (k: string, fallback: string): string => process.env[k] ?? envFile[k] ?? fallback;

	const model = getEnv("LLM_MODEL", "qwen2.5:7b");
	return {
		port: Number(getEnv("PORT", "8787")) || 8787,
		baseUrl: getEnv("OPENAI_BASE_URL", "http://127.0.0.1:11434/v1").replace(/\/+$/, ""),
		apiKey: getEnv("OPENAI_API_KEY", ""),
		model,
		reflectModel: getEnv("REFLECT_MODEL", "") || model,
		reasoningEffort: getEnv("LLM_REASONING_EFFORT", "low"),
		timeoutMs: Number(getEnv("LLM_TIMEOUT_MS", "2500")) || 2500,
		maxMemoryItems: Number(getEnv("MAX_MEMORY_ITEMS", "15")) || 15,
		memoryDir: path.join(rootDir, "memory", "generals"),
	};
}
