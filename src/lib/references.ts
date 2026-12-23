import { entryId, transposeEntryId, type Axis, type Entry, type Numbering } from './crossword';
import { clueSourceMap, clueText } from './clueHtml';

export interface Reference {
	axis: Axis;
	number: number;
}

export type ReferenceMap = Map<string, Reference>;

export const referenceKey = (axis: Axis, number: number) => `${axis}:${number}`;

export function transposeReferences(before: Numbering, after: Numbering): ReferenceMap {
	const arrived = new Map(after.entries.map((e) => [entryId(e), e]));
	const map: ReferenceMap = new Map();
	for (const e of before.entries) {
		const next = arrived.get(transposeEntryId(entryId(e)));
		if (next) map.set(referenceKey(e.axis, e.number), { axis: next.axis, number: next.number });
	}
	return map;
}

const SEPARATOR = String.raw`(?:\s*,\s*(?:(?:and|or|&)\s+)?|\s+(?:and|or|&)\s+)`;

const REFERENCE_RUN = new RegExp(
	String.raw`(?<![\w-])((?:\d+\s*-${SEPARATOR})*)(\d+)(\s*-?\s*)(Across|Down)\b`,
	'gi'
);

const digitRuns = (value: string) => [...value.matchAll(/\d+/g)];

const matchCase = (word: string, model: string) => {
	if (model === model.toUpperCase()) return word.toUpperCase();
	if (model === model.toLowerCase()) return word.toLowerCase();
	return word;
};

export const titled = (axis: Axis) => (axis === 'across' ? 'Across' : 'Down');

const axisOf = (word: string): Axis => (word.toLowerCase() === 'across' ? 'across' : 'down');

const citedIn = (leading: string, last: string) => [
	...digitRuns(leading).map((m) => Number(m[0])),
	Number(last)
];

export function citedReferences(text: string): Reference[] {
	const plain = clueText(text);
	const seen = new Map<string, Reference>();
	for (const [, leading, last, , word] of plain.matchAll(REFERENCE_RUN)) {
		const axis = axisOf(word);
		for (const number of citedIn(leading, last))
			seen.set(referenceKey(axis, number), { axis, number });
	}
	return [...seen.values()];
}

interface Edit {
	start: number;
	end: number;
	replacement: string;
}

function spanEdits(source: number[], from: number, to: number, replacement: string): Edit[] {
	const edits: Edit[] = [];
	let next = 0;
	for (const at of source.slice(from, to)) {
		edits.push({ start: at, end: at + 1, replacement: replacement[next] ?? '' });
		next++;
	}
	if (next < replacement.length) {
		const at = source[to - 1] + 1;
		edits.push({ start: at, end: at, replacement: replacement.slice(next) });
	}
	return edits;
}

function applyEdits(text: string, edits: Edit[]): string {
	for (const edit of edits.sort((a, b) => b.start - a.start || b.end - a.end))
		text = text.slice(0, edit.start) + edit.replacement + text.slice(edit.end);
	return text;
}

export function rewriteReferences(text: string, map: ReferenceMap): string {
	const { text: plain, source } = clueSourceMap(text);
	const edits: Edit[] = [];
	for (const match of plain.matchAll(REFERENCE_RUN)) {
		const [, leading, last, gap, word] = match;
		const axis = axisOf(word);
		const found = citedIn(leading, last).map((n) => map.get(referenceKey(axis, n)));
		if (found.includes(undefined)) continue;

		const moved = found as Reference[];
		const landing = moved.at(-1)!.axis;
		if (moved.some((r) => r.axis !== landing)) continue;

		const numbers = moved.map((r) => String(r.number));
		const at = match.index ?? 0;
		for (const digits of digitRuns(leading))
			edits.push(
				...spanEdits(
					source,
					at + digits.index!,
					at + digits.index! + digits[0].length,
					numbers.shift()!
				)
			);
		const lastStart = at + leading.length;
		edits.push(...spanEdits(source, lastStart, lastStart + last.length, numbers.shift()!));
		const wordStart = lastStart + last.length + gap.length;
		edits.push(
			...spanEdits(source, wordStart, wordStart + word.length, matchCase(titled(landing), word))
		);
	}
	return applyEdits(text, edits);
}

export function linkedEntries(
	entries: Entry[],
	clues: Record<string, string>,
	active: Set<string>
): Entry[] {
	const byNumber = new Map(entries.map((e) => [referenceKey(e.axis, e.number), e]));
	const cites = (e: Entry) =>
		new Set(citedReferences(clues[entryId(e)] ?? '').map((r) => referenceKey(r.axis, r.number)));
	const sources = entries.filter((e) => active.has(entryId(e)));
	const targets = new Set(sources.map((e) => referenceKey(e.axis, e.number)));
	const linked = new Set<Entry>();
	for (const e of sources)
		for (const key of cites(e)) {
			const cited = byNumber.get(key);
			if (cited) linked.add(cited);
		}
	for (const e of entries) if ([...cites(e)].some((key) => targets.has(key))) linked.add(e);
	return [...linked].filter((e) => !active.has(entryId(e)));
}
