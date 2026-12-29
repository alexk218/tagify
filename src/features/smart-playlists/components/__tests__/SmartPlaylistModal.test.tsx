import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import SmartPlaylistModal, {
  SMART_PLAYLIST_MOBILE_TAGGING_INTRO_KEY,
} from "@/features/smart-playlists/components/SmartPlaylistModal";
import { SmartPlaylistCriteria } from "@/features/smart-playlists/model/smartPlaylist.types";
import { TagCategory } from "@/types/tagData";
import { spotifyApiService } from "@/services/SpotifyApiService";
import { storageService } from "@/services/storage/StorageService";
import { defaultTagData } from "@/constants/defaultTagData";
import {
  markConfirmedMembershipBaselines,
  clearConfirmedMembershipBaselines,
} from "../../utils/smartPlaylist.storage";
import { spotifyLocalPause } from "@/utils/spotifyRequestFailure";
import React, { act } from "react";
import { IPHONE_APP_URL } from "@/features/phone-app";
import {
  buildTaxonomyFromCategoryTree,
  createLegacyTagIdentityId,
} from "@/utils/tagTaxonomy";

const { history } = vi.hoisted(() => ({
  history: {
    ready: true,
    mobileTaggingIntroSeen: true,
    markSeen: vi.fn(),
  },
}));
vi.mock("@/features/onboarding/hooks/usePromptHistory", () => ({
  usePromptHistory: () => history,
}));

const mockTagCategories: TagCategory[] = [
  {
    id: "genre",
    name: "Genre",
    subcategories: [
      {
        id: "electronic",
        name: "Electronic",
        tags: [
          { id: "house", name: "House", accentId: "blue" },
          { id: "techno", name: "Techno", accentId: null },
        ],
      },
    ],
  },
  {
    id: "mood",
    name: "Mood",
    subcategories: [
      {
        id: "energy",
        name: "Energy",
        tags: [
          { id: "uplifting", name: "Uplifting", accentId: null },
          { id: "chill", name: "Chill", accentId: null },
        ],
      },
    ],
  },
];

const HOUSE_TAG_ID = createLegacyTagIdentityId("genre", "electronic", "house");
const TECHNO_TAG_ID = createLegacyTagIdentityId(
  "genre",
  "electronic",
  "techno",
);
const CHILL_TAG_ID = createLegacyTagIdentityId("mood", "energy", "chill");
const mockTaxonomy = buildTaxonomyFromCategoryTree(mockTagCategories);

const mockSmartPlaylists: SmartPlaylistCriteria[] = [
  {
    playlistId: "playlist1",
    playlistName: "Electronic House Mix",
    isActive: true,
    smartPlaylistTrackUris: ["spotify:track:123", "spotify:track:456"],
    lastSyncAt: Date.now(),
    criteria: {
      includeTagClauses: [
        {
          tagIds: [HOUSE_TAG_ID],
          excludedTagIds: [],
          operator: "OR",
        },
      ],
      clauseConnectors: [],
      ratingFilters: [4, 5],
      energyMinFilter: 6,
      energyMaxFilter: null,
      bpmMinFilter: 120,
      bpmMaxFilter: 130,
    },
    createdAt: 0,
  },
  {
    playlistId: "playlist2",
    playlistName: "Chill Vibes",
    isActive: false,
    smartPlaylistTrackUris: [],
    lastSyncAt: Date.now(),
    criteria: {
      includeTagClauses: [
        {
          tagIds: [CHILL_TAG_ID],
          excludedTagIds: [],
          operator: "OR",
        },
      ],
      clauseConnectors: [],
      ratingFilters: [],
      energyMinFilter: null,
      energyMaxFilter: 5,
      bpmMinFilter: null,
      bpmMaxFilter: null,
    },
    createdAt: 0,
  },
];

describe("SmartPlaylistModal", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearConfirmedMembershipBaselines();
  });
  const mockOnUpdateSmartPlaylists = vi.fn();
  const mockOnEditPlaylist = vi.fn();
  const mockOnSyncPlaylist = vi.fn();
  const mockOnExportSmartPlaylists = vi.fn();
  const mockOnImportSmartPlaylists = vi.fn().mockResolvedValue({
    importedCount: 2,
    relinkedCount: 0,
    unresolvedCount: 0,
    verificationUnavailable: false,
  });
  const mockOnClose = vi.fn();

  beforeEach(() => {
    history.ready = true;
    history.mobileTaggingIntroSeen = true;
    history.markSeen.mockImplementation(() => {
      history.mobileTaggingIntroSeen = true;
    });
    vi.clearAllMocks();
    localStorage.setItem(SMART_PLAYLIST_MOBILE_TAGGING_INTRO_KEY, "seen");

    // Mock playlist metadata sync API used by the modal.
    (global.Spicetify.Platform as any).PlaylistAPI = {
      getMetadata: vi.fn().mockResolvedValue({
        name: "Electronic House Mix",
        description: "Test description",
      }),
    };

    vi.spyOn(spotifyApiService, "getPlaylistTrackCounts").mockResolvedValue({
      playlist1: 2,
      playlist2: 0,
    });
    vi.spyOn(
      spotifyApiService,
      "getAllUserPlaylistReferencesStrict",
    ).mockResolvedValue([]);
  });

  const renderModal = (props = {}) => {
    return render(
      <SmartPlaylistModal
        smartPlaylists={mockSmartPlaylists}
        taxonomy={mockTaxonomy}
        onEditPlaylist={mockOnEditPlaylist}
        onUpdateSmartPlaylists={mockOnUpdateSmartPlaylists}
        onSyncPlaylist={mockOnSyncPlaylist}
        onExportSmartPlaylists={mockOnExportSmartPlaylists}
        onImportSmartPlaylists={mockOnImportSmartPlaylists}
        onClose={mockOnClose}
        {...props}
      />,
    );
  };

  describe("smart playlists Community fills", () => {
    // Alex, 2026-11-17: "the Community playlists should be basically indistinguishable from the ones on desktop.
    // perhaps a "+ new (from Community)" type of badge the first time a new Community playlist is there."
    const filledByCommunity = [
      {
        id: "00000000-0000-4000-8000-000000000301",
        name: "Everyone's chill",
        description: "",
        source: "community",
        origin: "community",
        spotifyPlaylistId: null,
        trackCount: 27,
        createdAt: "2026-11-10T00:00:00.000Z",
        rules: {
          clauses: [{ tagIds: ["chill"], excludedTagIds: [], operator: "AND" }],
          connectors: [],
          minPeople: 3,
        },
      },
      {
        id: "00000000-0000-4000-8000-000000000302",
        name: "Deep cuts",
        description: "",
        source: "library",
        origin: "community",
        spotifyPlaylistId: null,
        trackCount: 9,
        createdAt: "2026-11-11T00:00:00.000Z",
        rules: {
          clauses: [
            { tagIds: [HOUSE_TAG_ID], excludedTagIds: [], operator: "AND" },
          ],
          connectors: [],
          released: { min: 1990, max: 1999 },
        },
      },
    ];
    const keys = [
      "tagify:sync:account-id",
      "tagify:smart-playlists:community-only:v1:account-1",
      "tagify:smart-playlists:community-seen:v1:account-1",
      "tagify:smart-playlists:community-removals:v1:account-1",
    ];
    beforeEach(() => {
      localStorage.setItem("tagify:sync:account-id", "account-1");
      localStorage.setItem(
        "tagify:smart-playlists:community-only:v1:account-1",
        JSON.stringify(filledByCommunity),
      );
    });
    afterEach(() => keys.forEach((key) => localStorage.removeItem(key)));

    const rowOf = (name: string) =>
      screen.getByText(name).closest("[class*=playlistItem]") as HTMLElement;

    it("sit in the one list, sorted with the others, laid out like them, and ask for a fresh read on open", () => {
      const asked = vi.fn();
      window.addEventListener("tagify:smartPlaylistsRefreshRequested", asked);
      renderModal();
      window.removeEventListener(
        "tagify:smartPlaylistsRefreshRequested",
        asked,
      );
      expect(asked).toHaveBeenCalledTimes(1);
      expect(
        screen.getByText(`Smart Playlists (${mockSmartPlaylists.length + 2})`),
      ).toBeTruthy();
      const names = Array.from(document.querySelectorAll("h3")).map(
        (heading) => heading.textContent,
      );
      expect(names).toEqual(
        [...names].sort((left, right) =>
          String(left).localeCompare(String(right)),
        ),
      );
      const chill = rowOf("Everyone's chill");
      expect(within(chill).getByText("Match")).toBeTruthy();
      expect(within(chill).getByText("chill")).toBeTruthy();
      expect(within(chill).getByText("From: Everyone’s tags")).toBeTruthy();
      expect(within(chill).getByText("3+ people agree")).toBeTruthy();
      expect(within(chill).getByText("In Playlist")).toBeTruthy();
      expect(
        within(chill).getByRole("button", { name: /Edit Filters/ }),
      ).toBeTruthy();
      expect(
        within(chill).getByRole("button", { name: "Remove Tracking" }),
      ).toBeTruthy();
      const deep = rowOf("Deep cuts");
      expect(within(deep).getByText("House")).toBeTruthy();
      expect(within(deep).getByText("Released: 1990–1999")).toBeTruthy();
    });

    it('show "+ New from Community" the first time only', () => {
      const { unmount } = renderModal();
      expect(
        within(rowOf("Everyone's chill")).getByText("+ New from Community"),
      ).toBeTruthy();
      expect(
        within(rowOf("Electronic House Mix")).queryByText(
          "+ New from Community",
        ),
      ).toBeNull();
      unmount();
      renderModal();
      expect(screen.queryByText("+ New from Community")).toBeNull();
    });

    it("open Community from Edit Filters, and leave the list on Remove Tracking", async () => {
      const open = vi.spyOn(window, "open").mockImplementation(() => null);
      renderModal();
      await userEvent.click(
        within(rowOf("Everyone's chill")).getByRole("button", {
          name: /Edit Filters/,
        }),
      );
      // Opens that playlist's editor on Community, not just the list.
      expect(open).toHaveBeenCalledWith(
        `https://tagify.fm/library/playlists?edit=${filledByCommunity[0].id}`,
        "_blank",
        "noopener,noreferrer",
      );
      const asked = vi.fn();
      window.addEventListener("tagify:smartPlaylistsRefreshRequested", asked);
      await userEvent.click(
        within(rowOf("Everyone's chill")).getByRole("button", {
          name: "Remove Tracking",
        }),
      );
      window.removeEventListener(
        "tagify:smartPlaylistsRefreshRequested",
        asked,
      );
      await waitFor(() =>
        expect(screen.queryByText("Everyone's chill")).toBeNull(),
      );
      expect(asked).toHaveBeenCalledTimes(1);
      expect(
        JSON.parse(
          localStorage.getItem(
            "tagify:smart-playlists:community-removals:v1:account-1",
          )!,
        ),
      ).toEqual([filledByCommunity[0].id]);
      expect(screen.getByText("Deep cuts")).toBeTruthy();
      expect(screen.getByText("Electronic House Mix")).toBeTruthy();
    });
  });

  it("stops sequential name checks when the modal closes", async () => {
    const metadata = (Spicetify.Platform.PlaylistAPI as any).getMetadata;
    let finish!: (value: { name: string }) => void;
    metadata.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const modal = renderModal();
    await waitFor(() => expect(metadata).toHaveBeenCalledTimes(1));
    modal.unmount();
    await act(async () => {
      finish({ name: "Changed while closing" });
    });
    expect(metadata).toHaveBeenCalledTimes(1);
    expect(mockOnUpdateSmartPlaylists).not.toHaveBeenCalled();
  });

  it("stops remaining name checks after Spotify throttles the first request", async () => {
    const metadata = (Spicetify.Platform.PlaylistAPI as any).getMetadata;
    metadata.mockRejectedValueOnce({ status: 429, retryAfterSeconds: 60 });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    renderModal();
    await waitFor(() =>
      expect(logged).toHaveBeenCalledWith(
        "Could not check smart playlist names:",
        expect.anything(),
      ),
    );
    expect(metadata).toHaveBeenCalledTimes(1);
    expect(mockOnUpdateSmartPlaylists).not.toHaveBeenCalled();
  });

  describe("Rendering", () => {
    it("counts matching songs only for setups that aren't connected, and keeps the count across reloads", async () => {
      const matched = {
        rating: 5,
        energy: 7,
        bpm: 125,
        tagIds: [HOUSE_TAG_ID],
        dateCreated: 1,
        dateModified: 1,
      };
      const tracks = {
        "spotify:track:a": matched,
        "spotify:track:b": { ...matched, tagIds: [TECHNO_TAG_ID] },
      };
      const setup = {
        ...mockSmartPlaylists[0],
        playlistId: "",
        isActive: false,
        id: "saved-setup",
      };
      const connectedSpy = vi
        .spyOn(spotifyApiService, "getAllTrackUrisInPlaylistStrict")
        .mockResolvedValue([]);
      const modal = renderModal({ smartPlaylists: [setup], tracks });
      expect(
        await screen.findByText(/1 Spotify song matches\./),
      ).toBeInTheDocument();
      expect(connectedSpy).not.toHaveBeenCalled();
      modal.rerender(
        <SmartPlaylistModal
          smartPlaylists={[{ ...setup }]}
          taxonomy={mockTaxonomy}
          tracks={{ ...tracks, "spotify:track:c": matched }}
          onEditPlaylist={mockOnEditPlaylist}
          onUpdateSmartPlaylists={mockOnUpdateSmartPlaylists}
          onSyncPlaylist={mockOnSyncPlaylist}
          onExportSmartPlaylists={mockOnExportSmartPlaylists}
          onImportSmartPlaylists={mockOnImportSmartPlaylists}
          onClose={mockOnClose}
        />,
      );
      // The earlier count stays on screen until the new one is ready.
      expect(screen.getByText(/1 Spotify song matches\./)).toBeInTheDocument();
      expect(
        await screen.findByText(/2 Spotify songs match\./),
      ).toBeInTheDocument();
    });
    it.each([
      { actual: ["spotify:track:matched"], status: "In Sync" },
      {
        actual: ["spotify:track:matched", "spotify:local:wrong"],
        status: "Needs Sync",
      },
    ])(
      "accounts for manual local-file additions when showing $status",
      async ({ actual, status }) => {
        const matched = {
          rating: 5,
          energy: 7,
          bpm: 125,
          tagIds: [HOUSE_TAG_ID],
        };
        vi.spyOn(storageService, "loadAllStrict").mockResolvedValue({
          ...defaultTagData,
          tracks: {
            "spotify:track:matched": matched,
            "spotify:local:matched": matched,
            "spotify:local:wrong": { ...matched, rating: 1 },
          },
        });
        vi.spyOn(
          spotifyApiService,
          "getAllTrackUrisInPlaylistStrict",
        ).mockResolvedValue(actual);
        markConfirmedMembershipBaselines(
          mockSmartPlaylists,
          new Set(["playlist1"]),
        );
        renderModal({ smartPlaylists: [mockSmartPlaylists[0]] });
        expect(await screen.findByText(status)).toBeInTheDocument();
      },
    );
    it.each([
      { name: "both copies of one song match", secondRating: 5, status: "In Sync" },
      { name: "the second copy no longer matches", secondRating: 1, status: "Needs Sync" },
    ])("shows $status when $name", async ({ secondRating, status }) => {
      const first = `spotify:track:${"1".repeat(22)}`, second = `spotify:track:${"2".repeat(22)}`;
      const copy = {
        rating: 5, energy: 7, bpm: 125, tagIds: [HOUSE_TAG_ID],
        recordingIdentity: { isrc: "QZINV2400001", artistIds: ["a".repeat(22)], durationMs: 200_000, name: "Velvet Harbor" },
      };
      vi.spyOn(storageService, "loadAllStrict").mockResolvedValue({
        ...defaultTagData,
        tracks: { [first]: copy, [second]: { ...copy, rating: secondRating } },
      });
      vi.spyOn(spotifyApiService, "getAllTrackUrisInPlaylistStrict").mockResolvedValue([second, first]);
      markConfirmedMembershipBaselines(mockSmartPlaylists, new Set(["playlist1"]));
      renderModal({ smartPlaylists: [mockSmartPlaylists[0]] });
      expect(await screen.findByText(status)).toBeInTheDocument();
    });
    describe("when Spotify can't be checked", () => {
      const matched = {
        rating: 5,
        energy: 7,
        bpm: 125,
        tagIds: [HOUSE_TAG_ID],
      };
      const inPlaylistCount = () =>
        screen.getByText("In Playlist").previousElementSibling?.textContent;
      beforeEach(() => {
        vi.spyOn(storageService, "loadAllStrict").mockResolvedValue({
          ...defaultTagData,
          tracks: { "spotify:track:matched": matched },
        });
        markConfirmedMembershipBaselines(
          mockSmartPlaylists,
          new Set(["playlist1"]),
        );
      });

      it("says the playlist wasn't checked instead of calling it empty while Spotify asks Tagify to wait", async () => {
        vi.spyOn(
          spotifyApiService,
          "getAllTrackUrisInPlaylistStrict",
        ).mockRejectedValue(spotifyLocalPause(180));
        renderModal({ smartPlaylists: [mockSmartPlaylists[0]] });
        expect(await screen.findByText("Not Checked")).toBeInTheDocument();
        expect(screen.getByRole("status")).toHaveTextContent(
          "Spotify asked Tagify to wait. Checking your playlists again in about 3 minutes.",
        );
        expect(inPlaylistCount()).toBe("—");
        expect(screen.queryByText("Unknown")).not.toBeInTheDocument();
      });

      it("checks again once Spotify's pause ends", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
          const read = vi
            .spyOn(spotifyApiService, "getAllTrackUrisInPlaylistStrict")
            .mockRejectedValueOnce(spotifyLocalPause(5))
            .mockResolvedValue(["spotify:track:matched"]);
          renderModal({ smartPlaylists: [mockSmartPlaylists[0]] });
          expect(await screen.findByText("Not Checked")).toBeInTheDocument();
          await act(async () => {
            await vi.advanceTimersByTimeAsync(6_100);
          });
          expect(await screen.findByText("In Sync")).toBeInTheDocument();
          expect(read).toHaveBeenCalledTimes(2);
          expect(inPlaylistCount()).toBe("1");
          expect(screen.queryByRole("status")).not.toBeInTheDocument();
        } finally {
          vi.useRealTimers();
        }
      });

      it("re-checks once after a burst of library saves, against the playlists already read from Spotify", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
          const read = vi
            .spyOn(spotifyApiService, "getAllTrackUrisInPlaylistStrict")
            .mockResolvedValue(["spotify:track:matched"]);
          const load = vi.mocked(storageService.loadAllStrict);
          renderModal({ smartPlaylists: [mockSmartPlaylists[0]] });
          expect(await screen.findByText("In Sync")).toBeInTheDocument();
          expect(read).toHaveBeenCalledTimes(1);
          const loadsBefore = load.mock.calls.length;
          // The song no longer matches, and Tagify hasn't synced the playlist yet.
          load.mockResolvedValue({
            ...defaultTagData,
            tracks: { "spotify:track:matched": { ...matched, rating: 1 } },
          });
          act(() => {
            for (let i = 0; i < 5; i += 1)
              window.dispatchEvent(
                new CustomEvent("tagify:dataUpdated", {
                  detail: { type: "save" },
                }),
              );
          });
          await act(async () => {
            await vi.advanceTimersByTimeAsync(1_000);
          });
          expect(load.mock.calls.length).toBe(loadsBefore);
          await act(async () => {
            await vi.advanceTimersByTimeAsync(1_100);
          });
          expect(
            await screen.findByText("Needs Sync", { selector: "span" }),
          ).toBeInTheDocument();
          expect(load.mock.calls.length).toBe(loadsBefore + 1);
          expect(read).toHaveBeenCalledTimes(1);
          expect(inPlaylistCount()).toBe("1");
        } finally {
          vi.useRealTimers();
        }
      });

      it("reads Spotify again when the saved playlists change, such as after a sync", async () => {
        const read = vi
          .spyOn(spotifyApiService, "getAllTrackUrisInPlaylistStrict")
          .mockResolvedValue(["spotify:track:matched"]);
        const modal = renderModal({ smartPlaylists: [mockSmartPlaylists[0]] });
        expect(await screen.findByText("In Sync")).toBeInTheDocument();
        modal.rerender(
          <SmartPlaylistModal
            smartPlaylists={[
              {
                ...mockSmartPlaylists[0],
                lastSyncAt: mockSmartPlaylists[0].lastSyncAt + 1,
              },
            ]}
            taxonomy={mockTaxonomy}
            onEditPlaylist={mockOnEditPlaylist}
            onUpdateSmartPlaylists={mockOnUpdateSmartPlaylists}
            onSyncPlaylist={mockOnSyncPlaylist}
            onExportSmartPlaylists={mockOnExportSmartPlaylists}
            onImportSmartPlaylists={mockOnImportSmartPlaylists}
            onClose={mockOnClose}
          />,
        );
        await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
      });

      it("suggests restarting Spotify when it stops responding", async () => {
        vi.spyOn(
          spotifyApiService,
          "getAllTrackUrisInPlaylistStrict",
        ).mockRejectedValue(
          Object.assign(new Error("Spotify is taking too long to respond."), {
            spotifyRequestStopped: true,
            recoveryRequired: true,
          }),
        );
        renderModal({ smartPlaylists: [mockSmartPlaylists[0]] });
        expect(await screen.findByRole("status")).toHaveTextContent(
          "Spotify is taking too long to respond. Restart Spotify if your playlists still can’t be checked.",
        );
        expect(screen.getByText("Not Checked")).toBeInTheDocument();
      });

      it("explains other failures without claiming the playlist is empty", async () => {
        vi.spyOn(storageService, "loadAllStrict").mockRejectedValue(
          new Error("busy"),
        );
        const read = vi.spyOn(
          spotifyApiService,
          "getAllTrackUrisInPlaylistStrict",
        );
        renderModal({ smartPlaylists: [mockSmartPlaylists[0]] });
        expect(await screen.findByRole("status")).toHaveTextContent(
          "Some playlists couldn’t be checked. Close and reopen Smart Playlists to try again.",
        );
        expect(inPlaylistCount()).toBe("—");
        expect(read).not.toHaveBeenCalled();
      });
    });

    it("should render modal with smart playlists", () => {
      renderModal();

      expect(
        screen.getByRole("heading", { name: /Smart Playlists/i }),
      ).toHaveTextContent("Smart Playlists (2)");
      expect(screen.getByText("Electronic House Mix")).toBeInTheDocument();
      expect(screen.getByText("Chill Vibes")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Share" })).toHaveAttribute(
        "title",
        "Save your smart playlist setups to share with someone",
      );
      expect(screen.getByRole("button", { name: "Import" })).toHaveAttribute(
        "title",
        "Restore your Smart Playlists or add shared setups",
      );
      expect(
        screen.getByText(
          "Create, organize, and share playlists that stay up to date automatically.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByText(/legacy|portable|recipe|binding/i),
      ).not.toBeInTheDocument();
    });

    it("backs up every Smart Playlist in one click even when the list is filtered", async () => {
      const user = userEvent.setup();
      renderModal();
      await user.type(
        screen.getByPlaceholderText("Search playlists..."),
        "Chill",
      );
      await user.click(
        screen.getByRole("button", { name: "Backup", exact: true }),
      );
      expect(mockOnExportSmartPlaylists).toHaveBeenCalledWith(
        mockSmartPlaylists,
        true,
      );
      expect(
        screen.getByRole("heading", { name: "Smart Playlists (2)" }),
      ).toBeInTheDocument();
      expect(screen.queryByText("Save backup file")).not.toBeInTheDocument();
    });

    it("keeps the library open and allows retrying a failed backup", async () => {
      mockOnExportSmartPlaylists.mockRejectedValueOnce(
        new Error("Download failed"),
      );
      const user = userEvent.setup();
      renderModal();
      await user.click(
        screen.getByRole("button", { name: "Backup", exact: true }),
      );
      expect(Spicetify.showNotification).toHaveBeenCalledWith(
        "Your Smart Playlists couldn’t be backed up. Please try again.",
        true,
      );
      const backupButton = screen.getByRole("button", {
        name: "Backup",
        exact: true,
      });
      expect(backupButton).toBeEnabled();
      await user.click(backupButton);
      expect(mockOnExportSmartPlaylists).toHaveBeenCalledTimes(2);
    });

    // @adu101 (2026-10-22): a backup of Smart Playlists holding ~60,000 songs is over 2 MB, the limit for shared setups.
    describe("restoring a large backup", () => {
      const songs = (count: number) =>
        Array.from(
          { length: count },
          (_, index) => `spotify:track:${index.toString(36).padStart(22, "0")}`,
        );
      const choose = async (content: string, name: string) => {
        const file = new File([content], name, { type: "application/json" });
        await userEvent
          .setup()
          .upload(
            document.querySelector<HTMLInputElement>('input[type="file"]')!,
            file,
          );
        return file;
      };

      it("restores a backup over 2 MB", async () => {
        renderModal();
        const playlists = mockSmartPlaylists.map((playlist) => ({
          ...playlist,
          smartPlaylistTrackUris: songs(30_000),
        }));
        const file = await choose(
          JSON.stringify(
            {
              format: "tagify-smart-playlist-backup",
              version: 1,
              exportedAt: "2026-10-18T00:00:00.000Z",
              playlists,
            },
            null,
            2,
          ),
          "tagify-smart-playlists-backup-2026-10-18.json",
        );
        expect(file.size).toBeGreaterThan(2 * 1024 * 1024);
        expect(
          await screen.findByRole("button", {
            name: "Restore Smart Playlists",
          }),
        ).toBeInTheDocument();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      });

      it("still refuses a shared setup over 2 MB", async () => {
        renderModal();
        const share = {
          format: "tagify-smart-playlist-recipes",
          version: 1,
          recipes: [],
          padding: "x".repeat(2 * 1024 * 1024),
        };
        await choose(JSON.stringify(share), "shared-setups.json");
        expect(await screen.findByRole("alert")).toHaveTextContent(
          "This file is too large. Ask the sender to share fewer setups at a time.",
        );
      });

      it("refuses a file far larger than any backup without reading it", async () => {
        renderModal();
        const file = new File(["x"], "huge.json", { type: "application/json" });
        Object.defineProperty(file, "size", { value: 65 * 1024 * 1024 });
        const read = vi.spyOn(FileReader.prototype, "readAsText");
        await userEvent
          .setup()
          .upload(
            document.querySelector<HTMLInputElement>('input[type="file"]')!,
            file,
          );
        expect(await screen.findByRole("alert")).toHaveTextContent(
          "This file is too large to be a Tagify backup. Choose the backup file Tagify saved.",
        );
        expect(read).not.toHaveBeenCalled();
      });
    });

    it("should render empty state when no smart playlists exist", () => {
      renderModal({ smartPlaylists: [] });

      expect(screen.getByText("No Smart Playlists Yet")).toBeInTheDocument();
      expect(
        screen.getByText(/Create a playlist with filters/),
      ).toBeInTheDocument();
    });

    it("explains sharing on hover or keyboard focus", () => {
      renderModal();

      const infoButton = screen.getByRole("button", {
        name: "About sharing smart playlists",
      });
      const tooltip = document.getElementById("smart-playlist-share-info");
      expect(infoButton).toHaveAttribute(
        "aria-describedby",
        "smart-playlist-share-info",
      );
      expect(infoButton).not.toHaveAttribute("aria-expanded");
      expect(tooltip).toHaveAttribute("role", "tooltip");
      expect(tooltip).toHaveTextContent("What does Share include?");
      expect(
        screen.getByText(/does not include the songs/i),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/does not.*access to your Spotify account/i),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/create their own Spotify playlists/i),
      ).toBeInTheDocument();
    });

    it("introduces mobile tagging once per account and keeps help accessible", async () => {
      const user = userEvent.setup();
      history.mobileTaggingIntroSeen = false;

      const firstView = renderModal();

      expect(
        screen.getByRole("heading", { name: "Tag songs from your phone" }),
      ).toBeInTheDocument();
      expect(screen.getByText(/mobile tagging shortcuts/i)).toBeInTheDocument();
      expect(screen.getByText(/spotify on your phone/i)).toBeInTheDocument();
      expect(
        screen.getByText(/tells you exactly what changed/i),
      ).toBeInTheDocument();
      expect(screen.queryByText(/New in Tagify 3\.0/i)).not.toBeInTheDocument();
      expect(
        screen.getByText(/from Spotify's Share button/i),
      ).toBeInTheDocument();
      const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
      await user.click(screen.getByRole("button", { name: "Get the app" }));
      expect(openSpy).toHaveBeenCalledWith(
        IPHONE_APP_URL,
        "_blank",
        "noopener,noreferrer",
      );
      openSpy.mockRestore();

      await user.click(screen.getByRole("button", { name: "Got it" }));
      expect(history.markSeen).toHaveBeenCalledWith("mobileTaggingIntroSeen");
      firstView.unmount();

      localStorage.clear();
      renderModal();
      expect(
        screen.queryByRole("heading", { name: "Tag songs from your phone" }),
      ).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Mobile tagging" }));
      expect(
        await screen.findByRole("heading", {
          name: "Tag songs from your phone",
        }),
      ).toBeInTheDocument();
    });

    it("waits for account history while allowing mobile help to open manually", async () => {
      history.ready = false;
      history.mobileTaggingIntroSeen = false;
      renderModal();
      expect(
        screen.queryByRole("heading", { name: "Tag songs from your phone" }),
      ).not.toBeInTheDocument();
      await userEvent
        .setup()
        .click(screen.getByRole("button", { name: "Mobile tagging" }));
      expect(
        await screen.findByRole("heading", {
          name: "Tag songs from your phone",
        }),
      ).toBeInTheDocument();
    });

    it("keeps imported definitions visible when their old Spotify IDs cannot be resolved", async () => {
      (global.Spicetify.Platform as any).PlaylistAPI.getMetadata = vi
        .fn()
        .mockRejectedValue(new Error("playlist not found"));

      renderModal({
        smartPlaylists: [
          {
            ...mockSmartPlaylists[0],
            playlistId: "old-4-star",
            playlistName: "4★",
          },
          {
            ...mockSmartPlaylists[1],
            playlistId: "old-4-5-star",
            playlistName: "4.5★",
          },
        ],
      });

      expect(screen.getByText("4★")).toBeInTheDocument();
      expect(screen.getByText("4.5★")).toBeInTheDocument();
      await waitFor(() => {
        expect(mockOnUpdateSmartPlaylists).not.toHaveBeenCalled();
      });
    });

    it("keeps an imported recipe unbound until the user creates its Spotify playlist", async () => {
      const user = userEvent.setup();
      const onBindRecipe = vi.fn().mockResolvedValue(undefined);
      const recipe = {
        ...mockSmartPlaylists[0],
        id: "recipe-1",
        playlistId: "",
        isActive: false,
        playlistName: "Portable House",
        smartPlaylistTrackUris: [],
      };

      renderModal({ smartPlaylists: [recipe], tracks: {}, onBindRecipe });

      expect(screen.getByText("Not Connected")).toBeInTheDocument();
      await user.click(
        screen.getByRole("button", { name: "Create Spotify Playlist" }),
      );
      expect(onBindRecipe).not.toHaveBeenCalled();
      await user.click(
        screen.getByRole("button", { name: "Create playlist and enable sync" }),
      );
      expect(onBindRecipe).toHaveBeenCalledWith(recipe);
      expect(
        screen.queryByRole("button", { name: /Enable Sync/i }),
      ).not.toBeInTheDocument();
    });

    it("should display playlist criteria correctly", () => {
      renderModal();

      const playlistItem = screen
        .getByText("Electronic House Mix")
        .closest('[class*="playlistItem"]') as HTMLElement | null;
      expect(playlistItem).toBeTruthy();
      if (!playlistItem) {
        throw new Error("Expected Electronic House Mix playlist item");
      }

      expect(within(playlistItem).getByText("Match")).toBeInTheDocument();
      expect(within(playlistItem).getByText("House")).toBeInTheDocument();
      expect(within(playlistItem).getByText(/4, 5 ★/)).toBeInTheDocument();
      expect(within(playlistItem).getByText(/Energy: ≥6/)).toBeInTheDocument();
      expect(
        within(playlistItem).getByText(/120 - 130 BPM/),
      ).toBeInTheDocument();
    });

    it("should show inactive playlist styling", () => {
      renderModal();

      const inactivePlaylist = screen
        .getByText("Chill Vibes")
        .closest('[class*="playlistItem"]');

      expect(inactivePlaylist).toBeTruthy();
      if (inactivePlaylist) {
        expect(inactivePlaylist.className).toMatch(/inactive/i);
      }
    });
  });

  describe("Filter editing", () => {
    it("starts editing the selected playlist's filters", async () => {
      const user = userEvent.setup();
      renderModal();

      const playlistItem = screen
        .getByText("Electronic House Mix")
        .closest('[class*="playlistItem"]') as HTMLElement;
      await user.click(
        within(playlistItem).getByRole("button", { name: /edit filters/i }),
      );

      expect(mockOnEditPlaylist).toHaveBeenCalledWith(mockSmartPlaylists[0]);
    });
  });

  describe("Playlist Activation/Deactivation", () => {
    it("should toggle playlist active state", async () => {
      const user = userEvent.setup();
      renderModal();

      const toggleButton = screen
        .getAllByRole("button")
        .find(
          (button) =>
            button.textContent?.includes("Enable Sync") ||
            button.textContent?.includes("Disable Sync"),
        );

      if (toggleButton) {
        await act(async () => {
          await user.click(toggleButton);
        });

        expect(mockOnUpdateSmartPlaylists).toHaveBeenCalled();
      }
    });

    it("should trigger sync when activating playlist", async () => {
      const user = userEvent.setup();
      mockOnSyncPlaylist.mockResolvedValue(undefined);

      renderModal();

      // Find and click the activate button for inactive playlist
      const inactivePlaylistSection = screen
        .getByText("Chill Vibes")
        .closest('[class*="playlistItem"]') as HTMLElement | null;
      const activateButton = inactivePlaylistSection
        ? within(inactivePlaylistSection).getByRole("button", {
            name: /enable sync/i,
          })
        : null;

      if (activateButton) {
        await act(async () => {
          await user.click(activateButton);
        });

        await waitFor(() => {
          expect(mockOnSyncPlaylist).toHaveBeenCalled();
        });
      }
    });

    it("should handle sync errors gracefully", async () => {
      const user = userEvent.setup();
      mockOnSyncPlaylist.mockRejectedValue(new Error("Sync failed"));

      renderModal();

      const inactivePlaylistSection = screen
        .getByText("Chill Vibes")
        .closest('[class*="playlistItem"]') as HTMLElement | null;
      const activateButton = inactivePlaylistSection
        ? within(inactivePlaylistSection).getByRole("button", {
            name: /enable sync/i,
          })
        : null;

      if (activateButton) {
        await act(async () => {
          await user.click(activateButton);
        });

        await waitFor(() => {
          expect(global.Spicetify.showNotification).toHaveBeenCalledWith(
            "Failed to sync playlist",
            true,
          );
        });
      }
    });
  });

  describe("Manual Sync", () => {
    it("should trigger manual sync for active playlist", async () => {
      const user = userEvent.setup();
      mockOnSyncPlaylist.mockResolvedValue(undefined);
      renderModal();

      const syncButton = screen.queryByText(/sync now/i);

      if (syncButton) {
        await user.click(syncButton);

        await waitFor(() => {
          expect(mockOnSyncPlaylist).toHaveBeenCalledWith(
            mockSmartPlaylists[0],
            "manual",
          );
        });
      } else {
        // If button not found, fail with helpful message
        const activePlaylistSection = screen
          .getByText("Electronic House Mix")
          .closest("div");
        console.log(
          "Active playlist section HTML:",
          activePlaylistSection?.innerHTML,
        );
        throw new Error("Sync button not found - check component rendering");
      }
    });

    it("should show loading state during sync", async () => {
      const user = userEvent.setup();
      let resolveSync: (value?: unknown) => void;
      mockOnSyncPlaylist.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveSync = resolve;
          }),
      );

      renderModal();

      // Use the same button-finding logic as above
      const syncButton =
        screen.queryByText(/sync now/i) ||
        screen.queryByRole("button", { name: /sync/i }) ||
        (document.querySelector('button[class*="sync"]') as HTMLElement | null);

      if (syncButton) {
        await user.click(syncButton);

        // Check for loading state - it might be text content instead of disabled state
        await waitFor(() => {
          // Check if button text changed to "Syncing..."
          expect(syncButton).toHaveTextContent(/syncing/i);
          // OR check if it's disabled
          // expect(syncButton).toBeDisabled();
        });

        // Resolve the sync
        resolveSync!();

        await waitFor(() => {
          // Check that loading state is cleared
          expect(syncButton).not.toHaveTextContent(/syncing/i);
          // expect(syncButton).not.toBeDisabled();
        });
      } else {
        throw new Error("Sync button not found");
      }
    });
  });

  describe("Tracking Removal", () => {
    it("should remove playlist from smart-playlist tracking without deleting Spotify playlist", async () => {
      const user = userEvent.setup();

      (global.Spicetify.Platform as any).PlaylistAPI = {
        getMetadata: vi.fn().mockImplementation((playlistUri: string) =>
          Promise.resolve({
            name:
              playlistUri === "spotify:playlist:playlist1"
                ? "Electronic House Mix"
                : "Chill Vibes",
          }),
        ),
        remove: vi.fn(),
      };

      renderModal();

      const playlistCard = screen
        .getByText("Electronic House Mix")
        .closest('[class*="playlistItem"]') as HTMLElement | null;
      if (!playlistCard) {
        throw new Error("Could not locate playlist card");
      }

      mockOnUpdateSmartPlaylists.mockClear();

      await act(async () => {
        await user.click(
          within(playlistCard).getByRole("button", {
            name: /remove tracking/i,
          }),
        );
      });

      expect(mockOnUpdateSmartPlaylists).toHaveBeenCalledWith([
        expect.objectContaining({
          playlistId: "playlist2",
          playlistName: "Chill Vibes",
        }),
      ]);
      expect(global.Spicetify.showNotification).toHaveBeenCalledWith(
        expect.stringContaining("Electronic House Mix"),
      );
      expect(
        (global.Spicetify.Platform as any).PlaylistAPI.remove,
      ).not.toHaveBeenCalled();
    });
  });

  describe("Navigation", () => {
    it("should navigate to playlist when clicking on title", async () => {
      const user = userEvent.setup();
      renderModal();

      const playlistTitle = screen.getByText("Electronic House Mix");
      await act(async () => {
        await user.click(playlistTitle);
      });

      expect(global.Spicetify.Platform.History.push).toHaveBeenCalledWith(
        "/playlist/playlist1",
      );
      expect(mockOnClose).toHaveBeenCalled();
    });
  });

  describe("Filter Display", () => {
    it("should format OR mode tag filters correctly", () => {
      const orModePlaylist: SmartPlaylistCriteria = {
        ...mockSmartPlaylists[0],
        criteria: {
          ...mockSmartPlaylists[0].criteria,
          includeTagClauses: [
            {
              tagIds: [HOUSE_TAG_ID, TECHNO_TAG_ID],
              excludedTagIds: [],
              operator: "OR",
            },
          ],
          clauseConnectors: [],
        },
      };

      renderModal({ smartPlaylists: [orModePlaylist] });

      expect(screen.getByText("(House OR Techno)")).toBeInTheDocument();
    });

    it("should format clause-local NOT tags correctly", () => {
      const playlistWithExclusions: SmartPlaylistCriteria = {
        ...mockSmartPlaylists[0],
        criteria: {
          ...mockSmartPlaylists[0].criteria,
          includeTagClauses: [
            {
              tagIds: [HOUSE_TAG_ID],
              excludedTagIds: [CHILL_TAG_ID],
              operator: "OR",
            },
          ],
        },
      };

      renderModal({ smartPlaylists: [playlistWithExclusions] });

      expect(screen.getByText("House AND NOT Chill")).toBeInTheDocument();
    });

    it("should format energy ranges correctly", () => {
      const playlistWithEnergyRange: SmartPlaylistCriteria = {
        ...mockSmartPlaylists[0],
        criteria: {
          ...mockSmartPlaylists[0].criteria,
          energyMinFilter: 5,
          energyMaxFilter: 8,
        },
      };

      renderModal({ smartPlaylists: [playlistWithEnergyRange] });

      expect(screen.getByText("Energy: 5 - 8")).toBeInTheDocument();
    });

    it("should show track count for playlists", () => {
      renderModal();

      // Test that both playlists show their track count structure
      const electronicPlaylist = screen
        .getByText("Electronic House Mix")
        .closest('[class*="playlistItem"]');
      const chillPlaylist = screen
        .getByText("Chill Vibes")
        .closest('[class*="playlistItem"]');

      // Electronic House Mix playlist (has 2 tracks in smartPlaylistTrackUris)
      expect(electronicPlaylist).toHaveTextContent("2"); // Tracked count
      expect(electronicPlaylist).toHaveTextContent("In Playlist");
      expect(electronicPlaylist).toHaveTextContent("Tracked");

      // Chill Vibes playlist (has 0 tracks in smartPlaylistTrackUris)
      expect(chillPlaylist).toHaveTextContent("0"); // Tracked count
      expect(chillPlaylist).toHaveTextContent("In Playlist");
      expect(chillPlaylist).toHaveTextContent("Tracked");
    });
  });

  describe("Modal Interaction", () => {
    it("should close modal when clicking close button", async () => {
      const user = userEvent.setup();
      renderModal();

      const closeButton = document.querySelector(
        "button.modal-close-button",
      ) as HTMLButtonElement | null;
      if (!closeButton) {
        throw new Error("Close button not found");
      }
      await act(async () => {
        await user.click(closeButton);
      });

      expect(mockOnClose).toHaveBeenCalled();
    });

    it("should close modal when clicking overlay", async () => {
      const user = userEvent.setup();
      renderModal();

      const overlay = document.querySelector('[class*="overlay"]');

      if (overlay) {
        await user.click(overlay);
        expect(mockOnClose).toHaveBeenCalled();
      }
    });

    it("should not close modal when clicking modal content", async () => {
      const user = userEvent.setup();
      renderModal();

      const modalContent = screen
        .getByRole("heading", { name: /Smart Playlists/i })
        .closest("div");

      if (modalContent) {
        await user.click(modalContent);
        expect(mockOnClose).not.toHaveBeenCalled();
      } else {
        throw new Error("Modal content not found");
      }
    });
  });

  describe("Playlist Name Sync", () => {
    it("should sync playlist names on mount", async () => {
      renderModal();

      await waitFor(() => {
        expect(
          (global.Spicetify.Platform as any).PlaylistAPI.getMetadata,
        ).toHaveBeenCalledWith("spotify:playlist:playlist1");
      });
    });

    it("should update playlist names if they changed", async () => {
      (global.Spicetify.Platform as any).PlaylistAPI = {
        getMetadata: vi.fn().mockImplementation((playlistUri: string) =>
          Promise.resolve({
            name:
              playlistUri === "spotify:playlist:playlist1"
                ? "Updated Playlist Name"
                : "Chill Vibes",
            description: "Test description",
          }),
        ),
      };

      renderModal();

      await waitFor(() => {
        expect(mockOnUpdateSmartPlaylists).toHaveBeenCalled();
      });
    });
  });
});
