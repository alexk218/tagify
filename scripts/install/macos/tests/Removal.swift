import Foundation
import Darwin

func testRemoval() throws {
    let library = "{\"dateModified\":12345,\"tags\":[\"Keep me\"]}"

    // Tagify Manager set up Spicetify and nothing else uses it: Spotify goes back to its original files.
    let solo = try Fixture(fresh: true)
    _ = try solo.installer.install(architecture: "arm64")
    try expect(TagifyInstaller.removalPlan(paths: solo.paths).restoreSpotify, "A manager-only setup wasn't planned as a full restore")
    let key = text(solo.paths.key)
    solo.closed = false
    var steps: [Int] = []
    solo.installer.progress = { step, _ in steps.append(step) }
    let plan = try solo.installer.uninstall()
    try expect(plan.restoreSpotify && solo.closed, "Full removal didn't close Spotify or restore it")
    try expect(solo.spiceCommands.contains(["--no-restart", "config", "custom_apps", "tagify-"]) && solo.spiceCommands.contains(["--no-restart", "restore"]), "Full removal skipped taking Tagify out or restoring Spotify")
    try expect(!InstallerFiles.exists(solo.paths.tagify) && !InstallerFiles.exists(solo.paths.binary.deletingLastPathComponent()), "Full removal left Tagify or the manager's Spicetify behind")
    try expect(text(solo.paths.resources.appendingPathComponent("Apps/xpui/original.js")) == "Original Spotify", "Spotify's original files weren't put back")
    try expect(try SpotifyUpdateState.directoryFlags(solo.paths.spotifyUpdates).map { $0 & UInt32(UF_IMMUTABLE) == 0 } ?? true, "Spotify updates stayed blocked after removal")
    try expect(text(solo.paths.home.appendingPathComponent("Library/Application Support/Spotify/PersistentCache/library.json")) == library, "Removal touched Spotify's saved data")
    try expect(text(solo.paths.key) == key, "Removal deleted the Community reconnection key")
    try expect(steps.last == 6, "Removal didn't report finishing")
    let after = SetupStatus.inspect(paths: solo.paths)
    try expect(after.tagifyVersion == nil && !after.tagifyApplied && after.spicetifyVersion == nil, "Setup still showed Tagify or Spicetify after removal")

    // Other Spicetify apps and themes are in use: keep them and Spicetify, take only Tagify out.
    let shared = try Fixture(backupMatches: true)
    _ = try shared.installer.install(architecture: "arm64")
    try expect(!TagifyInstaller.removalPlan(paths: shared.paths).restoreSpotify, "A setup with other customizations was planned as a full restore")
    try shared.installer.uninstall()
    try expect(!shared.spiceCommands.contains(["--no-restart", "restore"]) && shared.spiceCommands.last(where: { $0.contains("apply") }) != nil, "Shared removal restored Spotify instead of re-applying the rest")
    try expect(text(shared.paths.config.appendingPathComponent("config-xpui.ini")).contains("custom_apps=marketplace|other\n"), "Shared removal didn't take Tagify out of the list or lost other apps")
    try expect(text(shared.paths.config.appendingPathComponent("Themes/custom/user.css")) == "My theme" && text(shared.paths.config.appendingPathComponent("CustomApps/other/index.js")) == "Other app", "Shared removal lost other customizations")
    try expect(InstallerFiles.exists(shared.paths.binary) && !InstallerFiles.exists(shared.paths.tagify), "Shared removal removed Spicetify or kept Tagify")

    // A failed removal puts everything back.
    let failing = try Fixture(fresh: true)
    _ = try failing.installer.install(architecture: "arm64")
    failing.failRestore = true
    let before = text(failing.paths.config.appendingPathComponent("config-xpui.ini"))
    do { try failing.installer.uninstall(); try expect(false, "A failed Spotify restore reported success") }
    catch let error as InstallerFailure { try expect(error.message == TagifyInstaller.removalFailureMessage, "A failed removal didn't explain itself plainly") }
    try expect(TagifyPackage.valid(at: failing.paths.tagify) && InstallerFiles.exists(failing.paths.binary), "A failed removal didn't put Tagify and Spicetify back")
    try expect(text(failing.paths.config.appendingPathComponent("config-xpui.ini")) == before, "A failed removal changed Spicetify's settings")
    try expect(try SpotifyUpdateState.directoryFlags(failing.paths.spotifyUpdates)! & UInt32(UF_IMMUTABLE) != 0, "A failed removal left Spotify updates unblocked")
    try expect(try InstallJournal.pending(in: failing.paths.backups).isEmpty, "A rolled-back removal was left marked unfinished")
}
