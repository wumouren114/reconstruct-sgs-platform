export interface LegalAction {
	action_id: number;
	type: "use_card" | "use_skill" | "end_phase";
	label: string;
	card_name?: string;
	skill_id?: string;
	target_seat?: number;
	target_name?: string;
	heuristic_score?: number;
}

export interface SelfState {
	seat: number;
	general_id: string;
	general_name: string;
	identity: string;
	hp: number;
	max_hp: number;
	hand_cards: Array<{ name: string; suit: string; number: number; tags?: string[] }>;
	equips: string[];
	judges: string[];
	marks: Record<string, string | number>;
}

export interface PublicPlayerState {
	seat: number;
	general_id: string;
	general_name: string;
	distance: number;
	hp: number;
	max_hp: number;
	hand_count: number;
	equips: string[];
	judges: string[];
	identity_hint: string;
	alive: boolean;
	out?: boolean;
}

export interface DecideRequest {
	round: number;
	phase_owner_seat: number;
	self: SelfState;
	players: PublicPlayerState[];
	diy_skills_context: Record<string, { name: string; desc: string }>;
	recent_logs: string[];
	legal_actions: LegalAction[];
}

export interface DecideResponse {
	action_id: number;
	reason: string;
	bubble_text: string;
	source: "llm" | "heuristic";
	latency_ms: number;
}

export interface MatchGeneralSummary {
	general_id: string;
	general_name: string;
	identity: string;
	won: boolean;
	survived_rounds: number;
	damage_dealt: number;
	cards_drawn: number;
	skill_triggers: Record<string, number>;
}

export interface ReflectRequest {
	match_id?: string;
	rounds: number;
	winner_side: string;
	generals: MatchGeneralSummary[];
	key_events: string[];
	diy_skills_context?: Record<string, { name: string; desc: string }>;
}

export interface ReflectResponse {
	ok: boolean;
	updated_generals: string[];
	insights: Record<string, string[]>;
}
