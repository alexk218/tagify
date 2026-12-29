import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import TagSelector from "../TagSelector";
import { TagCategory } from "@/types/tagData";

const categories: TagCategory[] = [
  {
    id: "genre",
    name: "Genre",
    subcategories: [{ id: "pop", name: "Pop", tags: [{ id: "dancepop", name: "dance pop" }, { id: "bubblegum", name: "Bubblegum Bass" }] }],
  },
  {
    id: "mood",
    name: "Mood",
    subcategories: [],
    tags: [
      { id: "playful", name: "Playful" },
      { id: "love-a", name: "Love" },
    ],
  },
  { id: "theme", name: "Theme", subcategories: [], tags: [{ id: "love-b", name: "love" }] },
];

function renderSelector(overrides: Partial<React.ComponentProps<typeof TagSelector>> = {}) {
  const onToggleTag = vi.fn();
  const onAddTags = vi.fn();
  const onCreateTags = vi.fn(async (names: string[]) => names.map((name) => `new-${name}`));
  render(
    <TagSelector
      categories={categories}
      customAccentsById={{}}
      trackTagIds={["playful"]}
      onToggleTag={onToggleTag}
      onAddTags={onAddTags}
      onCreateTags={onCreateTags}
      onOpenTagManager={vi.fn()}
      targetType="album"
      isMultiTagging={false}
      isLockedTrack={false}
      {...overrides}
    />,
  );
  return { onToggleTag, onAddTags, onCreateTags, input: screen.getByRole("textbox", { name: /paste a list/i }) as HTMLInputElement };
}

function paste(input: HTMLInputElement, text: string) {
  input.focus();
  fireEvent.paste(input, { clipboardData: { getData: () => text } });
}

describe("TagSelector pasted lists", () => {
  beforeEach(() => window.localStorage.clear());

  it("adds every found tag in one step and clears the search", async () => {
    const { onAddTags, onToggleTag, input } = renderSelector();
    await userEvent.type(input, "Dance-Pop, bubblegum bass, PLAYFUL, surreal");

    expect(screen.getByText(/2 tags to add · 1 already on this album · 1 not in your tags/)).toBeTruthy();
    expect(screen.getByText("surreal")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Add 2 tags" }));

    expect(onAddTags).toHaveBeenCalledWith(["dancepop", "bubblegum"]);
    expect(onToggleTag).not.toHaveBeenCalled();
    expect(input.value).toBe("");
  });

  it("keeps lines apart when a copied block is pasted", async () => {
    const { input } = renderSelector();
    paste(input, "Genres\tBubblegum Bass\nDance-Pop\nDescriptors\tplayful");
    expect(input.value).toBe("Genres\tBubblegum Bass, Dance-Pop, Descriptors\tplayful");
    expect(await screen.findByRole("button", { name: "Add 2 tags" })).toBeTruthy();
  });

  it("leaves out a tag the person clicks, and adds a chosen one on Enter", async () => {
    const { onAddTags, input } = renderSelector();
    await userEvent.type(input, "dance pop, bubblegum bass, love");
    await userEvent.click(screen.getByRole("button", { name: "dance pop", pressed: true }));
    expect(screen.getByRole("heading", { name: "Which “love”?" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /^love · Theme/ }));

    await userEvent.type(input, "{Enter}");
    expect(onAddTags).toHaveBeenCalledWith(["bubblegum", "love-b"]);
  });

  it("creates the missing tags in the chosen folder only when asked", async () => {
    const { onAddTags, onCreateTags, input } = renderSelector();
    await userEvent.type(input, "dance pop, surreal, romantic");
    expect(screen.getByRole("button", { name: "Add 1 tag" })).toBeTruthy();

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Folder for new tags" }), "mood");
    await act(async () => {
      await userEvent.click(screen.getByRole("button", { name: "Add 3 tags" }));
    });

    expect(onCreateTags).toHaveBeenCalledWith(["surreal", "romantic"], "mood");
    expect(onAddTags).toHaveBeenCalledWith(["dancepop", "new-surreal", "new-romantic"]);
  });

  it("remembers the tag chosen for a term once the list is added", async () => {
    const onSavePastedTerms = vi.fn(async () => {});
    const { onAddTags, input } = renderSelector({ onSavePastedTerms });
    await userEvent.type(input, "bubblegum bass, love");
    expect(screen.getByRole("heading", { name: "Which “love”?" })).toBeTruthy();
    expect(screen.getByText("Tagify remembers what you choose for your next paste.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /^love · Theme/ }));
    await userEvent.click(screen.getByRole("button", { name: "Add 2 tags" }));

    expect(onAddTags).toHaveBeenCalledWith(["bubblegum", "love-b"]);
    expect(onSavePastedTerms).toHaveBeenCalledWith({ remember: [{ term: "love", tagId: "love-b" }] });
  });

  it("doesn't remember choices when the list is cancelled", async () => {
    const onSavePastedTerms = vi.fn(async () => {});
    const { input } = renderSelector({ onSavePastedTerms });
    await userEvent.type(input, "bubblegum bass, love");
    await userEvent.click(screen.getByRole("button", { name: /^love · Theme/ }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onSavePastedTerms).not.toHaveBeenCalled();
  });

  it("finds a remembered term, and asks again once it is forgotten", async () => {
    const onSavePastedTerms = vi.fn(async () => {});
    const { onAddTags, input } = renderSelector({
      onSavePastedTerms,
      rememberedPastedTerms: new Map([["love", "love-b"], ["glitter", "deleted-tag"]]),
    });
    await userEvent.type(input, "love, glitter");
    expect(screen.getByRole("heading", { name: "Matched from your earlier choices" })).toBeTruthy();
    expect(screen.getByText(/“love” → love/)).toBeTruthy();
    expect(screen.getByText(/1 tag to add · 1 not in your tags/)).toBeTruthy();

    await act(async () => {
      await userEvent.click(screen.getByRole("button", { name: "Forget “love” → love" }));
    });
    expect(onSavePastedTerms).toHaveBeenCalledWith({ forget: ["love"] });
    expect(screen.queryByRole("heading", { name: "Matched from your earlier choices" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Which “love”?" })).toBeTruthy();
    expect(onAddTags).not.toHaveBeenCalled();
  });

  it("keeps a remembered term when forgetting it fails", async () => {
    const onSavePastedTerms = vi.fn(async () => {
      throw new Error("disk full");
    });
    const { input } = renderSelector({ onSavePastedTerms, rememberedPastedTerms: new Map([["love", "love-b"]]) });
    await userEvent.type(input, "love, playful");
    await act(async () => {
      await userEvent.click(screen.getByRole("button", { name: "Forget “love” → love" }));
    });
    expect(screen.getByRole("alert").textContent).toBe("Tagify couldn't forget your choice for “love”. Please try again.");
    expect(screen.getByText(/“love” → love/)).toBeTruthy();
  });

  it("still searches normally for one tag, or a tag whose name has a comma", async () => {
    const { input } = renderSelector({
      categories: [...categories, { id: "x", name: "Extra", subcategories: [], tags: [{ id: "odd", name: "slow, sad" }] }],
    });
    await userEvent.type(input, "slow, sad");
    expect(screen.queryByRole("region", { name: "Pasted tags" })).toBeNull();
  });

  it("searches as before where the page can't add a list", async () => {
    render(
      <TagSelector categories={categories} customAccentsById={{}} trackTagIds={[]} onToggleTag={vi.fn()}
        onOpenTagManager={vi.fn()} isMultiTagging={false} isLockedTrack={false} />,
    );
    const input = screen.getByRole("textbox", { name: "Search tags" });
    await userEvent.type(input, "dance pop, playful");
    expect(screen.queryByRole("region", { name: "Pasted tags" })).toBeNull();
  });
});
