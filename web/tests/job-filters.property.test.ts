import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_JOB_SORT,
  JOB_ACTIONS,
  WORK_TYPES,
  jobFilterFromUrl,
  jobFilterToSearchParams,
  type JobFilter,
  type JobSort,
  type SortDirection,
} from "@/lib/job-filters";

// URLSearchParams represents Unicode scalar values. Lone surrogates are
// intentionally excluded; binary still covers control characters and emoji.
const text = fc.oneof(
  fc.string({ unit: "binary", minLength: 1, maxLength: 48 }),
  fc.constantFrom("100% remote + R&D = yes?#", "שלום Москва 東京", "résumé 🧑‍💻"),
);

// Defaults are covered by job-filters.test.ts. These values have a canonical
// URL representation, so the independent oracle is the original filter.
const filter: fc.Arbitrary<JobFilter> = fc.record(
  {
    q: text,
    role: text,
    company: text,
    source: text,
    location: text,
    posted_from: fc.constant("2026-01-01T00:00:00Z"),
    posted_to: fc.constant("2026-12-31T23:59:59Z"),
    collected_from: fc.constant("2026-01-01T00:00:00Z"),
    collected_to: fc.constant("2026-12-31T23:59:59Z"),
    work_type: fc.constantFrom(...WORK_TYPES),
    action: fc.constantFrom(...JOB_ACTIONS),
    archived: fc.boolean(),
    min_score: fc.integer({ min: 0, max: 40 }),
    max_score: fc.integer({ min: 60, max: 100 }),
    sort: fc.constantFrom<JobSort>("recent", "posted", "raw"),
    direction: fc.constantFrom<SortDirection>("asc", "desc"),
    page: fc.integer({ min: 2, max: 1000 }),
    page_size: fc.integer({ min: 21, max: 100 }),
  },
  { requiredKeys: ["q"], noNullPrototype: true },
);

const invalidPage = fc.oneof(
  fc.integer({ min: -1000, max: 0 }).map(String),
  fc.integer({ min: 0, max: 1000 }).map((value) => `${value}.5`),
  fc.constantFrom("", "NaN", "Infinity", "-Infinity", "1e309", "not-a-page"),
);

const malformedControls = fc.record({
  q: text,
  vocabulary: fc.string({ unit: "binary", maxLength: 24 }).map((value) => `invalid:${value}`),
  page: invalidPage,
  page_size: invalidPage,
  score: fc.constantFrom("", "NaN", "Infinity", "-Infinity", "1e309"),
});

describe("job filter URL properties", () => {
  it("preserves representable filters across a URL round trip", () => {
    fc.assert(
      fc.property(filter, (original) => {
        const query = jobFilterToSearchParams(original).toString();
        const url = new URL(`https://hireex.test/jobs?${query}`);

        expect(url.pathname).toBe("/jobs");
        expect(url.hash).toBe("");
        expect(url.searchParams.get("q")).toBe(original.q);
        expect(jobFilterFromUrl(url)).toEqual(original);
      }),
      { seed: 0x48585201, numRuns: 100 },
    );
  });

  it("rejects malformed controls without losing the search text", () => {
    fc.assert(
      fc.property(malformedControls, ({ q, vocabulary, page, page_size, score }) => {
        const query = new URLSearchParams({
          q,
          action: vocabulary,
          work_type: vocabulary,
          archived: vocabulary,
          sort: vocabulary,
          direction: vocabulary,
          page,
          page_size,
          min_score: score,
          max_score: score,
          unknown_filter: vocabulary,
        });
        const parsed = jobFilterFromUrl(`https://hireex.test/jobs?${query}`);

        // Invalid paging returns to the omitted defaults, invalid enums and
        // non-finite scores are discarded, and an invalid sort uses the default.
        expect(parsed).toEqual({ q, sort: DEFAULT_JOB_SORT });
        expect(jobFilterToSearchParams(parsed).toString()).toBe(
          new URLSearchParams({ q }).toString(),
        );
      }),
      { seed: 0x48585202, numRuns: 100 },
    );
  });
});
