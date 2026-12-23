import {
	MAX_SIZE,
	MIN_SIZE,
	emptySquare,
	entryId,
	keyOf,
	numberEntries,
	upperValue,
	validSize,
	wallsOf,
	type Grid
} from './crossword';
import { clueHtmlFromText, clueText } from './clueHtml';
import { baselineOf, joinAuthors, splitAuthors, type Puzzle } from './ipuz';

const MAGIC = 'ACROSS&DOWN';
const FILE_VERSION = [0x31, 0x2e, 0x33, 0x00];
const PUZZLE_TYPE_NORMAL = 0x0001;
const SOLUTION_STATE_UNLOCKED = 0x0000;

const HEADER_SIZE = 52;

const BLACK = '.';
const BLACK_ALT = ':';
const BLANK = '-';

const CIRCLED = 0x80;

const MASK = [0x49, 0x43, 0x48, 0x45, 0x41, 0x54, 0x45, 0x44];

const TEXT_TRANSLATION: Record<string, string> = {
	'\u0000': ' ',
	'\r': ' ',
	'\n': ' ',
	'\t': ' ',
	'\u00a0': ' ',
	'\u2018': "'",
	'\u2019': "'",
	'\u201a': "'",
	'\u201b': "'",
	'\u201c': '"',
	'\u201d': '"',
	'\u201e': '"',
	'\u2013': '-',
	'\u2014': '-',
	'\u2212': '-',
	'\u2026': '...',
	'\u00ad': ''
};

const CHAR_TRANSLATION = Object.fromEntries(
	Object.entries(TEXT_TRANSLATION).filter(([, value]) => [...value].length === 1)
);

function cleanText(text: string, forGrid = false): string {
	const translation = forGrid ? CHAR_TRANSLATION : TEXT_TRANSLATION;
	return [...text].map((ch) => translation[ch] ?? ch).join('');
}

function latin1(text: string): Uint8Array {
	const bytes: number[] = [];
	for (const ch of text) {
		const code = ch.codePointAt(0) ?? 0x3f;
		bytes.push(code <= 0xff ? code : 0x3f);
	}
	return Uint8Array.from(bytes);
}

function encodable(text: string): boolean {
	return [...text].every((ch) => (ch.codePointAt(0) ?? 0) <= 0xff);
}

export function hasNonLatin1Text(p: Puzzle): boolean {
	const lossy = (value: string, forGrid = false) => !encodable(cleanText(value, forGrid));
	if (lossy(p.title) || lossy(joinAuthors(p.authors)) || lossy(p.notes)) return true;
	const copyright = typeof p.extra.copyright === 'string' ? p.extra.copyright : '';
	if (lossy(clueText(copyright))) return true;
	const { entries } = numberEntries(p.rows, p.cols, wallsOf(p.grid));
	if (entries.some((entry) => lossy(clueText(p.clues[entryId(entry)] ?? '')))) return true;
	return Object.values(p.grid).some(
		(square) => !square.black && lossy(square.letter.toUpperCase(), true)
	);
}

function ascii(text: string): Uint8Array {
	return Uint8Array.from([...text].map((ch) => (ch.codePointAt(0) ?? 0) & 0xff));
}

function concat(parts: Uint8Array[]): Uint8Array {
	const length = parts.reduce((sum, part) => sum + part.length, 0);
	const out = new Uint8Array(length);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}

function checksum(data: Uint8Array, start = 0): number {
	let cksum = start;
	for (const byte of data) {
		cksum = (cksum >> 1) | (cksum & 0x0001 ? 0x8000 : 0);
		cksum = (cksum + byte) & 0xffff;
	}
	return cksum;
}

function textChecksum(
	start: number,
	title: Uint8Array,
	author: Uint8Array,
	copyright: Uint8Array,
	clues: Uint8Array[],
	notes: Uint8Array
): number {
	let cksum = start;
	for (const text of [title, author, copyright])
		if (text.length) cksum = checksum(concat([text, Uint8Array.of(0)]), cksum);
	for (const clue of clues) if (clue.length) cksum = checksum(clue, cksum);
	if (notes.length) cksum = checksum(concat([notes, Uint8Array.of(0)]), cksum);
	return cksum;
}

function extension(name: string, payload: Uint8Array): Uint8Array {
	const out = new Uint8Array(8 + payload.length + 1);
	const view = new DataView(out.buffer);
	out.set(ascii(name), 0);
	view.setUint16(4, payload.length, true);
	view.setUint16(6, checksum(payload), true);
	out.set(payload, 8);
	return out;
}

function firstChar(value: string): string {
	return [...value][0] ?? '';
}

export function toPuz(p: Puzzle): Uint8Array {
	const { rows, cols, grid } = p;
	const walls = wallsOf(grid);
	const { entries } = numberEntries(rows, cols, walls);
	const title = latin1(cleanText(p.title));
	const author = latin1(cleanText(joinAuthors(p.authors)));
	const copyrightSource = typeof p.extra.copyright === 'string' ? p.extra.copyright : '';
	const copyright = latin1(cleanText(clueText(copyrightSource)));
	const notes = latin1(cleanText(p.notes));
	const clues = entries.map((entry) => latin1(cleanText(clueText(p.clues[entryId(entry)] ?? ''))));

	const solution = new Uint8Array(rows * cols);
	const fill = new Uint8Array(rows * cols);
	const markup = new Uint8Array(rows * cols);
	const rebusGrid = new Uint8Array(rows * cols);
	const rebusKeys = new Map<string, number>();
	const rebusAnswers: string[] = [];

	const solutionChars: string[] = [];
	const fillChars: string[] = [];

	for (let r = 0; r < rows; r++) {
		for (let c = 0; c < cols; c++) {
			const index = r * cols + c;
			const square = grid[`${r},${c}`];
			if (square.black) {
				solutionChars.push(BLACK);
				fillChars.push(BLACK);
				continue;
			}

			const answer = square.letter.toUpperCase();
			if ([...answer].length > 1) {
				let key = rebusKeys.get(answer);
				if (key === undefined) {
					key = rebusAnswers.length;
					rebusKeys.set(answer, key);
					rebusAnswers.push(answer);
				}
				rebusGrid[index] = key + 1;
				const first = firstChar(answer);
				solutionChars.push(first === BLACK || first === BLACK_ALT ? '?' : first);
			} else {
				solutionChars.push(answer || BLANK);
			}
			fillChars.push(BLANK);

			if (square.circled) markup[index] |= CIRCLED;
		}
	}

	const encodedSolution = latin1(cleanText(solutionChars.join(''), true));
	const encodedFill = latin1(cleanText(fillChars.join(''), true));
	solution.set(encodedSolution);
	fill.set(encodedFill);

	const extensions: Uint8Array[] = [];
	if (rebusAnswers.length) {
		extensions.push(extension('GRBS', rebusGrid));
		const table = rebusAnswers
			.map((answer, key) => `${String(key).padStart(2, ' ')}:${answer};`)
			.join('');
		extensions.push(extension('RTBL', latin1(cleanText(table))));
	}
	if (markup.some((flags) => flags !== 0)) extensions.push(extension('GEXT', markup));

	const clueCount = entries.length;
	const cib = new Uint8Array(8);
	const cibView = new DataView(cib.buffer);
	cib[0] = cols;
	cib[1] = rows;
	cibView.setUint16(2, clueCount, true);
	cibView.setUint16(4, PUZZLE_TYPE_NORMAL, true);
	cibView.setUint16(6, SOLUTION_STATE_UNLOCKED, true);

	const cCib = checksum(cib);
	const cSol = checksum(solution);
	const cGrid = checksum(fill);
	const cPart = textChecksum(0, title, author, copyright, clues, notes);

	const masked = new Uint8Array(8);
	[cCib, cSol, cGrid, cPart].forEach((value, i) => {
		masked[i] = MASK[i] ^ (value & 0xff);
		masked[4 + i] = MASK[4 + i] ^ (value >> 8);
	});

	const globalChecksum = textChecksum(
		checksum(fill, checksum(solution, cCib)),
		title,
		author,
		copyright,
		clues,
		notes
	);

	const header = new Uint8Array(52);
	const headerView = new DataView(header.buffer);
	headerView.setUint16(0, globalChecksum, true);
	header.set(ascii(MAGIC), 2);
	headerView.setUint16(14, cCib, true);
	header.set(masked, 16);
	header.set(FILE_VERSION, 24);
	header[44] = cols;
	header[45] = rows;
	headerView.setUint16(46, clueCount, true);
	headerView.setUint16(48, PUZZLE_TYPE_NORMAL, true);
	headerView.setUint16(50, SOLUTION_STATE_UNLOCKED, true);

	const strings = concat([
		title,
		Uint8Array.of(0),
		author,
		Uint8Array.of(0),
		copyright,
		Uint8Array.of(0),
		...clues.flatMap((clue) => [clue, Uint8Array.of(0)]),
		notes,
		Uint8Array.of(0)
	]);

	return concat([header, solution, fill, strings, ...extensions]);
}

function plain(bytes: Uint8Array): string {
	return [...bytes].map((byte) => String.fromCodePoint(byte)).join('');
}

function decode(bytes: Uint8Array, utf8 = false): string {
	try {
		return new TextDecoder(utf8 ? 'utf-8' : 'windows-1252').decode(bytes);
	} catch {
		return plain(bytes);
	}
}

function readString(bytes: Uint8Array, start: number, utf8 = false): [value: string, next: number] {
	let end = start;
	while (end < bytes.length && bytes[end] !== 0) end++;
	if (end >= bytes.length) throw new Error('The puzzle file is incomplete.');
	return [decode(bytes.subarray(start, end), utf8), end + 1];
}

function readStrings(
	bytes: Uint8Array,
	start: number,
	count: number,
	utf8 = false
): [string[], number] {
	const values: string[] = [];
	let at = start;
	for (let i = 0; i < count; i++) {
		const [value, next] = readString(bytes, at, utf8);
		values.push(value);
		at = next;
	}
	return [values, at];
}

function looksLikeExtension(bytes: Uint8Array, start: number): boolean {
	if (start + 9 > bytes.length) return false;
	for (let i = 0; i < 4; i++) {
		const byte = bytes[start + i];
		if (byte < 0x20 || byte > 0x7e) return false;
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const length = view.getUint16(start + 4, true);
	return start + 8 + length + 1 <= bytes.length;
}

function readExtensions(bytes: Uint8Array, start: number): Record<string, Uint8Array> {
	const found: Record<string, Uint8Array> = {};
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let at = start;
	while (at + 9 <= bytes.length) {
		const name = plain(bytes.subarray(at, at + 4));
		if ([...name].some((ch) => ch < ' ' || ch > '~')) break;
		const length = view.getUint16(at + 4, true);
		const end = at + 8 + length;
		if (end + 1 > bytes.length || bytes[end] !== 0) break;
		found[name] = bytes.subarray(at + 8, end);
		at = end + 1;
	}
	return found;
}

export function isPuz(bytes: Uint8Array): boolean {
	return bytes.length >= HEADER_SIZE && plain(bytes.subarray(2, 2 + MAGIC.length)) === MAGIC;
}

export function fromPuz(bytes: Uint8Array): Puzzle {
	if (!isPuz(bytes)) throw new Error('That file isn’t a PUZ crossword.');
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const cols = bytes[44];
	const rows = bytes[45];
	if (!validSize(rows) || !validSize(cols))
		throw new Error(`Grids must be between ${MIN_SIZE} and ${MAX_SIZE} squares on each side.`);
	if (view.getUint16(50, true) !== SOLUTION_STATE_UNLOCKED)
		throw new Error('This PUZ file’s solution isn’t available, so it can’t be imported.');
	const cells = rows * cols;
	if (bytes.length < HEADER_SIZE + cells * 2) throw new Error('The puzzle file is incomplete.');

	const utf8 = bytes[24] === 0x32;

	const solution = decode(bytes.subarray(HEADER_SIZE, HEADER_SIZE + cells));
	const fill = decode(bytes.subarray(HEADER_SIZE + cells, HEADER_SIZE + cells * 2));

	const clueCount = view.getUint16(46, true);
	const [strings, afterStrings] = readStrings(bytes, HEADER_SIZE + cells * 2, 3 + clueCount, utf8);
	const [title = '', author = '', copyright = '', ...clueStrings] = strings;

	let notes = '';
	let at = afterStrings;
	if (at < bytes.length && !looksLikeExtension(bytes, at)) {
		const [value, next] = readString(bytes, at, utf8);
		notes = value;
		at = next;
	}
	const extensions = readExtensions(bytes, at);

	const rebusGrid = extensions.GRBS;
	const markup = extensions.GEXT;
	const rebusTable = new Map<number, string>();
	if (extensions.RTBL)
		for (const item of decode(extensions.RTBL, utf8).split(';')) {
			const colon = item.indexOf(':');
			if (colon < 0) continue;
			const label = item.slice(0, colon).trim();
			const key = Number(label);
			if (!label || !Number.isInteger(key)) continue;
			rebusTable.set(key, upperValue(item.slice(colon + 1).trim()));
		}

	const grid: Grid = {};
	for (let r = 0; r < rows; r++) {
		for (let c = 0; c < cols; c++) {
			const index = r * cols + c;
			const square = emptySquare();
			const answer = solution[index] ?? '';
			const key = rebusGrid?.[index] ?? 0;
			const rebus = key > 0 ? rebusTable.get(key - 1) : undefined;
			const black = !rebus && (answer === BLACK || answer === BLACK_ALT);
			if (black) square.black = true;
			else {
				let letter = answer;
				if (rebus) {
					letter = rebus;
					square.rebus = true;
				}
				if (!letter || letter === BLANK || letter === '?') {
					const state = fill[index] ?? '';
					letter = state === BLACK || state === BLACK_ALT ? '' : state;
				}
				square.letter = upperValue(letter);
				if (markup && (markup[index] & CIRCLED) !== 0) square.circled = true;
			}
			grid[keyOf(r, c)] = square;
		}
	}

	const { entries } = numberEntries(rows, cols, wallsOf(grid));
	const clues: Record<string, string> = {};
	entries.forEach((entry, i) => {
		const html = clueHtmlFromText(clueStrings[i] ?? '');
		if (clueText(html).trim()) clues[entryId(entry)] = html;
	});

	const puzzle: Puzzle = {
		rows,
		cols,
		mode: 'blocks',
		grid,
		clues,
		title: title.trim(),
		authors: splitAuthors(author),
		intro: '',
		notes: notes.trim(),
		extra: copyright.trim() ? { copyright: copyright.trim() } : {},
		baseline: {}
	};
	puzzle.baseline = baselineOf(puzzle);
	return puzzle;
}
