import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { PublicJobEvidence } from "@/components/public-job-evidence";
import { employerRegion } from "./fixtures/review-jobs";

it("keeps the bare Remote quote in the audit without reporting a country disagreement", async () => {
  const source = employerRegion.sources[0];
  render(<PublicJobEvidence locale="en" card={{
    ...employerRegion, conflicts: { hiring_region: ["Remote", "US only"] },
    sources: [source, { ...source, quote: "Remote", kind: "listing" }],
  }} />);
  expect(screen.queryByText(/Sources disagree/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByText("US only", { selector: "bdi" }));
  expect(screen.getByText("Remote")).toBeVisible();
});

it("shows the employer's region, the competing quote and its source", async () => {
  const date = "2026-12-10T09:00:00Z";
  render(<PublicJobEvidence locale="en" card={{
    fields: { hiring_region: "US only" }, status: "unknown", last_checked: date,
    conflicts: { hiring_region: ["US only", "Worldwide"] },
    sources: [
      { field: "hiring_region", quote: "US only", source: "https://careers.example.org/role",
        observed_at: date, kind: "employer", fresh: true },
      { field: "hiring_region", quote: "Worldwide", source: "https://board.example.org/job",
        observed_at: date, kind: "syndicated", fresh: true },
    ],
  }} />);
  await userEvent.click(screen.getByText(/Sources disagree/));
  expect(screen.getByText("Worldwide")).toBeVisible();
  expect(screen.getByRole("link", { name: "board.example.org" })).toHaveAttribute("href", "https://board.example.org/job");
});
