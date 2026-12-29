/**
 * 全 51 将 translate 完整性 & 脏文案检查脚本
 * 用法：node scripts/audit-translates.mjs
 */
import fs from "node:fs";
import path from "node:path";

const PACKS_DIR = path.resolve("noname/packages/extension/reconstruct_sgs/src/packs");
const INDEX_FILE = path.resolve("noname/packages/extension/reconstruct_sgs/src/index.ts");

const files = fs.readdirSync(PACKS_DIR).filter(f => f.endsWith(".ts"));
const indexTxt = fs.readFileSync(INDEX_FILE, "utf8");

const allTranslates = new Map();
for (const m of indexTxt.matchAll(/\b([a-z0-9_]+)\s*:\s*["'`]([^"'`]+)["'`]\s*,/g)) {
	if (m[1].startsWith("diy_") || m[1].startsWith("_diy_")) {
		allTranslates.set(m[1], m[2]);
	}
}

const requiredKeys = new Set();
const dirtyInfos = [];
const pinyinResidues = [];

for (const f of files) {
	const txt = fs.readFileSync(path.join(PACKS_DIR, f), "utf8");
	const tIdx = txt.lastIndexOf("\ttranslate: {");
	const transPart = tIdx >= 0 ? txt.slice(tIdx) : "";
	const codePart = tIdx >= 0 ? txt.slice(0, tIdx) : txt;

	for (const m of transPart.matchAll(/\b(_?diy_[a-z0-9_]+)\s*:\s*["'`]([\s\S]*?)["'`]\s*,/g)) {
		const key = m[1];
		const val = m[2];
		allTranslates.set(key, val);
		if (key.endsWith("_info")) {
			if (/V2|原版|已移除|削弱|加强|回调|实测|注：|（兼容|老杀|一将成名|标神/.test(val)) {
				dirtyInfos.push({ file: f, key, val });
			}
		} else {
			if (/[a-zA-Z_]{4,}/.test(val)) {
				pinyinResidues.push({ file: f, key, val });
			}
		}
	}

	// 顶层 character / card / skill 键
	for (const m of codePart.matchAll(/^\t\t(_?diy_[a-z0-9_]+)\s*:\s*\{/gm)) {
		const k = m[1];
		if (!k.startsWith("_")) {
			requiredKeys.add(k);
		}
	}
	// gaintag 标记
	for (const m of codePart.matchAll(
		/gaintag\.(?:add|push)\(["'](_?diy_[a-z0-9_]+)["']\)|addGaintag\([^,]+,\s*["'](_?diy_[a-z0-9_]+)["']\)|gaintag:\s*\[\s*["'](_?diy_[a-z0-9_]+)["']/g
	)) {
		const k = m[1] || m[2] || m[3];
		if (k) requiredKeys.add(k);
	}
	// derivation 衍生技
	for (const m of codePart.matchAll(/derivation:\s*\[([^\]]+)\]/g)) {
		for (const dm of m[1].matchAll(/["'](diy_[a-z0-9_]+)["']/g)) {
			requiredKeys.add(dm[1]);
		}
	}
}

const missing = [...requiredKeys].filter(k => !allTranslates.has(k)).sort();

console.log(
	JSON.stringify(
		{
			totalCheckedKeys: requiredKeys.size,
			totalTranslates: allTranslates.size,
			missingCount: missing.length,
			missing,
			pinyinResidueCount: pinyinResidues.length,
			pinyinResidues,
			dirtyInfoCount: dirtyInfos.length,
			dirtyInfos,
		},
		null,
		2
	)
);
