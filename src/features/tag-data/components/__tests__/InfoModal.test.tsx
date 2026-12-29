import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import InfoModal from "../InfoModal";

describe("InfoModal", () => {
  it("summarizes Tagify 3.4.4 and keeps prior releases available", async () => {
    render(<InfoModal initialSection="whats-new" onClose={vi.fn()} />);

    expect(screen.getByRole("link", { name: "What's new in Tagify 3.4.4" })).toHaveAttribute("href", "https://github.com/alexk218/tagify/releases/tag/v3.4.4");
    for (const name of ["No more double songs", "Paste a list of tags", "Safer backups", "More starter tags", "Less CPU and battery"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByText("What's New in Tagify 3.4.3", { selector: "span" }));
    expect(screen.getByRole("link", { name: "What's new in Tagify 3.4.3" })).toHaveAttribute("href", "https://github.com/alexk218/tagify/releases/tag/v3.4.3");
    expect(screen.getByRole("link", { name: "What's new in Tagify 3.4.2" })).toHaveAttribute("href", "https://github.com/alexk218/tagify/releases/tag/v3.4.2");
    for (const name of ["One place for others' songs", "Filters there too", "Tags in more than one group", "Faster on big libraries"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByText("What's New in Tagify 3.4.1", { selector: "span" }));
    expect(screen.getByRole("link", { name: "What's new in Tagify 3.4.1" })).toHaveAttribute("href", "https://github.com/alexk218/tagify/releases/tag/v3.4.1");
    expect(screen.getByRole("heading", { name: "To Tag list" })).toBeInTheDocument();
    fireEvent.click(screen.getByText("What's New in Tagify 3.4.0", { selector: "span" }));
    expect(screen.getByRole("link", { name: "What's new in Tagify 3.4.0" })).toHaveAttribute("href", "https://github.com/alexk218/tagify/releases/tag/v3.4.0");
    for (const name of ["Tagged by others", "Album covers in your track list", "Smart Playlists with Community", "Tag Manager and more"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    expect(screen.getByText("one list with Community when you're connected.")).toBeInTheDocument();
    fireEvent.click(screen.getByText("What's New in Tagify 3.3.5", { selector: "span" }));
    expect(screen.getByRole("link", { name: "What's new in Tagify 3.3.5" })).toHaveAttribute("href", "https://github.com/alexk218/tagify/releases/tag/v3.3.5");
    for (const name of ["Length and Released filters", "Same filters on Community", "Faster Smart Playlists"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    expect(screen.getByText("filter songs and Smart Playlists by length and release year.")).toBeInTheDocument();
    fireEvent.click(screen.getByText("What's New in Tagify 3.3.4", { selector: "span" }));
    expect(screen.getByRole("link", { name: "What's new in Tagify 3.3.4" })).toHaveAttribute("href", "https://github.com/alexk218/tagify/releases/tag/v3.3.4");
    for (const name of ["Taste packs", "Members already tagged", "Fresher starter tags", "Safer Community reconnect"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    expect(screen.getByText('pick tags that fit your music, in "Tag your first song" or Tag Manager.')).toBeInTheDocument();
    expect(screen.getByText("approve reconnecting on Community with a code.")).toBeInTheDocument();
    fireEvent.click(screen.getByText("What's New in Tagify 3.3.3", { selector: "span" }));
    expect(screen.getByRole("link", { name: "What's new in Tagify 3.3.3" })).toHaveAttribute("href", "https://github.com/alexk218/tagify/releases/tag/v3.3.3");
    for (const name of ["Community tags in Now Playing", "Pick your playlists", "Smart Playlists fixes"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByText("What's New in Tagify 3.3.2", { selector: "span" }));
    expect(screen.getByRole("link", { name: "What's new in Tagify 3.3.2" })).toHaveAttribute("href", "https://github.com/alexk218/tagify/releases/tag/v3.3.2");
    expect(screen.getByText("Community <-> Spotify on steroids")).toBeInTheDocument();
    for (const name of ["Send your Spotify library", "Save songs from Community", "Play in your Spotify", "Artist names are back"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByText("What's New in Tagify 3.3.1", { selector: "span" }));
    expect(screen.getByRole("link", { name: "What's new in Tagify 3.3.1" })).toHaveAttribute("href", "https://github.com/alexk218/tagify/releases/tag/v3.3.1");
    for (const name of ["Albums load again", "Private playlists", "Shared Smart Playlists"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByText("What's New in Tagify 3.3.0", { selector: "span" }));
    expect(screen.getByRole("link", { name: "What's new in Tagify 3.3.0" })).toHaveAttribute("href", "https://github.com/alexk218/tagify/releases/tag/v3.3.0");
    expect(screen.getByRole("link", { name: "Tagify Community" })).toHaveAttribute("href", "https://tagify.fm");
    for (const name of ["Tag names other people use", "Share your tags from Sync", "Every Community tag", "Lighter sync"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    expect(screen.getByText(/tag search now only finds your existing tags/i)).toBeInTheDocument();
    fireEvent.click(screen.getByText("What's New in Tagify 3.2.0", { selector: "span" }));
    expect(screen.getByRole("link", { name: "What's New in Tagify 3.2.0" })).toHaveAttribute("href", "https://github.com/alexk218/tagify/releases/tag/v3.2.0");
    expect(screen.getByRole("heading", { name: "See the music behind your stats" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Your tags follow matching releases" })).toBeInTheDocument();
    fireEvent.click(screen.getByText("What's New in Tagify 3.1.0", { selector: "span" }));
    expect(screen.getByRole("link", { name: "What's New in Tagify 3.1.0" })).toHaveAttribute("href", "https://github.com/alexk218/tagify/releases/tag/v3.1.0");
    expect(screen.getByRole("heading", { name: "Private notes" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Undo / redo" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Matching songs" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "New Mac installer" })).toBeInTheDocument();
    fireEvent.click(screen.getByText("What's New in Tagify 3.0.0", { selector: "span" }));

    const communityHeading = await screen.findByRole("heading", {
      name: "Tagify Community",
    });
    const mobileTaggingHeading = screen.getByRole("heading", {
      name: "Tag Songs from Your Phone",
    });
    expect(
      communityHeading.compareDocumentPosition(mobileTaggingHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /visit tagify community/i }),
    ).toHaveAttribute("href", "https://tagify.fm");
    expect(
      screen.getByText(/if Spotify ever clears your Tagify data/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/restore your tags, ratings, Smart Playlists, and settings/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/you never have to start over/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/see community perspectives on tracks you already tagged/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/compare your organization with tags shared by other listeners/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/open manage tags and choose community/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/import tags other people have applied to their tracks/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/share your tags and explore public profiles/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/choosing what stays private/i)).toBeInTheDocument();
    expect(
      screen.getByRole("img", {
        name: /community perspectives showing another listener's public tags/i,
      }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: /view the community perspectives example at full size/i,
      }),
    );
    expect(
      screen.getByRole("dialog", { name: /community perspectives example/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: /enlarged community perspectives example/i }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /close enlarged screenshot/i }),
    );
    expect(
      screen.queryByRole("dialog", { name: /community perspectives example/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/add a song to an active smart playlist from spotify on your phone/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/tells you exactly what changed/i)).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Find Tags from Other Users" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Share Tags That Look Like Yours" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/music taxonomies/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/native workspace/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/exact taxonomy revision/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/safe local forks/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/private by default/i)).not.toBeInTheDocument();
    expect(screen.getByText("What's New in Tagify 2.5.0")).toBeInTheDocument();
  });

  it("offers the installer without linking to the source code", () => {
    render(<InfoModal initialSection="installer" onClose={vi.fn()} />);

    expect(screen.getByRole("link", { name: "Download Installer" })).toBeInTheDocument();
    expect(screen.queryByText(/source code/i)).not.toBeInTheDocument();
  });
});
