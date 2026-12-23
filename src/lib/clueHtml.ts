const escapeText = (text: string) =>
	text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const tidy = (html: string): string => {
	let current = html.replace(/\s+/g, ' ');
	for (;;) {
		const next = current
			.replace(/<([bi])>(\s*)<\/\1>/g, (_, _tag: string, space: string) => space)
			.replace(/<([bi])>\s+/g, ' <$1>')
			.replace(/ <\/([bi])>/g, '</$1> ')
			.replace(/\s+/g, ' ');
		if (next === current) return current.trim();
		current = next;
	}
};

const BOLD_STYLE = /font-weight\s*:\s*(bold|bolder|[6-9]\d\d)\b/i;
const ITALIC_STYLE = /font-style\s*:\s*(italic|oblique)/i;

function walk(node: Node, bold: boolean, italic: boolean): string {
	let out = '';
	node.childNodes.forEach((child) => {
		if (child.nodeType === 3) {
			out += escapeText(child.textContent ?? '');
			return;
		}
		if (child.nodeType !== 1) return;
		const el = child as Element;
		const tag = el.tagName.toLowerCase();
		if (tag === 'script' || tag === 'style' || tag === 'template') return;
		if (tag === 'br') {
			out += ' ';
			return;
		}
		const style = el.getAttribute('style') ?? '';
		const isBold = tag === 'b' || tag === 'strong' || BOLD_STYLE.test(style);
		const isItalic = tag === 'i' || tag === 'em' || ITALIC_STYLE.test(style);
		let wrapped = walk(el, bold || isBold, italic || isItalic);
		if (isItalic && !italic) wrapped = `<i>${wrapped}</i>`;
		if (isBold && !bold) wrapped = `<b>${wrapped}</b>`;
		out += tag === 'div' || tag === 'p' || tag === 'li' ? ` ${wrapped} ` : wrapped;
	});
	return out;
}

function textWalk(node: Node): string {
	let out = '';
	node.childNodes.forEach((child) => {
		if (child.nodeType === 3) {
			out += child.textContent ?? '';
			return;
		}
		if (child.nodeType !== 1) return;
		const tag = (child as Element).tagName.toLowerCase();
		if (tag === 'script' || tag === 'style' || tag === 'template') return;
		if (tag === 'br') {
			out += ' ';
			return;
		}
		const inner = textWalk(child);
		out += tag === 'div' || tag === 'p' || tag === 'li' ? ` ${inner} ` : inner;
	});
	return out;
}

const NAMED_ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' '
};

const ENTITY_RUN = /&(?:#[xX]([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos|nbsp));/g;

const decodeEntities = (text: string) =>
	text.replace(ENTITY_RUN, (match, hex: string, dec: string, name: string) => {
		if (name) return NAMED_ENTITIES[name];
		const code = hex ? Number.parseInt(hex, 16) : Number.parseInt(dec, 10);
		return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : match;
	});

const isLetterChar = (ch: string) => (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z');
const isDigitChar = (ch: string) => ch >= '0' && ch <= '9';

function tagAt(raw: string, lt: number) {
	let j = lt + 1;
	const closing = raw[j] === '/';
	if (closing) j++;
	if (!isLetterChar(raw[j] ?? '')) return null;
	const start = j;
	while (j < raw.length && (isLetterChar(raw[j]) || isDigitChar(raw[j]))) j++;
	const gt = raw.indexOf('>', j);
	if (gt < 0) return null;
	return {
		closing,
		name: raw.slice(start, j).toLowerCase(),
		attrs: raw.slice(j, gt),
		end: gt + 1
	};
}

function sanitizeFallback(raw: string): string {
	let out = '';
	let bold = 0;
	let italic = 0;
	const styled: { bold: boolean; italic: boolean }[] = [];
	const open = (kind: 'bold' | 'italic') => {
		if (kind === 'bold') {
			if (bold++ === 0) out += '<b>';
		} else if (italic++ === 0) out += '<i>';
	};
	const close = (kind: 'bold' | 'italic') => {
		if (kind === 'bold') {
			if (bold > 0 && --bold === 0) out += '</b>';
		} else if (italic > 0 && --italic === 0) out += '</i>';
	};
	let i = 0;
	while (i < raw.length) {
		const lt = raw.indexOf('<', i);
		if (lt < 0) {
			out += escapeText(decodeEntities(raw.slice(i)));
			break;
		}
		if (lt > i) out += escapeText(decodeEntities(raw.slice(i, lt)));
		const found = tagAt(raw, lt);
		if (!found) {
			out += '&lt;';
			i = lt + 1;
			continue;
		}
		i = found.end;
		const closing = found.closing;
		const tag = found.name;
		const attrs = found.attrs;
		if (tag === 'br') {
			if (!closing) out += ' ';
		} else if (tag === 'div' || tag === 'p' || tag === 'li') out += ' ';
		else if (tag === 'span' || tag === 'font') {
			if (closing) {
				const frame = styled.pop();
				if (frame?.italic) close('italic');
				if (frame?.bold) close('bold');
			} else {
				const frame = { bold: BOLD_STYLE.test(attrs), italic: ITALIC_STYLE.test(attrs) };
				styled.push(frame);
				if (frame.bold) open('bold');
				if (frame.italic) open('italic');
			}
		} else if (tag === 'b' || tag === 'strong') {
			if (closing) close('bold');
			else open('bold');
		} else if (tag === 'i' || tag === 'em') {
			if (closing) close('italic');
			else open('italic');
		}
	}
	if (italic > 0) out += '</i>';
	if (bold > 0) out += '</b>';
	return tidy(out);
}

export function sanitizeClueHtml(input: unknown): string {
	if (typeof input !== 'string') return '';
	if (typeof DOMParser === 'undefined') return sanitizeFallback(input);
	const doc = new DOMParser().parseFromString(input, 'text/html');
	return tidy(walk(doc.body, false, false));
}

export function clueHtmlFromText(input: unknown): string {
	if (typeof input !== 'string') return '';
	return tidy(escapeText(input));
}

export interface ClueSource {
	text: string;
	source: number[];
}

const ENTITY = /^&(?:#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/i;

function entityAt(raw: string, at: number): { value: string; length: number } | null {
	const match = ENTITY.exec(raw.slice(at));
	if (!match) return null;
	const body = match[0].slice(1, -1);
	if (body.startsWith('#')) {
		const code =
			body[1].toLowerCase() === 'x'
				? Number.parseInt(body.slice(2), 16)
				: Number.parseInt(body.slice(1), 10);
		return Number.isFinite(code)
			? { value: String.fromCodePoint(code), length: match[0].length }
			: null;
	}
	const value = NAMED_ENTITIES[body.toLowerCase()];
	return value === undefined ? null : { value, length: match[0].length };
}

export function clueSourceMap(input: unknown): ClueSource {
	if (typeof input !== 'string') return { text: '', source: [] };
	const chars: { char: string; at: number }[] = [];
	const appendText = (start: number, end: number) => {
		let j = start;
		while (j < end) {
			if (input[j] === '&') {
				const entity = entityAt(input, j);
				if (entity && j + entity.length <= end) {
					chars.push({ char: entity.value, at: j });
					j += entity.length;
					continue;
				}
			}
			chars.push({ char: input[j], at: j });
			j++;
		}
	};
	let i = 0;
	while (i < input.length) {
		const lt = input.indexOf('<', i);
		if (lt < 0) {
			appendText(i, input.length);
			break;
		}
		if (lt > i) appendText(i, lt);
		const found = tagAt(input, lt);
		if (!found) {
			chars.push({ char: '<', at: lt });
			i = lt + 1;
			continue;
		}
		i = found.end;
		if (found.name === 'br' || found.name === 'div' || found.name === 'p' || found.name === 'li')
			chars.push({ char: ' ', at: lt });
	}
	const text: string[] = [];
	const source: number[] = [];
	const push = (value: string, at: number) => {
		for (const unit of value.split('')) {
			text.push(unit);
			source.push(at);
		}
	};
	for (const { char, at } of chars) {
		if (/\s/.test(char)) {
			if (text.at(-1) === ' ') continue;
			push(' ', at);
		} else push(char, at);
	}
	return { text: text.join(''), source };
}

export function clueText(input: unknown): string {
	if (typeof input !== 'string') return '';
	if (typeof DOMParser === 'undefined') {
		let out = '';
		let i = 0;
		while (i < input.length) {
			const lt = input.indexOf('<', i);
			if (lt < 0) {
				out += input.slice(i);
				break;
			}
			out += input.slice(i, lt);
			const found = tagAt(input, lt);
			if (!found) {
				out += '<';
				i = lt + 1;
				continue;
			}
			i = found.end;
			if (found.name === 'br' || found.name === 'div' || found.name === 'p' || found.name === 'li')
				out += ' ';
		}
		return decodeEntities(out);
	}
	const doc = new DOMParser().parseFromString(input, 'text/html');
	return textWalk(doc.body).replace(/\s+/g, ' ');
}
