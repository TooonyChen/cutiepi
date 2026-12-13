// The open task or follow-up in the page's address, so a reload on the web comes back to it:
// `#task=<id>` or `#followup=<id>` after the address the app was loaded from. No UI here.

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

const FOLLOWUP = /#followup=([A-Za-z0-9_-]{1,64})$/;

/** The follow-up an address names (`#followup=<id>`), if any. */
export function followupFromUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  return FOLLOWUP.exec(url)?.[1];
}

/** The address with the follow-up in it, or without one when `id` is null. Any other fragment is dropped. */
export function urlForFollowup(url: string, id: string | null): string {
  const base = url.replace(/#.*$/, "");
  return id ? `${base}#followup=${id}` : base;
}
