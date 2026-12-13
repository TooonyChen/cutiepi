// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// A light editor panel in two versions:
//   code  a line-numbered listing
//   diff  a unified diff: one gutter, a green or red accent bar and row tint,
//         and word-level add and delete highlights.
// Both share the syntax colouring, the insets and the wrapping. The header
// holds the file's name, and Copy (code) or the diff's counts (diff). The
// original's sample file is gallery content here; the text is always plain
// text, never markup.

import { Clipboard, Text, View, signal, token } from "nsh";
import { Button } from "nsh/base";
import { shadow } from "../theme/tokens";
import { Icon } from "./Icon";

/** A run of code within a diff row; `change` tints it as an addition or a deletion. */
export type CodePiece = { text: string; change?: "add" | "del" };
/** One row of a unified diff: old and new line numbers, its kind, and its pieces. */
export type DiffRow = {
  old: number | null;
  cur: number | null;
  type: "ctx" | "add" | "del";
  pieces: CodePiece[];
};
/** The copy button's words. */
export type CodeBlockLabels = { copy: string; copied: string };

export type CodeBlockProps = {
  /** `code` (default): a line-numbered listing; `diff`: a unified diff. */
  variant?: "code" | "diff";
  /** The lines of the listing. */
  lines?: string[];
  /** What Copy puts on the clipboard; the lines joined when left out. */
  code?: string;
  /** The rows of the diff. */
  diff?: DiffRow[];
  /** Shown in the header. */
  filename?: string;
  labels?: Partial<CodeBlockLabels>;
  /** Called with the copied text once it is on the clipboard. */
  onCopy?: (text: string) => void;
  /** Extensions for the app (PORTING.md): `false` leaves out the line numbers. */
  numbered?: boolean;
  /** `false` shows the text in one colour, with no syntax colouring (tool output). */
  highlight?: boolean;
  testID?: string;
  class?: string;
};

const DEFAULT_LABELS: CodeBlockLabels = { copy: "Copy", copied: "Copied" };

/* Light syntax colouring: keywords, function calls, strings and numbers. */
const KEYWORDS = new Set([
  "import", "from", "export", "default", "async", "function", "const", "let", "var", "await", "return", "if", "else",
  "for", "while", "new", "throw", "try", "catch", "null", "true", "false", "undefined",
]);
const TOKEN =
  /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`|\b\d+(?:\.\d+)?\b|\b(?:import|from|export|default|async|function|const|let|var|await|return|if|else|for|while|new|throw|try|catch|null|true|false|undefined)\b|[A-Za-z_$][\w$]*(?=\s*\())/g;

/** The line as plain strings and coloured spans. Only text is made, never markup. */
export function highlightLine(text: string): Array<string | { text: string; tone: "string" | "keyword" | "call" }> {
  const out: Array<string | { text: string; tone: "string" | "keyword" | "call" }> = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    const at = m.index ?? 0;
    const t = m[0];
    if (at > last) out.push(text.slice(last, at));
    out.push({ text: t, tone: /^["'`]/.test(t) || /^\d/.test(t) ? "string" : KEYWORDS.has(t) ? "keyword" : "call" });
    last = at + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const TONE = { string: "text-orange", keyword: "text-accent-ink", call: "font-medium text-ink" };

function Highlighted(props: { text: string; on: boolean }) {
  return (
    <If when={props.on} else={props.text}>
      {highlightLine(props.text).map((part) => (typeof part === "string" ? part : <Text class={TONE[part.tone]}>{part.text}</Text>))}
    </If>
  );
}

function Pieces(props: { pieces: CodePiece[] }) {
  return (
    <>
      {props.pieces.map((p) =>
        p.change ? (
          <Text class={`rounded-[3px] ${p.change === "add" ? "bg-green-tint" : "bg-red-tint"}`}>
            <Highlighted text={p.text} on />
          </Text>
        ) : (
          <Highlighted text={p.text} on />
        ),
      )}
    </>
  );
}

function Gutter(props: { n: number | null; tone?: string }) {
  return <Text class={`w-5 shrink-0 select-none text-center text-[11px] leading-[20.6px] ${props.tone ?? "text-ink-3"}`}>{props.n === null ? "" : String(props.n)}</Text>;
}

export function CodeBlock(props: CodeBlockProps) {
  const copied = signal(false);
  const diff = () => props.variant === "diff";
  const numbered = () => props.numbered ?? true;
  const text = (): CodeBlockLabels => ({ ...DEFAULT_LABELS, ...props.labels });
  const lines = () => props.lines ?? [];
  const raw = () => props.code ?? lines().join("\n");
  const rows = () => props.diff ?? [];
  const hatch = () => `repeating-linear-gradient(45deg, ${token("red")} 0, ${token("red")} 1.5px, transparent 1.5px, transparent 3px)`;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const copy = () => {
    const value = raw();
    void Clipboard.writeText(value).then((result) => {
      if (result === "failed") return;
      copied.set(true);
      props.onCopy?.(value);
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => copied.set(false), 1500);
    });
  };

  return (
    <View class={`w-full max-w-[420px] overflow-hidden rounded-card bg-surface ${shadow.card} ${props.class ?? ""}`} testID={props.testID}>
      <View class="h-11 flex-row items-center gap-2 border-b border-line px-4">
        <View class="min-w-0 flex-row items-center gap-[7px]">
          <Icon glyph="code" size={15} class="shrink-0 text-ink-3" />
          <Text class="truncate font-mono text-[12.5px] text-ink">{props.filename ?? ""}</Text>
        </View>
        <View class="min-w-0 flex-1" />
        <If
          when={diff()}
          else={
            <Button
              onPress={copy}
              accessibilityLabel={`${text().copy} ${props.filename ?? ""}`.trim()}
              testID={props.testID ? `${props.testID}-copy` : undefined}
              class={`-mr-1 h-6 flex-row items-center gap-1 rounded-[6px] px-1.5 transition-colors duration-100 hover:bg-hover ${
                copied() ? "text-green" : "text-ink-3 hover:text-ink"
              }`}
            >
              <Icon glyph={copied() ? "check" : "copy"} size={11} />
              <Text class="text-[12px] font-medium">{copied() ? text().copied : text().copy}</Text>
            </Button>
          }
        >
          <View class="flex-row items-center gap-2">
            <Text class="font-mono text-[12px] tabular-nums text-green">{`+${rows().filter((r) => r.type === "add").length}`}</Text>
            <Text class="font-mono text-[12px] tabular-nums text-red">{`-${rows().filter((r) => r.type === "del").length}`}</Text>
          </View>
        </If>
      </View>

      <View class="relative py-3">
        <If when={numbered()}>
          <View class="pointer-events-none absolute bottom-0 top-0 left-5 w-px bg-line" />
        </If>
        <If
          when={diff()}
          else={
            <Each of={lines()} key="index">
              {(line, i) => (
                <View class="flex-row items-start">
                  <If when={numbered()}>
                    <Gutter n={i() + 1} />
                  </If>
                  <Text class={`min-w-0 flex-1 select-text pr-3 font-mono text-[12.5px] leading-[20.6px] text-ink-2 ${numbered() ? "pl-1" : "pl-4"}`}>
                    <Highlighted text={line()} on={props.highlight ?? true} />
                  </Text>
                </View>
              )}
            </Each>
          }
        >
          <Each of={rows()} key="index">
            {(row) => {
              const add = () => row().type === "add";
              const del = () => row().type === "del";
              return (
                <View class={`relative flex-row items-start ${add() ? "bg-green-tint" : del() ? "bg-red-tint" : ""}`}>
                  <If when={add() || del()}>
                    <View
                      class={`absolute bottom-0 top-0 left-0 w-[3px] ${add() ? "bg-green" : ""}`}
                      style={del() ? { backgroundImage: hatch() } : {}}
                    />
                  </If>
                  <Gutter n={del() ? row().old : row().cur} tone={add() ? "text-green" : del() ? "text-red" : "text-ink-3"} />
                  <Text class="min-w-0 flex-1 select-text pl-1 pr-3 font-mono text-[12.5px] leading-[20.6px] text-ink-2">
                    <Pieces pieces={row().pieces} />
                  </Text>
                </View>
              );
            }}
          </Each>
        </If>
      </View>
    </View>
  );
}
