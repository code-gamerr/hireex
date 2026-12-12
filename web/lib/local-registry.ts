export const REGISTRY_FORMAT = "hireex.local-registry.v1";
export const REGISTRY_MAX_BYTES = 32 * 1024 * 1024;
export const REGISTRY_MAX_ENTRIES = 100_000;
export const MAX_BOARD_TOKENS = 20;

const limits = { name: 240, provider: 64, region: 48, board: 256 } as const;
export const REGISTRY_MAX_SEARCH_LENGTH = Math.max(...Object.values(limits));
const kinds = ["candidate", "reference", "employer", "aggregator"] as const;
const routes = {
  greenhouse: "us",
  lever: "us",
  smartrecruiters: "default",
  workable: "default",
  rippling: "default",
} as const;
const slug = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const controls = /[\p{Cc}\p{Bidi_Control}]/u;
const linksOrMarkup = /[<>]|[A-Za-z][A-Za-z0-9+.-]*:\/\/|(?:^|\s)(?:\/\/|javascript:|data:|mailto:)/i;

export type RegistryEntry = Record<keyof typeof limits, string> & { kind: (typeof kinds)[number] };
export type RegistryProvider = keyof typeof routes;
export type RegistryBoards = Readonly<Record<string, readonly string[]>>;
export type RegistryAccepts = (entry: RegistryEntry, provider: RegistryProvider) => boolean;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validEntry(value: unknown): value is RegistryEntry {
  if (!record(value) || Object.keys(value).length !== 5 || !value.name
      || !kinds.some((kind) => kind === value.kind)) return false;
  return Object.entries(limits).every(([key, limit]) => {
    const field = value[key];
    return Object.hasOwn(value, key) && typeof field === "string" && field.length <= limit
      && !controls.test(field) && !linksOrMarkup.test(field) && (key !== "name" || Boolean(field.trim()));
  });
}

export function decodeRegistry(buffer: ArrayBuffer): RegistryEntry[] {
  if (buffer.byteLength === 0 || buffer.byteLength > REGISTRY_MAX_BYTES) {
    throw new Error("Invalid registry size");
  }
  const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer));
  if (!record(value) || Object.keys(value).length !== 2 || !Object.hasOwn(value, "format")
      || !Object.hasOwn(value, "entries") || value.format !== REGISTRY_FORMAT
      || !Array.isArray(value.entries) || value.entries.length > REGISTRY_MAX_ENTRIES
      || !value.entries.every(validEntry)) {
    throw new Error("Invalid registry format");
  }
  return value.entries;
}

export function registryProvider(entry: RegistryEntry): RegistryProvider | null {
  if (entry.kind !== "candidate" || !Object.hasOwn(routes, entry.provider)) return null;
  const provider = entry.provider as RegistryProvider;
  return entry.region === routes[provider] && slug.test(entry.board) ? provider : null;
}

export function registryKey(entry: RegistryEntry): string {
  return `${entry.provider}/${registryBoardIdentity(entry.board)}`;
}

export function registryBoardIdentity(board: string): string {
  return board.toLowerCase();
}

type RegistryPlan =
  | { status: "unavailable" | "capacity" | "empty" }
  | { status: "ready"; additions: Partial<Record<RegistryProvider, string[]>> };

export function registryPlan(entries: readonly RegistryEntry[], boards: RegistryBoards,
    accepts: RegistryAccepts): RegistryPlan {
  const additions: Partial<Record<RegistryProvider, string[]>> = {};
  const seen = new Set<string>();
  for (const entry of entries) {
    const provider = registryProvider(entry);
    if (!provider || !accepts(entry, provider)) return { status: "unavailable" };
    const key = registryKey(entry);
    const existing = boards[provider] ?? [];
    if (seen.has(key) || existing.some((board) => registryBoardIdentity(board) === registryBoardIdentity(entry.board))) {
      continue;
    }
    seen.add(key);
    const next = additions[provider] ??= [];
    if (existing.length + next.length >= MAX_BOARD_TOKENS) return { status: "capacity" };
    next.push(entry.board);
  }
  return seen.size > 0 ? { status: "ready", additions } : { status: "empty" };
}

export const FICTIONAL_REGISTRY: readonly RegistryEntry[] = [
  { name: "Fictional Juniper", provider: "greenhouse", region: "us", board: "fictional-juniper", kind: "candidate" },
  { name: "Fictional Maple", provider: "workable", region: "default", board: "fictional-maple", kind: "reference" },
  { name: "Fictional Workshop", provider: "", region: "", board: "", kind: "employer" },
  { name: "Fictional Directory", provider: "", region: "", board: "", kind: "aggregator" },
];
