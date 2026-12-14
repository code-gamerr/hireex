"use client";

import { useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { Locale } from "@/i18n";
import { API_BASE } from "@/lib/api-base";
import { getDemoStatus } from "@/lib/demo-client";
import copy from "@/messages/lanes/company-pack.json";

type Review = {
  fingerprint: string;
  preview: {
    publisher: string;
    scope: { region: string; role_family: string; language: string };
    boards: { adapter: string; slug: string }[];
    sources: Record<string, { enabled: boolean; retained: string[]; remaining: number }>;
    skipped: number;
    limit: number;
  };
};

type Result = { added: number; already_present: number; over_limit: number };

export function CompanyPack({ locale, disabled, reload }: {
  locale: Locale;
  disabled: boolean;
  reload: () => Promise<void>;
}) {
  const c = copy[locale];
  const hintId = useId();
  const reviewSummary = useRef<HTMLParagraphElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [trusted, setTrusted] = useState(false);
  const [reactivate, setReactivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);

  const p = review?.preview;
  useEffect(() => {
    if (p && !busy) reviewSummary.current?.focus();
  }, [p, busy]);

  const groups = Object.entries(p?.sources ?? {}).map(([adapter, state]) => {
    const additions = selected.map((index) => p!.boards[index])
      .filter((board) => board.adapter === adapter && !state.retained.includes(board.slug))
      .map((board) => board.slug);
    return { ...state, adapter, additions };
  });
  const over = groups.some((g) => g.additions.length > g.remaining);
  const restarts = groups.filter((g) => !g.enabled && g.retained.length && g.additions.length);
  const canAdd = trusted && !over && selected.length > 0 && (!restarts.length || reactivate);

  function clearReview() {
    setReactivate(false);
    setReview(null);
    setSelected([]);
    setTrusted(false);
  }

  async function send() {
    if (!file || busy || disabled || (review && !canAdd)) return;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      if (!file.size || file.size > 1_000_000) throw new Error();
      const headers = new Headers({ "Content-Type": "application/json" });
      if (review) {
        headers.set("X-Hireex-Publisher", review.preview.publisher);
        headers.set("X-Hireex-Preview", review.fingerprint);
        headers.set("X-Hireex-Boards", selected.join(","));
        if (reactivate && restarts.length) headers.set("X-Hireex-Reactivate", "yes");
      } else {
        const doc = JSON.parse(await file.text());
        if (doc?.format !== "hireex-pack/0" || !doc.signature || !Array.isArray(doc.entries)
          || !doc.entries.every((e: { kind?: string }) => e?.kind === "source")) throw new Error();
      }
      if (await getDemoStatus()) {
        clearReview();
        setError(c.forbidden);
        return;
      }
      const response = await fetch(
        API_BASE + "/settings/company-pack/" + (review ? "import" : "preview"),
        { method: "POST", headers, body: file, cache: "no-store", redirect: "error" },
      );
      if (!response.ok) {
        clearReview();
        if (response.status === 422) {
          const detail = (await response.json().catch(() => null))?.detail;
          setError(detail?.reason === "unsupported_board_region" ? c.unsupportedRegion : c.failed);
          return;
        }
        setError(response.status === 403 ? c.forbidden : response.status === 409 ? c.changed : c.failed);
        return;
      }
      if (!review) {
        const next: Review = await response.json();
        if (!next.preview.sources || !next.preview.boards.every((b) =>
          Object.hasOwn(next.preview.sources, b.adapter))) throw new Error();
        setReview(next);
        return;
      }
      setResult(await response.json());
      clearReview();
      try {
        await reload();
      } catch {
        setError(c.reload);
      }
    } catch {
      clearReview();
      setError(review ? c.unknown : c.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset disabled={disabled || busy} aria-busy={busy} className="mb-4 grid min-w-0 gap-3 rounded-lg border p-4">
      <legend className="px-1 font-medium">{c.title}</legend>
      <p id={hintId} className="text-sm text-muted-foreground">{c.hint}</p>
      <label className="grid min-w-0 gap-1 text-sm">
        {c.file}
        <Input aria-describedby={hintId} type="file" accept=".json,application/json" onChange={(event) => {
          clearReview();
          setResult(null);
          setError("");
          setFile(event.target.files?.[0] ?? null);
        }} />
      </label>
      {disabled && <p role="status">{c.dirty}</p>}
      {p && (
        <>
          <p ref={reviewSummary} tabIndex={-1} role="status" className="break-words text-sm">
            <bdi>{p.scope.region} · {p.scope.role_family} · {p.scope.language}</bdi>
            {" · "}{c.skipped} {p.skipped} · {c.limit} {p.limit}
          </p>
          <p className="text-sm">{c.key} <code className="break-all" dir="ltr">{p.publisher}</code></p>
          <div className="grid max-h-64 gap-1 overflow-auto">
            {p.boards.map(({ adapter, slug }, i) => (
              <label key={i} className="flex min-h-11 items-center gap-3 px-2">
                <Checkbox disabled={p.sources[adapter].retained.includes(slug)}
                  checked={selected.includes(i)} onCheckedChange={(v) => {
                    setReactivate(false);
                    setSelected((ids) => v === true ? [...ids, i] : ids.filter((n) => n !== i));
                  }} />
                <bdi dir="ltr" className="break-all">{adapter}/{slug}</bdi>
                {p.sources[adapter].retained.includes(slug) && <span>{c.existing}</span>}
              </label>
            ))}
          </div>
          <div aria-live="polite" className="grid gap-2 text-sm">
            {groups.map((g) => (
              <div key={g.adapter} className="min-w-0 break-words">
                <strong dir="ltr">{g.adapter}</strong> · {c.remaining} {g.remaining} · {c.selected} {g.additions.length}
                {g.retained.length > 0 && <p>{c.retained} <bdi dir="ltr">{g.retained.join(", ")}</bdi></p>}
                {g.additions.length > 0 && <p>{over ? c.rejected : c.pending} <bdi dir="ltr">{g.additions.join(", ")}</bdi></p>}
              </div>
            ))}
          </div>
          {over && <p role="alert">{c.full}</p>}
          <p className="text-sm">{c.notice}</p>
          {!over && restarts.length > 0 && (
            <div className="grid gap-2 rounded-lg border p-3 text-sm">
              {restarts.map((g) => (
                <p key={g.adapter} className="break-words">{c.restart} <bdi dir="ltr">{g.adapter} · {g.retained.join(", ")}</bdi></p>
              ))}
              <label className="flex min-h-11 items-center gap-3">
                <Checkbox checked={reactivate} onCheckedChange={(v) => setReactivate(v === true)} />
                {c.allow}
              </label>
            </div>
          )}
          <label className="flex min-h-11 items-center gap-3 px-2">
            <Checkbox checked={trusted} onCheckedChange={(v) => setTrusted(v === true)} />
            {c.trust}
          </label>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="h-auto min-h-11 max-w-full whitespace-normal" disabled={!file || (!!p && !canAdd)}
          aria-describedby={p ? undefined : hintId} onClick={() => void send()}>{p ? c.add + " (" + selected.length + ")" : c.review}</Button>
        {p && <Button type="button" variant="outline" className="min-h-11" onClick={clearReview}>{c.cancel}</Button>}
      </div>
      {error && <p role="alert">{error}</p>}
      {result && <p role="status">
        {c.added} {result.added} · {c.existing} {result.already_present} · {c.excess} {result.over_limit}
      </p>}
    </fieldset>
  );
}
