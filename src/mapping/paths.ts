import { dirname, relative, resolve } from "node:path";
export function normal(path: string) {
	return path.replace(/^\.\//, "");
}
export function rebase(root: string, config: string, source: string) {
	return relative(root, resolve(root, dirname(config), source.replaceAll("\\", "/")));
}
// Match a sequence of tokens. A star consumes zero or more items at its own
// level: code points for * and whole path segments for **.
function sequence(pattern: string[], items: string[], star: string, match: (token: string, item: string) => boolean) {
	let reachable = new Set([0]);
	for (const token of pattern) {
		const next = new Set<number>();
		if (token === star) {
			// Positions are added in ascending order. The earliest match
			// subsumes every later one when the wildcard can consume the rest.
			const start = reachable.values().next().value!;
			for (let j = start; j <= items.length; j++) next.add(j);
		} else {
			for (const i of reachable) if (i < items.length && match(token, items[i])) next.add(i + 1);
		}
		if (!next.size) return false;
		reachable = next;
	}
	return reachable.has(items.length);
}
export function matches(path: string, patterns: string[] | undefined) {
	const parts = path.split("/");
	return (
		patterns?.some((p) =>
			sequence(normal(p).split("/"), parts, "**", (a, b) =>
				a.includes("*") || a.includes("?")
					? sequence([...a], [...b], "*", (token, item) => token === "?" || token === item)
					: a === b,
			),
		) ?? false
	);
}
export function included(path: string, rule: { include: string[]; exclude?: string[] }) {
	return matches(path, rule.include) && !matches(path, rule.exclude);
}
