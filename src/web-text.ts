// Turns a fetched page into the text a model reads: HTML reduced to its words,
// with the title and link targets kept, then cut to a size. Regular expressions
// only: the text is for reading, not a faithful parse, and no HTML parser is
// installed. No Pi imports here.

const NAMED_ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	ndash: "-",
	mdash: "-",
	hellip: "...",
	copy: "(c)",
	reg: "(R)",
	trade: "(TM)",
	laquo: "«",
	raquo: "»",
	lsquo: "'",
	rsquo: "'",
	ldquo: '"',
	rdquo: '"',
	middot: "·",
	bull: "•",
	times: "×",
	euro: "€",
	pound: "£",
	yen: "¥",
};

export function decodeEntities(text: string): string {
	return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
		if (name[0] === "#") {
			const code = name[1] === "x" || name[1] === "X" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
			return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
		}
		return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
	});
}

const attribute = (tag: string, name: string): string | undefined => {
	const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
	return match ? (match[1] ?? match[2] ?? match[3]) : undefined;
};

/** A link target worth keeping, made absolute. Undefined for anchors, scripts and junk. */
function linkTarget(href: string | undefined, base: URL | undefined): string | undefined {
	if (!href) return undefined;
	const value = decodeEntities(href).trim();
	if (!value || value.startsWith("#") || /^(javascript|data|vbscript):/i.test(value)) return undefined;
	try {
		const url = base ? new URL(value, base) : new URL(value);
		return /^(https?|mailto):$/.test(url.protocol) ? url.href : undefined;
	} catch {
		return undefined;
	}
}

const BLOCK_TAGS =
	"p|div|br|hr|h[1-6]|ul|ol|li|dl|dt|dd|tr|table|thead|tbody|section|article|header|footer|nav|aside|main|blockquote|pre|figure|figcaption|form|fieldset|address|details|summary";

export interface PageText {
	title?: string;
	text: string;
}

/** The readable text of an HTML page: no scripts, styles or markup; links as "text (target)". */
export function htmlToText(html: string, baseUrl?: string): PageText {
	const base = baseUrl ? new URL(baseUrl) : undefined;
	const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
	const title = titleMatch?.[1] ? decodeEntities(titleMatch[1].replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim() : undefined;

	let body = html
		.replace(/<!--[\s\S]*?(-->|$)/g, " ")
		.replace(/<(script|style|noscript|template|svg|head|iframe|object|canvas)\b[\s\S]*?(<\/\1\s*>|$)/gi, " ")
		.replace(/<(img|input|meta|link)\b[^>]*>/gi, (tag) => {
			const alt = tag.toLowerCase().startsWith("<img") ? attribute(tag, "alt") : undefined;
			return alt ? ` ${alt} ` : " ";
		});
	body = body.replace(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi, (_whole, attrs: string, inner: string) => {
		const label = inner.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
		const target = linkTarget(attribute(` ${attrs}`, "href"), base);
		if (!target) return ` ${label} `;
		// A link whose text is its own address needs it only once.
		return label && decodeEntities(label) !== target ? ` ${label} (${target}) ` : ` ${target} `;
	});
	body = body
		.replace(/<li\b[^>]*>/gi, "\n- ")
		.replace(new RegExp(`</?(${BLOCK_TAGS})\\b[^>]*>`, "gi"), "\n")
		.replace(/<\/?(td|th)\b[^>]*>/gi, " ")
		.replace(/<[^>]*>/g, "");

	const text = decodeEntities(body)
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.map((line) => line.replace(/[ \t\f\v\u00a0]+/g, " ").trim())
		// An empty list item leaves a lone dash.
		.filter((line) => line !== "-")
		.join("\n")
		.replace(/\n(\s*\n)+/g, "\n\n")
		.trim();
	return { ...(title ? { title } : {}), text };
}

/** Cuts `text` to `maxChars` and says so at the end when it did. */
export function capText(text: string, maxChars: number): { text: string; cut: boolean } {
	if (text.length <= maxChars) return { text, cut: false };
	return {
		text: `${text.slice(0, maxChars)}\n\n[cut here: the text has ${text.length} characters and only the first ${maxChars} are shown]`,
		cut: true,
	};
}
