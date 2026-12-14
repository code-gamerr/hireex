import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SettingsLocalRegistry, type RegistryDraft } from "@/components/local-registry";
import { decodeRegistry, REGISTRY_FORMAT, REGISTRY_MAX_BYTES, registryPlan, registryProvider, type RegistryEntry } from "@/lib/local-registry";
import copy from "@/messages/lanes/local-registry.json";

const juniper: RegistryEntry = {
  name: "Fictional Juniper", provider: "greenhouse", region: "us", board: "fictional-juniper", kind: "candidate",
};
const maple: RegistryEntry = { ...juniper, name: "Fictional Maple", board: "fictional-maple" };

function documentFor(entries: object[]) {
  return { format: REGISTRY_FORMAT, entries };
}

function fixture(entries: object[]) {
  return new File([JSON.stringify(documentFor(entries))], "fictional-registry.json", { type: "application/json" });
}

function decode(value: unknown) {
  return decodeRegistry(new TextEncoder().encode(JSON.stringify(value)).buffer);
}

function draft(overrides: Partial<RegistryDraft> = {}): RegistryDraft {
  return { boards: {}, accepts: () => true, disabled: false, hasStagedBoards: false, stage: vi.fn(), ...overrides };
}

function status(response: () => Promise<Response> = async () => new Response(null, { status: 404 })) {
  const fetch = vi.fn(response);
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("local registry format", () => {
  it("requires exact keys, recognized kinds, bounded UTF-16 fields and valid UTF-8", () => {
    expect(decode(documentFor([juniper]))).toEqual([juniper]);
    for (const bad of [
      { ...documentFor([juniper]), extra: true },
      { format: "hireex-pack/0", entries: [] },
      ...[
        { url: "https://fictional.invalid" }, { name: " \t" }, { name: "a\u0085b" }, { name: "a\u202eb" },
        { name: "<b>Fictional</b>" }, { name: "https://fictional.invalid" }, { board: "data:text/html,fixture" },
        { name: "🚀".repeat(121) }, { provider: "p".repeat(65) }, { region: "r".repeat(49) },
        { board: "x".repeat(257) }, { kind: "unsupported" }, { board: 3 },
      ].map((change) => documentFor([{ ...juniper, ...change }])),
    ]) expect(() => decode(bad)).toThrow();
    expect(() => decodeRegistry(new Uint8Array([0xc3, 0x28]).buffer)).toThrow();
    expect(() => decodeRegistry(new ArrayBuffer(REGISTRY_MAX_BYTES + 1))).toThrow();
    expect(decode(documentFor([{ ...juniper, name: "🚀".repeat(120) }]))).toHaveLength(1);
    expect(decode(documentFor([{ ...juniper, name: "fictional.invalid" }]))).toHaveLength(1);
    expect(() => decode(documentFor(Array.from({ length: 100_001 }, () => juniper)))).toThrow();
  });

  it("applies exact routes, native identifiers and exact board deduplication", () => {
    const routes = { greenhouse: "us", lever: "us", smartrecruiters: "default", workable: "default", rippling: "default" };
    for (const [provider, region] of Object.entries(routes)) {
      expect(registryProvider({ ...juniper, provider, region })).toBe(provider);
      expect(registryProvider({ ...juniper, provider, region: "eu" })).toBeNull();
      expect(registryProvider({ ...juniper, provider, region, board: "bad.board" })).toBeNull();
    }
    expect(registryProvider({ ...juniper, provider: "Greenhouse" })).toBeNull();
    expect(registryProvider({ ...juniper, provider: "ashby" })).toBeNull();
    expect(registryProvider({ ...juniper, kind: "reference" })).toBeNull();
    expect(registryPlan([juniper], {}, () => false)).toEqual({ status: "unavailable" });
    const boards = { greenhouse: ["fictional-juniper", "manual"] };
    const variant = { ...maple, board: "Fictional-Maple" };
    expect(registryPlan([juniper, maple, variant, variant], boards, () => true)).toEqual({
      status: "ready", additions: { greenhouse: [maple.board, variant.board] },
    });
    expect(boards).toEqual({ greenhouse: ["fictional-juniper", "manual"] });
  });
});

describe("local registry browser", () => {
  it.each(["en", "ru", "he"] as const)("shows exact selections even after a no-match search in %s", async (locale) => {
    const fetch = status();
    const user = userEvent.setup();
    const options = draft();
    const c = copy[locale];
    render(<SettingsLocalRegistry locale={locale} draft={options} signedPack={null} />);
    await user.upload(await screen.findByLabelText(c.file), fixture([juniper, juniper]));
    await user.click((await screen.findAllByRole("checkbox"))[0]);
    await user.type(screen.getByRole("searchbox"), "absent");
    expect(await screen.findByText(c.noResults)).toBeVisible();
    const button = screen.getByRole("button", { name: c.stage.replace("{count}", "1") });
    expect(button).toHaveAccessibleDescription(c.selected + " greenhouse/fictional-juniper");
    expect(screen.getByText("greenhouse/fictional-juniper")).toHaveAttribute("dir", "ltr");
    await user.click(screen.getByRole("button", { name: c.clear }));
    expect(button).toBeDisabled();
    expect(options.stage).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps file controls absent while pending or when the workspace mode is unknown", async () => {
    let resolve!: (answer: Response) => void;
    const fetch = status(() => new Promise((done) => { resolve = done; }));
    render(<SettingsLocalRegistry locale="en" draft={draft()} signedPack={<input type="file" aria-label="Signed pack" />} />);
    expect(screen.getByText(copy.en.checking)).toBeVisible();
    expect(screen.queryByLabelText(copy.en.file)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Signed pack")).not.toBeInTheDocument();
    await act(async () => { resolve(new Response('{}', { status: 200 })); });
    expect(await screen.findByText(copy.en.unknown)).toBeVisible();
    expect(screen.queryByLabelText(copy.en.file)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Signed pack")).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  for (const locale of ["en", "ru", "he"] as const) {
    it(`only browses fictional examples in confirmed demo (${locale})`, async () => {
      const fetch = status(async () => new Response('{"available":true}'));
      const options = draft();
      const user = userEvent.setup();
      render(<SettingsLocalRegistry locale={locale} draft={options} signedPack={<input type="file" aria-label="Signed pack" />} />);
      expect(await screen.findByText(copy[locale].demo)).toBeVisible();
      const panel = screen.getByRole("group", { name: copy[locale].title });
      expect(panel.querySelector('input[type="file"]')).toBeNull();
      expect(screen.queryByLabelText("Signed pack")).not.toBeInTheDocument();
      expect(within(panel).queryByRole("checkbox")).not.toBeInTheDocument();
      await user.type(within(panel).getByRole("searchbox", { name: copy[locale].search }), "maple");
      expect(await within(panel).findByText("Fictional Maple")).toBeVisible();
      expect(within(panel).queryByText("Fictional Juniper")).not.toBeInTheDocument();
      expect(options.stage).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  }

  it("pages local rows and searches all fields with zero initial selections", async () => {
    const fetch = status();
    const user = userEvent.setup();
    const options = draft();
    render(<SettingsLocalRegistry locale="en" draft={options} signedPack={<button>Separate signed pack</button>} />);
    const input = await screen.findByLabelText(copy.en.file);
    expect(screen.getByRole("button", { name: "Separate signed pack" })).toBeVisible();
    await user.upload(input, fixture(Array.from({ length: 30 }, (_, i) => ({
      ...juniper, name: `Fictional Board ${i + 1}`, board: `synthetic-${i + 1}`,
    }))));
    expect(await screen.findByText("Fictional Board 1", { exact: true })).toBeVisible();
    expect(screen.getAllByRole("checkbox")).toHaveLength(24);
    expect(screen.getByRole("button", { name: "Add to settings draft (0)" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: copy.en.next }));
    expect(screen.getAllByRole("checkbox")).toHaveLength(6);
    const search = screen.getByRole("searchbox");
    for (const [query, count] of [["synthetic-30", 1], ["greenhouse", 24], ["Fictional Board 30", 1]] as const) {
      await user.clear(search);
      await user.type(search, query);
      expect(screen.getAllByRole("checkbox")).toHaveLength(count);
    }
    expect(options.stage).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("searches a full-length reference board without matching another shared prefix", async () => {
    status();
    const user = userEvent.setup();
    const prefix = "a".repeat(253) + "🚀";
    const first = prefix + "X";
    render(<SettingsLocalRegistry locale="en" draft={draft()} signedPack={null} />);
    await user.upload(await screen.findByLabelText(copy.en.file), fixture([
      { ...juniper, name: "Fictional North", board: first, kind: "reference" },
      { ...juniper, name: "Fictional South", board: prefix + "Y", kind: "reference" },
    ]));
    expect(await screen.findByText("Fictional South")).toBeVisible();
    const search = screen.getByRole("searchbox");
    await user.click(search);
    await user.paste(first);
    expect(search).toHaveValue(first);
    expect(screen.getByText("Fictional North")).toBeVisible();
    expect(screen.queryByText("Fictional South")).not.toBeInTheDocument();
  });

  it("blocks 19 + 2, allows one explicit pick and treats wrong routes as browse only", async () => {
    status();
    const user = userEvent.setup();
    const options = draft({ boards: { greenhouse: Array.from({ length: 19 }, (_, i) => `synthetic-${i}`) } });
    const view = render(<SettingsLocalRegistry locale="en" draft={options} signedPack={null} />);
    await user.upload(await screen.findByLabelText(copy.en.file), fixture([juniper, maple, {
      ...juniper, name: "Fictional Regional", region: "eu",
    }]));
    const first = await screen.findByRole("checkbox", { name: /Fictional Juniper/ });
    const second = screen.getByRole("checkbox", { name: /Fictional Maple/ });
    expect(screen.queryByRole("checkbox", { name: /Fictional Regional/ })).not.toBeInTheDocument();
    await user.click(first);
    await user.click(second);
    expect(screen.getByRole("alert")).toHaveTextContent(copy.en.capacity);
    expect(screen.getByRole("button", { name: "Add to settings draft (2)" })).toBeDisabled();
    await user.click(second);
    await user.click(screen.getByRole("button", { name: "Add to settings draft (1)" }));
    expect(options.stage).toHaveBeenCalledExactlyOnceWith([juniper]);
    expect(screen.queryByText(copy.en.staged)).not.toBeInTheDocument();
    view.rerender(<SettingsLocalRegistry locale="en" draft={{ ...options, hasStagedBoards: true }} signedPack={null} />);
    expect(screen.getByText(copy.en.staged)).toBeVisible();
  });

  it("clears an exact selection when the draft reaches capacity and keeps it unselected after Revert", async () => {
    const fetch = status();
    const user = userEvent.setup();
    const lever = { ...juniper, name: "Fictional Lever", provider: "lever" };
    const baseline = Array.from({ length: 19 }, (_, i) => `synthetic-${i}`);
    const options = draft({ boards: { greenhouse: baseline } });
    const view = render(<SettingsLocalRegistry locale="en" draft={options} signedPack={null} />);
    await user.upload(await screen.findByLabelText(copy.en.file), fixture([juniper, lever]));
    const panel = within(screen.getByRole("group", { name: copy.en.title }));
    const stageButton = (count: number) => panel.getByRole("button", {
      name: copy.en.stage.replace("{count}", String(count)),
    });
    await user.click(await panel.findByRole("checkbox", { name: /Fictional Juniper/ }));
    await user.click(panel.getByRole("checkbox", { name: /Fictional Lever/ }));
    expect(stageButton(2)).toBeEnabled();

    view.rerender(<SettingsLocalRegistry locale="en" draft={{
      ...options, boards: { greenhouse: [...baseline, juniper.board] },
    }} signedPack={null} />);
    expect(panel.queryByRole("checkbox", { name: /Fictional Juniper/ })).not.toBeInTheDocument();
    expect(panel.getByText(copy.en.existing)).toBeVisible();
    expect(panel.getByRole("checkbox", { name: /Fictional Lever/ })).toBeChecked();
    expect(stageButton(1)).toBeEnabled();

    view.rerender(<SettingsLocalRegistry locale="en" draft={options} signedPack={null} />);
    expect(panel.getByRole("checkbox", { name: /Fictional Juniper/ })).not.toBeChecked();
    await user.click(stageButton(1));
    expect(options.stage).toHaveBeenCalledExactlyOnceWith([lever]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("discards a pending reader, selection and invalid replacement without uploading", async () => {
    const fetch = status();
    const user = userEvent.setup();
    const pending: FileReader[] = [];
    const spy = vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementationOnce(function (this: FileReader) { pending.push(this); });
    const abort = vi.spyOn(FileReader.prototype, "abort");
    const options = draft();
    render(<SettingsLocalRegistry locale="en" draft={options} signedPack={null} />);
    const input = await screen.findByLabelText(copy.en.file);
    await user.upload(input, fixture([juniper]));
    expect(screen.getByText(copy.en.loading)).toBeVisible();
    await user.click(screen.getByRole("button", { name: copy.en.disconnect }));
    expect(abort).toHaveBeenCalledTimes(1);
    act(() => pending[0].dispatchEvent(new ProgressEvent("load")));
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    spy.mockRestore();
    await user.upload(input, fixture([juniper]));
    await user.click(await screen.findByRole("checkbox", { name: /Fictional Juniper/ }));
    await user.click(screen.getByRole("button", { name: copy.en.disconnect }));
    await user.upload(input, fixture([juniper]));
    expect(await screen.findByRole("checkbox", { name: /Fictional Juniper/ })).not.toBeChecked();
    await user.upload(input, fixture([{ ...juniper, extra: "rejected" }]));
    expect(await screen.findByRole("alert")).toHaveTextContent(copy.en.invalid);
    expect(screen.queryByText(juniper.name)).not.toBeInTheDocument();
    expect(options.stage).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
