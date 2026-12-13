// The open task in the page's address, so a reload on the web comes back to it:
// `#task=<id>` after the address the app was loaded from. No UI here.

const TASK = /#task=([A-Za-z0-9_-]{1,64})$/;

/** The task an address names, if any. */
export function taskFromUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  return TASK.exec(url)?.[1];
}

/** The address with the task in it, or without one when `id` is null. Any other fragment is dropped. */
export function urlForTask(url: string, id: string | null): string {
  const base = url.replace(/#.*$/, "");
  return id ? `${base}#task=${id}` : base;
}
