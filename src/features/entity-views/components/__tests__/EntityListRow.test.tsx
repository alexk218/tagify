import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EntityListRow } from "../EntityListRow";

function renderRow(imageUrl: string | null) {
  return render(
    <ul>
      <EntityListRow
        kind="album"
        entityUri="spotify:album:a"
        entityLabel="Album"
        name="Night Drive"
        imageUrl={imageUrl}
        isActive={false}
        openTitle="Open album in Spotify"
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        meta={[]}
        rating={0}
        energy={0}
        tags={[]}
        trackTags={[]}
        canFilterByTrackTags={false}
        customAccentsById={{}}
        activeTagFilters={[]}
        excludedTagFilters={[]}
        onToggleTag={vi.fn()}
      />
    </ul>,
  );
}

describe("EntityListRow cover", () => {
  it("shows the same cover, loaded only when it comes near the screen", () => {
    renderRow("https://i.scdn.co/image/night-drive");
    const cover = screen.getByRole("img", { name: "Night Drive cover" });
    expect(cover).toHaveAttribute("src", "https://i.scdn.co/image/night-drive");
    // A list of thousands of albums no longer downloads and decodes every cover when it opens.
    expect(cover).toHaveAttribute("loading", "lazy");
    expect(cover).toHaveAttribute("decoding", "async");
  });

  it("keeps the placeholder when there is no cover", () => {
    renderRow(null);
    expect(screen.queryByRole("img", { name: "Night Drive cover" })).toBeNull();
    expect(screen.getByText("♪")).toBeInTheDocument();
  });
});
