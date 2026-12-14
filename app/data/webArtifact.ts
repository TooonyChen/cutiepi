// The NSH web runtime uses a same-origin frame. The download consumes only bytes
// returned by the authenticated API, never a filename or URL supplied by a task.
type Anchor = {
  href: string;
  download: string;
  rel: string;
  click(): void;
  remove(): void;
};
type DownloadDocument = { createElement(tag: "a"): Anchor; body: { appendChild(anchor: Anchor): void } };
type BrowserGlobals = {
  document?: DownloadDocument;
  parent?: { document?: DownloadDocument };
  URL?: { createObjectURL(blob: Blob): string; revokeObjectURL(url: string): void };
};

export function saveWebArtifact(blob: Blob, name: string): void {
  const browser = globalThis as unknown as BrowserGlobals;
  let doc = browser.document;
  try {
    // NSH's embedding iframe may have download restrictions. Use its same-origin
    // host document when accessible; never depend on a cross-origin parent.
    doc = browser.parent?.document ?? doc;
  } catch { /* An externally embedded app still has its own document. */ }
  const api = browser.URL;
  if (!doc || !api?.createObjectURL) throw new Error("Downloads are unavailable on this platform.");
  const href = api.createObjectURL(blob);
  const anchor = doc.createElement("a");
  anchor.href = href;
  anchor.download = name;
  anchor.rel = "noopener";
  try {
    doc.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => api.revokeObjectURL(href), 30_000);
  }
}
