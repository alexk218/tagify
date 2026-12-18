# Mac and Windows manager parity

The Mac manager lives here; Windows lives in the private `alexk218/tagify-installer-dev` repository. Native layouts may differ, but shared user-facing behavior should match.

Shared wording lives in [`docs/INSTALLER_COPY.md`](../../../docs/INSTALLER_COPY.md); change it there first, then in both apps.

For every installer change, review both platforms before release:

- App name: **Tagify Manager**.
- Footer: **Tutorial** and **Join the Discord** (`https://discord.gg/C4qbPUbBKV`), showing "N online" from Discord's public invite counts once at least 10 people are online, and nothing when counts are unavailable.
- Discord community: after a successful setup, one line invites people to join (member total shown from 100 members). Failures offer **Ask on Discord**, which copies diagnostics before opening the invite; ordinary failure copy points to that action.
- Setup: Spotify, Spicetify and Tagify status; **Details** (versions, setup checks, log, Copy diagnostics), **Check again**, and repair.
- **Remove Tagify** (shown once Tagify is installed) asks first in plain words, then takes Tagify out of Spotify and turns Spotify updates back on. When Spicetify came from Tagify Manager and nothing else uses it, Spotify's original files come back and the manager's Spicetify is removed; otherwise Spicetify and the person's other themes and apps stay. A failed removal puts the previous setup back.
- Tutorial: what Tagify is and why Spicetify comes with it (copy sheet's core story, Spicetify homepage link); desktop Spotify requirement and the heads-up that Spotify closes for a moment; keep the manager for repairs and Remove Tagify.
- Update protection: enabled by default; explain that Spotify updates remove Spicetify and Tagify; preserve pending/error feedback without a redundant saved-choice message. With **Block Spotify updates** unchecked, a protection error never stops setup; the protection status shows what still needs attention.
- When Spicetify reports that Spotify "cannot be backed up at this state", setup stops and asks for a Spotify reinstall instead of retrying or suggesting closing Spotify.
- Ordinary text is non-selectable; links remain clickable; explicit diagnostic Copy actions remain available.
- Installer updates explain changes and offer the correct platform download.

Platform-specific instructions (Spotify paths, download links, permissions, macOS packaging and Windows Store restrictions) should remain specific to their platform.

## Stronger enforcement

A checklist requires reviewer discipline. The next step is one versioned, shared product contract containing common tutorial copy, names, destinations and required actions, consumed by both native apps. Each platform's CI should validate its rendered UI against the same contract version; release preparation should require both platform checks for that version. Keep layout and operating-system integration native.

Until both repositories consume that contract, native tests and this checklist catch known omissions but do not guarantee every future change propagates automatically.
