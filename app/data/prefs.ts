// What the person set on this device: the name the app calls them, the language and
// the appearance. Kept with NSH's Storage next to the connection; nothing here is
// sent to the daemon. Changing one applies it at once (nsh/i18n's setLocale, NSH's
// setColorScheme) and saves it.

import { Storage, setColorScheme, signal } from "nsh";
import { setLocale } from "nsh/i18n";

export type Language = "system" | "zh" | "en";
export type Appearance = "system" | "light" | "dark";

export interface Prefs {
  /** Empty: the default name of the language shown (我 / Me). */
  name: string;
  language: Language;
  appearance: Appearance;
}

const KEY = "cutiepi.prefs";
export const DEFAULT_PREFS: Prefs = { name: "", language: "system", appearance: "system" };
/** At most this many characters of a name are kept. */
export const NAME_MAX = 40;

const LANGUAGES: readonly Language[] = ["system", "zh", "en"];
const APPEARANCES: readonly Appearance[] = ["system", "light", "dark"];

export function parsePrefs(raw: string | null): Prefs {
  if (!raw) return { ...DEFAULT_PREFS };
  try {
    const value = JSON.parse(raw) as Partial<Prefs>;
    return {
      name: typeof value.name === "string" ? cleanName(value.name) : "",
      language: LANGUAGES.includes(value.language as Language) ? (value.language as Language) : "system",
      appearance: APPEARANCES.includes(value.appearance as Appearance) ? (value.appearance as Appearance) : "system",
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function cleanName(name: string): string {
  return [...name.replace(/\s+/g, " ").trim()].slice(0, NAME_MAX).join("");
}

/** The prefs of this device as signals, with setters that apply and save. */
export function createPrefs(initial: Prefs = DEFAULT_PREFS) {
  const prefs = signal<Prefs>({ ...initial });
  const apply = (p: Prefs) => {
    setLocale(p.language === "system" ? null : p.language);
    setColorScheme(p.appearance);
  };
  apply(prefs());
  const update = async (change: Partial<Prefs>) => {
    const next = { ...prefs(), ...change };
    next.name = cleanName(next.name);
    prefs.set(next);
    apply(next);
    await Storage.setItem(KEY, JSON.stringify(next));
  };
  return {
    prefs,
    setName: (name: string) => update({ name }),
    setLanguage: (language: Language) => update({ language }),
    setAppearance: (appearance: Appearance) => update({ appearance }),
  };
}

export type PrefsStore = ReturnType<typeof createPrefs>;

export async function loadPrefs(): Promise<PrefsStore> {
  let raw: string | null = null;
  try {
    raw = await Storage.getItem(KEY);
  } catch {
    raw = null;
  }
  return createPrefs(parsePrefs(raw));
}

/** The first character of a name, for an avatar. */
export function initialOf(name: string): string {
  return [...name.trim()][0]?.toUpperCase() ?? "?";
}
