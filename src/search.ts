// Lexical search (BM25) over short texts. Works for Chinese as well as
// space-separated languages. No Pi imports here.

export interface SearchDoc<T> {
	text: string;
	value: T;
}

export interface SearchHit<T> {
	value: T;
	score: number;
	/** How many different query terms the document contains. */
	matched: number;
}

const CJK = /[぀-ヿ㐀-䶿一-鿿豈-﫿]/;
const STOP = new Set(
	"the a an of to and or is are was were be been we i you it in on at for from did do does what which who when where why how about that this these those with my me our your again please tell can could would should have has had not no yes so if then than there here today now just".split(
		" ",
	),
);

/** Crude suffix stripping, so "ordered" and "orders" meet "order". */
function stem(word: string): string {
	if (word.length <= 3 || !/^[a-z]+$/.test(word)) return word;
	return word.replace(/(ing|ed|s)$/, "");
}

/**
 * Words for space-separated scripts, overlapping character pairs for CJK runs.
 * Pairs let "数据库" match inside a longer sentence without a dictionary.
 */
export function tokenize(text: string): string[] {
	const tokens: string[] = [];
	let word = "";
	let run = "";
	const flushWord = () => {
		if (word.length > 1 && !STOP.has(word)) tokens.push(stem(word));
		word = "";
	};
	const flushRun = () => {
		if (run.length === 1) tokens.push(run);
		for (let i = 0; i + 1 < run.length; i++) tokens.push(run.slice(i, i + 2));
		run = "";
	};
	for (const char of text.toLowerCase()) {
		if (CJK.test(char)) {
			flushWord();
			run += char;
		} else if (/[\p{L}\p{N}_]/u.test(char)) {
			flushRun();
			word += char;
		} else {
			flushWord();
			flushRun();
		}
	}
	flushWord();
	flushRun();
	return tokens;
}

/** Ranks documents against a query. Documents that share no term with the query are left out. */
export function search<T>(docs: readonly SearchDoc<T>[], query: string, limit: number): SearchHit<T>[] {
	const queryTerms = [...new Set(tokenize(query))];
	if (queryTerms.length === 0 || docs.length === 0) return [];

	const docTerms = docs.map((doc) => tokenize(doc.text));
	const averageLength = docTerms.reduce((sum, terms) => sum + terms.length, 0) / docs.length || 1;
	const documentFrequency = new Map<string, number>();
	for (const terms of docTerms) {
		for (const term of new Set(terms)) documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
	}

	const k1 = 1.2;
	const b = 0.75;
	const hits: SearchHit<T>[] = [];
	docTerms.forEach((terms, index) => {
		const counts = new Map<string, number>();
		for (const term of terms) counts.set(term, (counts.get(term) ?? 0) + 1);
		let score = 0;
		let matched = 0;
		for (const term of queryTerms) {
			const frequency = counts.get(term);
			if (!frequency) continue;
			matched++;
			const df = documentFrequency.get(term) ?? 0;
			const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
			score += (idf * frequency * (k1 + 1)) / (frequency + k1 * (1 - b + (b * terms.length) / averageLength));
		}
		const doc = docs[index];
		if (score > 0 && doc) hits.push({ value: doc.value, score, matched });
	});
	return hits.sort((x, y) => y.score - x.score).slice(0, limit);
}
