import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { CompanyPack } from "@/components/company-pack";
import { getDemoStatus } from "@/lib/demo-client";
import copy from "@/messages/lanes/company-pack.json";

vi.mock("@/lib/demo-client", () => ({ getDemoStatus: vi.fn(async () => false) }));

const preview = {
  fingerprint: "a".repeat(64),
  preview: {
    publisher: "b".repeat(64), limit: 20, skipped: 0,
    sources: {
      greenhouse: { enabled: false, retained: [], remaining: 20 },
      lever: { enabled: false, retained: [], remaining: 20 },
    },
    scope: { region: "Global", role_family: "Testing", language: "en" },
    boards: [{ adapter: "greenhouse", slug: "test-one" }, { adapter: "lever", slug: "test-two" }],
  },
};

function example() {
  const body = JSON.stringify({ format: "hireex-pack/0", signature: "example", entries: [{ kind: "source" }] });
  const file = new File([body], "pack.json", { type: "application/json" });
  Object.defineProperty(file, "text", { value: async () => body });
  return file;
}

afterEach(() => vi.unstubAllGlobals());

it.each(["en", "ru", "he"] as const)("previews only on request and imports only checked boards in %s", async (locale) => {
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(Response.json({ added: 1, already_present: 0, over_limit: 0 }));
  vi.stubGlobal("fetch", fetchMock);
  const user = userEvent.setup();
  const reload = vi.fn().mockResolvedValue(undefined);
  const c = copy[locale];
  render(<CompanyPack locale={locale} disabled={false} reload={reload} />);
  expect(screen.getByLabelText(c.file)).toHaveAccessibleDescription(c.hint);
  expect(screen.getByRole("button", { name: c.review })).toHaveAccessibleDescription(c.hint);
  const selectedFile = example();
  await user.upload(screen.getByLabelText(c.file), selectedFile);
  expect(fetchMock).not.toHaveBeenCalled();
  await user.click(screen.getByText(c.review));
  expect(await screen.findByText(preview.preview.publisher)).toBeVisible();
  await waitFor(() => expect(screen.getByRole("status")).toHaveFocus());
  await user.tab();
  expect(screen.getByLabelText("greenhouse/test-one")).toHaveFocus();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][1].body).toBe(selectedFile);
  expect(screen.getByText(c.add + " (0)")).toBeDisabled();
  await user.click(screen.getByLabelText("lever/test-two"));
  const confirm = screen.getByText(c.add + " (1)");
  expect(confirm).toBeDisabled();
  await user.click(screen.getByLabelText(c.trust));
  await user.click(confirm);
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[0][0]).toBe("/api/settings/company-pack/preview");
  const [url, init] = fetchMock.mock.calls[1];
  expect(url).toBe("/api/settings/company-pack/import");
  expect(init.headers.get("X-Hireex-Preview")).toBe(preview.fingerprint);
  expect(init.headers.get("X-Hireex-Publisher")).toBe(preview.preview.publisher);
  expect(init.headers.get("X-Hireex-Boards")).toBe("1");
  expect(screen.getByRole("status")).toHaveTextContent(c.added + " 1");
});

it("requires a fresh confirmation after cancel or replacement", async () => {
  const fetchMock = vi.fn(async () => Response.json(preview));
  vi.stubGlobal("fetch", fetchMock);
  const user = userEvent.setup();
  render(<CompanyPack locale="en" disabled={false} reload={vi.fn()} />);
  const file = screen.getByLabelText(copy.en.file);
  await user.upload(file, example());
  await user.click(screen.getByText(copy.en.review));
  await user.click(await screen.findByLabelText(copy.en.trust));
  await user.click(screen.getByText(copy.en.cancel));
  expect(screen.queryByLabelText(copy.en.trust)).toBeNull();
  await user.click(screen.getByText(copy.en.review));
  expect(await screen.findByLabelText(copy.en.trust)).not.toBeChecked();
  await user.upload(file, example());
  expect(screen.queryByLabelText(copy.en.trust)).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("does not transfer a file to the demo", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(getDemoStatus).mockResolvedValueOnce(true);
  const user = userEvent.setup();
  render(<CompanyPack locale="en" disabled={false} reload={vi.fn()} />);
  await user.upload(screen.getByLabelText(copy.en.file), example());
  await user.click(screen.getByText(copy.en.review));
  expect(await screen.findByRole("alert")).toHaveTextContent(copy.en.forbidden);
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each(["en", "ru", "he"] as const)("explains an unsupported board region in %s", async (locale) => {
  const fetchMock = vi.fn(async () => Response.json(
    { detail: { reason: "unsupported_board_region" } }, { status: 422 },
  ));
  vi.stubGlobal("fetch", fetchMock);
  const user = userEvent.setup();
  const c = copy[locale];
  render(<CompanyPack locale={locale} disabled={false} reload={vi.fn()} />);
  await user.upload(screen.getByLabelText(c.file), example());
  await user.click(screen.getByText(c.review));
  expect(await screen.findByRole("alert")).toHaveTextContent(c.unsupportedRegion);
  expect(screen.queryByLabelText(c.trust)).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("names retained and rejected boards, blocks excess and confirms reactivation separately", async () => {
  const retained = Array.from({ length: 19 }, (_, i) => "old-" + i);
  const loaded = {
    ...preview, preview: {
      ...preview.preview,
      boards: [...preview.preview.boards, { adapter: "greenhouse", slug: "test-three" }],
      sources: { ...preview.preview.sources, greenhouse: { enabled: false, retained, remaining: 1 } },
    },
  };
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(loaded))
    .mockResolvedValueOnce(Response.json({ added: 1, already_present: 0, over_limit: 0 }));
  vi.stubGlobal("fetch", fetchMock);
  const user = userEvent.setup();
  render(<CompanyPack locale="en" disabled={false} reload={vi.fn()} />);
  await user.upload(screen.getByLabelText(copy.en.file), example());
  await user.click(screen.getByText(copy.en.review));
  await user.click(await screen.findByLabelText("greenhouse/test-one"));
  await user.click(screen.getByLabelText(copy.en.trust));
  expect(screen.getByText(copy.en.restart, { exact: false })).toHaveTextContent(retained.join(", "));
  expect(screen.getByText("Add boards (1)")).toBeDisabled();
  await user.click(screen.getByLabelText(copy.en.allow));
  expect(screen.getByText("Add boards (1)")).toBeEnabled();
  await user.click(screen.getByLabelText("greenhouse/test-three"));
  expect(screen.getByRole("alert")).toHaveTextContent(copy.en.full);
  expect(screen.getByText(copy.en.rejected, { exact: false })).toHaveTextContent("test-one, test-three");
  expect(screen.getByText("Add boards (2)")).toBeDisabled();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await user.click(screen.getByLabelText("greenhouse/test-one"));
  expect(screen.getByLabelText(copy.en.allow)).not.toBeChecked();
  await user.click(screen.getByLabelText(copy.en.allow));
  await user.click(screen.getByText("Add boards (1)"));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(fetchMock.mock.calls[1][1].headers.get("X-Hireex-Reactivate")).toBe("yes");
  expect(fetchMock.mock.calls[1][1].headers.get("X-Hireex-Boards")).toBe("2");
});

it.each(["en", "ru", "he"] as const)("rejects an unsigned local catalog before transfer in %s", async (locale) => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  const user = userEvent.setup();
  const c = copy[locale];
  const body = JSON.stringify({ format: "hireex.local-registry.v1", entries: [] });
  const file = new File([body], "local.json", { type: "application/json" });
  Object.defineProperty(file, "text", { value: async () => body });
  render(<CompanyPack locale={locale} disabled={false} reload={vi.fn()} />);
  await user.upload(screen.getByLabelText(c.file), file);
  await user.click(screen.getByText(c.review));
  expect(await screen.findByRole("alert")).toHaveTextContent(c.failed);
  expect(fetchMock).not.toHaveBeenCalled();
});
