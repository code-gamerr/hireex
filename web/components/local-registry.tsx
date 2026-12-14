"use client";

import { type ReactNode, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatNumber, type Locale } from "@/i18n";
import { useDemoMode } from "@/lib/use-demo-mode";
import {
  decodeRegistry,
  FICTIONAL_REGISTRY,
  REGISTRY_MAX_BYTES,
  REGISTRY_MAX_SEARCH_LENGTH,
  registryKey,
  registryPlan,
  registryProvider,
  type RegistryAccepts,
  type RegistryBoards,
  type RegistryEntry,
} from "@/lib/local-registry";
import copy from "@/messages/lanes/local-registry.json";

const PAGE_SIZE = 24;

export type RegistryDraft = {
  boards: RegistryBoards;
  accepts: RegistryAccepts;
  disabled: boolean;
  hasStagedBoards: boolean;
  stage: (entries: readonly RegistryEntry[]) => void;
};

function searchText(value: string): string {
  return value.normalize("NFKC").trim().toLowerCase();
}

function Panel({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <fieldset className="mb-4 grid min-w-0 gap-3 rounded-lg border p-4">
      <legend className="px-1 font-medium">{copy[locale].title}</legend>
      {children}
    </fieldset>
  );
}

function RegistryBrowser({ locale, entries, draft }: {
  locale: Locale;
  entries: readonly RegistryEntry[];
  draft?: RegistryDraft;
}) {
  const c = copy[locale];
  const [query, setQuery] = useState("");
  const normalizedQuery = searchText(query);
  const deferredQuery = useDeferredValue(normalizedQuery);
  const filtering = normalizedQuery !== deferredQuery;
  const selectedId = useId();
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(new Map<string, RegistryEntry>());
  const draftBoards = draft?.boards;
  const [previousDraftBoards, setPreviousDraftBoards] = useState(draftBoards);
  if (draftBoards !== previousDraftBoards) {
    setPreviousDraftBoards(draftBoards);
    if (draftBoards) {
      const remaining = [...selected].filter(([, entry]) =>
        !draftBoards[entry.provider]?.includes(entry.board),
      );
      if (remaining.length !== selected.size) setSelected(new Map(remaining));
    }
  }
  const results = useMemo(() => deferredQuery ? entries.filter((entry) =>
    [entry.name, entry.provider, entry.board].some((value) => searchText(value).includes(deferredQuery)),
  ) : entries, [entries, deferredQuery]);
  const pageIndex = Math.min(page, Math.max(0, Math.ceil(results.length / PAGE_SIZE) - 1));
  const first = pageIndex * PAGE_SIZE;
  const rows = results.slice(first, first + PAGE_SIZE);
  const plan = draft ? registryPlan([...selected.values()], draft.boards, draft.accepts) : null;
  const format = (value: number) => formatNumber(locale, value);

  return (
    <>
      <label className="grid min-w-0 gap-1 text-sm">
        {c.search}
        <Input type="search" maxLength={REGISTRY_MAX_SEARCH_LENGTH} value={query} onChange={(event) => {
          setQuery(event.currentTarget.value);
          setPage(0);
        }} />
      </label>
      <p role="status" aria-busy={filtering} className="text-sm text-muted-foreground">
        {rows.length ? c.results.replace("{first}", format(first + 1))
          .replace("{last}", format(first + rows.length)).replace("{total}", format(results.length))
          : c.noResults}
      </p>
      {rows.length > 0 && (
        <ul aria-busy={filtering} className="grid min-w-0 list-none gap-1 divide-y p-0">
          {rows.map((entry, index) => {
            const key = registryKey(entry);
            const provider = registryProvider(entry);
            const canSelect = Boolean(draft && provider && draft.accepts(entry, provider));
            const existing = Boolean(draft && provider && draft.boards[provider]?.includes(entry.board));
            const content = (
              <span className="grid min-w-0 gap-0.5">
                <bdi className="break-all font-medium">{entry.name}</bdi>
                <span className="break-words text-xs text-muted-foreground">
                  {c[entry.kind]}
                  {entry.provider && <> · <bdi dir="ltr">{entry.provider}</bdi></>}
                  {entry.region && <> · <bdi dir="ltr">{entry.region}</bdi></>}
                  {entry.board && <> · <bdi dir="ltr" className="break-all">{entry.board}</bdi></>}
                </span>
              </span>
            );
            return (
              <li className="min-w-0 py-2 text-sm" key={first + index}>
                {canSelect && !existing ? (
                  <label className="flex min-h-11 cursor-pointer items-center gap-3">
                    <input type="checkbox" className="size-4 shrink-0" checked={selected.has(key)}
                      disabled={filtering || draft?.disabled} onChange={(event) => {
                        if (filtering || draft?.disabled) return;
                        const checked = event.currentTarget.checked;
                        setSelected((current) => {
                          const next = new Map(current);
                          if (checked) next.set(key, entry);
                          else next.delete(key);
                          return next;
                        });
                      }} />
                    {content}
                  </label>
                ) : (
                  <div className="grid gap-0.5">
                    {content}
                    {draft && <span className="text-xs text-muted-foreground">{existing ? c.existing : c.browse}</span>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {results.length > PAGE_SIZE && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="min-h-11" disabled={filtering || pageIndex === 0}
            onClick={() => setPage(pageIndex - 1)}>{c.previous}</Button>
          <Button type="button" variant="outline" className="min-h-11" disabled={filtering || first + PAGE_SIZE >= results.length}
            onClick={() => setPage(pageIndex + 1)}>{c.next}</Button>
        </div>
      )}
      {draft && (
        <>
          {plan?.status === "ready" && (
            <div id={selectedId} className="grid min-w-0 gap-1 text-sm">
              <p>{c.selected}</p>
              <ul className="grid min-w-0 gap-1">
                {[...selected.keys()].map((key) => (
                  <li className="min-w-0" key={key}><bdi dir="ltr" className="break-all font-mono">{key}</bdi></li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="h-auto min-h-11 max-w-full whitespace-normal"
              aria-describedby={plan?.status === "ready" ? selectedId : undefined}
              disabled={filtering || draft.disabled || plan?.status !== "ready"} onClick={() => {
                if (filtering || draft.disabled || plan?.status !== "ready") return;
                draft.stage([...selected.values()]);
                setSelected(new Map());
              }}>{c.stage.replace("{count}", format(selected.size))}</Button>
            {selected.size > 0 && <Button type="button" variant="outline" className="min-h-11"
              onClick={() => setSelected(new Map())}>{c.clear}</Button>}
          </div>
          {plan?.status === "capacity" && <p role="alert" className="text-sm text-destructive">{c.capacity}</p>}
          {plan?.status === "unavailable" && <p role="alert" className="text-sm text-destructive">{c.unavailable}</p>}
          {draft.hasStagedBoards && <p role="status" className="text-sm">{c.staged}</p>}
        </>
      )}
    </>
  );
}

export function DemoLocalRegistry({ locale }: { locale: Locale }) {
  return (
    <Panel locale={locale}>
      <p className="text-sm text-muted-foreground">{copy[locale].demo}</p>
      <RegistryBrowser locale={locale} entries={FICTIONAL_REGISTRY} />
    </Panel>
  );
}

type FileState = { kind: "idle" | "loading" | "invalid" } | { kind: "ready"; entries: RegistryEntry[] };

function RegistryFile({ locale, draft }: { locale: Locale; draft: RegistryDraft }) {
  const c = copy[locale];
  const [file, setFile] = useState<FileState>({ kind: "idle" });
  const hintId = useId();
  const currentReader = useRef<FileReader | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  function stopReading() {
    const reader = currentReader.current;
    currentReader.current = null;
    reader?.abort();
  }

  useEffect(() => () => {
    const reader = currentReader.current;
    currentReader.current = null;
    reader?.abort();
  }, []);

  function open(selected: File) {
    stopReading();
    if (selected.size === 0 || selected.size > REGISTRY_MAX_BYTES) {
      setFile({ kind: "invalid" });
      return;
    }
    const reader = new FileReader();
    currentReader.current = reader;
    setFile({ kind: "loading" });
    reader.onload = () => {
      if (currentReader.current !== reader) return;
      currentReader.current = null;
      try {
        if (!(reader.result instanceof ArrayBuffer)) throw new Error("Missing file bytes");
        setFile({ kind: "ready", entries: decodeRegistry(reader.result) });
      } catch {
        setFile({ kind: "invalid" });
      }
    };
    reader.onerror = () => {
      if (currentReader.current !== reader) return;
      currentReader.current = null;
      setFile({ kind: "invalid" });
    };
    try {
      reader.readAsArrayBuffer(selected);
    } catch {
      currentReader.current = null;
      setFile({ kind: "invalid" });
    }
  }

  return (
    <Panel locale={locale}>
      <p id={hintId} className="text-sm text-muted-foreground">{c.hint}</p>
      <label className="grid min-w-0 gap-1 text-sm">
        {c.file}
        <Input ref={picker} aria-describedby={hintId} type="file" accept=".json,application/json" onChange={(event) => {
          const selected = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (selected) open(selected);
        }} />
      </label>
      {file.kind !== "idle" && <div>
        <Button type="button" variant="outline" className="min-h-11" onClick={() => {
          stopReading();
          setFile({ kind: "idle" });
          picker.current?.focus();
        }}>{c.disconnect}</Button>
      </div>}
      {file.kind === "loading" && <p role="status" className="text-sm">{c.loading}</p>}
      {file.kind === "invalid" && <p role="alert" className="text-sm text-destructive">{c.invalid}</p>}
      {file.kind === "ready" && <RegistryBrowser locale={locale} entries={file.entries} draft={draft} />}
    </Panel>
  );
}

export function SettingsLocalRegistry({ locale, draft, signedPack }: {
  locale: Locale;
  draft: RegistryDraft;
  signedPack: ReactNode;
}) {
  const mode = useDemoMode();
  if (mode === "demo") return <DemoLocalRegistry locale={locale} />;
  if (mode === "regular") return <><RegistryFile locale={locale} draft={draft} />{signedPack}</>;
  return <Panel locale={locale}><p role="status" className="text-sm">{copy[locale][mode]}</p></Panel>;
}
