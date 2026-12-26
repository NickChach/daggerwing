type Ownership = { state: "assigned" | "unassigned" | "ambiguous" | "collision"; candidates: string[] };
export type Classification = {
	state: "assigned" | "absent" | "missing" | "ambiguous" | "undetermined";
	candidates: string[];
};
export type FileRecord = {
	file: string;
	sourceId?: string;
	scope: "governed" | "outside-root" | "excluded" | "not-included";
	ownership: Ownership | null;
	classifications: Record<string, Classification>;
	declarations: string[];
};
export function agreement(binding: Ownership | Classification, ids: string[]): boolean | undefined {
	if (binding.state === "absent") return false;
	if (!binding.candidates.length) return undefined;
	const answers = new Set(binding.candidates.map((c) => ids.includes(c)));
	return answers.size === 1 ? answers.has(true) : undefined;
}
