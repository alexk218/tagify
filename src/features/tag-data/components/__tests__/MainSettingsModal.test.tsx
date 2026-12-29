import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MainSettingsModal from "../MainSettingsModal";

function renderSettings() {
  return render(
    <MainSettingsModal
      onClose={vi.fn()}
      showOptionalButtons
      onToggleOptionalButtons={vi.fn()}
      showPhoneButton
      onTogglePhoneButton={vi.fn()}
    />,
  );
}

describe("MainSettingsModal display settings", () => {
  beforeEach(() => {
    localStorage.setItem(
      "tagify:extensionSettings",
      JSON.stringify({
        enableTracklistEnhancer: true,
        enablePlaybarEnhancer: true,
        tracklistDisplayMode: "combined",
        playbarDisplayMode: "combined",
      }),
    );
  });

  it("uses the display dropdowns as the only tracklist and playbar controls", async () => {
    renderSettings();

    expect(
      await screen.findByLabelText("Tagify Column Display"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Playbar Display")).toBeInTheDocument();
    expect(screen.queryByText("Tracklist Enhancer")).not.toBeInTheDocument();
    expect(screen.queryByText("Playbar Enhancer")).not.toBeInTheDocument();
  });

  it("keeps legacy enable flags coherent when a display mode changes", async () => {
    renderSettings();
    const tracklistDisplay = await screen.findByLabelText(
      "Tagify Column Display",
    );

    fireEvent.change(tracklistDisplay, { target: { value: "disabled" } });
    expect(
      JSON.parse(localStorage.getItem("tagify:extensionSettings") || "{}"),
    ).toMatchObject({
      enableTracklistEnhancer: false,
      tracklistDisplayMode: "disabled",
    });

    fireEvent.change(tracklistDisplay, { target: { value: "energy" } });
    expect(
      JSON.parse(localStorage.getItem("tagify:extensionSettings") || "{}"),
    ).toMatchObject({
      enableTracklistEnhancer: true,
      tracklistDisplayMode: "energy",
    });
  });

  it("migrates legacy disabled toggles to the disabled display mode", async () => {
    localStorage.setItem(
      "tagify:extensionSettings",
      JSON.stringify({
        enableTracklistEnhancer: false,
        enablePlaybarEnhancer: false,
      }),
    );

    renderSettings();

    expect(await screen.findByLabelText("Tagify Column Display")).toHaveValue(
      "disabled",
    );
    expect(screen.getByLabelText("Playbar Display")).toHaveValue("disabled");
  });
});

describe("MainSettingsModal reset", () => {
  it("says what Reset clears and what stays", async () => {
    renderSettings();
    expect(await screen.findByText(
      "Restore default categories and clear tagged tracks, albums/playlists, artists, and smart playlists. Your private notes, settings and Community details stay.",
    )).toBeInTheDocument();
  });
});

describe("MainSettingsModal when changes can't be saved", () => {
  it("explains that saving is paused and offers a retry in plain words", async () => {
    localStorage.setItem("tagify:fallbackMode", JSON.stringify({ active: true, reason: "VersionError", failedAt: 1, retryCount: 1 }));
    const onRetryMigration = vi.fn().mockResolvedValue({ success: true, fallbackMode: false });
    render(
      <MainSettingsModal
        onClose={vi.fn()}
        showOptionalButtons
        onToggleOptionalButtons={vi.fn()}
        showPhoneButton
        onTogglePhoneButton={vi.fn()}
        onRetryMigration={onRetryMigration}
      />,
    );

    expect(await screen.findByText("Saving is paused")).toBeVisible();
    expect(screen.queryByText(/IndexedDB|upgrade/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await vi.waitFor(() => expect(Spicetify.showNotification).toHaveBeenCalledWith("Your library is open again. Changes will save.", false));
    expect(onRetryMigration).toHaveBeenCalledTimes(1);
  });
});

describe("MainSettingsModal private notes switch", () => {
  it("is on by default and remembers turning private notes off", async () => {
    localStorage.removeItem("tagify:private-notes:shown");
    renderSettings();
    const toggle = await screen.findByLabelText("Show private notes");
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(localStorage.getItem("tagify:private-notes:shown")).toBe("false");
  });
});

describe("MainSettingsModal To Tag switch", () => {
  it("starts off with an empty list and remembers turning To Tag on and off", async () => {
    localStorage.removeItem("tagify:toTagEnabled");
    localStorage.removeItem("tagify:toTagList");
    renderSettings();
    const toggle = await screen.findByLabelText("Show the To Tag list");
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(localStorage.getItem("tagify:toTagEnabled")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(localStorage.getItem("tagify:toTagEnabled")).toBe("false");
  });

  it("is on for someone who already has songs on the list", async () => {
    localStorage.removeItem("tagify:toTagEnabled");
    localStorage.setItem("tagify:toTagList", JSON.stringify([{ uri: "spotify:track:a", name: "A", addedAt: 1 }]));
    renderSettings();
    expect(await screen.findByLabelText("Show the To Tag list")).toBeChecked();
    localStorage.removeItem("tagify:toTagList");
  });
});

it("the Keyboard Shortcuts switch has a name a screen reader can say, like every other switch", async () => {
  renderSettings();
  const toggle = await screen.findByRole("checkbox", { name: "Enable keyboard shortcuts" });
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  expect(toggle).not.toBeChecked();
  for (const control of screen.getAllByRole("checkbox")) expect(control).toHaveAccessibleName();
  localStorage.removeItem("tagify:keyboardShortcutSettings");
});
