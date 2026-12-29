import XCTest

/// Copied into a throwaway checkout of the iPhone app by capture.sh, never shipped. Takes the
/// "Phone Tagging" pictures and rings the control each step is about.
@MainActor
final class PhoneTaggingScreenshotsUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
        XCUIDevice.shared.appearance = .dark
    }

    /// Saves the screen as it is, with a red ring around `target` (screen points).
    private func keep(_ name: String, ring target: CGRect? = nil) throws {
        sleep(2) // let sheets settle and artwork fade in
        let folder = try XCTUnwrap(ProcessInfo.processInfo.environment["TAGIFY_SCREENSHOT_DIR"])
        let shot = XCUIScreen.main.screenshot().image
        let format = UIGraphicsImageRendererFormat()
        format.scale = shot.scale
        let marked = UIGraphicsImageRenderer(size: shot.size, format: format).image { context in
            shot.draw(at: .zero)
            guard let target else { return }
            UIColor(red: 1, green: 0.23, blue: 0.19, alpha: 1).setStroke()
            context.cgContext.setLineWidth(5)
            context.cgContext.strokeEllipse(in: target)
        }
        try XCTUnwrap(marked.pngData()).write(to: URL(fileURLWithPath: folder).appending(path: "\(name).png"))
    }

    private func circle(around frame: CGRect, radius: CGFloat) -> CGRect {
        CGRect(x: frame.midX - radius, y: frame.midY - radius, width: radius * 2, height: radius * 2)
    }

    func testSpotifyShare() throws { try share(from: "spotify", player: "1-share-button", sheet: "2-share-sheet") }
    func testMusicShare() throws { try share(from: "music", player: "4-music-share-button", sheet: "5-music-share-sheet") }

    private func share(from service: String, player: String, sheet: String) throws {
        let app = XCUIApplication()
        app.launchArguments = ["-TagifyStubServer", "-TagifyPhoneTaggingDemo", service]
        app.launch()
        let share = app.buttons["demo.share"]
        XCTAssertTrue(share.waitForExistence(timeout: 20))
        try keep(player, ring: circle(around: share.frame, radius: 29))

        share.tap()
        let tagify = app.cells.matching(NSPredicate(format: "label == 'Tagify'")).firstMatch
        XCTAssertTrue(tagify.waitForExistence(timeout: 20), "Tagify is in the share sheet's row of apps:\n\(app.debugDescription)")
        XCTAssertTrue(tagify.isHittable, "Tagify is in view without scrolling")
        try keep(sheet, ring: tagify.frame.insetBy(dx: -4, dy: -6))
    }

    func testTagInTagify() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-TagifyStubServer", "-TagifyStubSignedIn", "-TagifyResetOutbox", "-TagifyStubPhoneStars", "YES",
                               "-TagifyOpenShare", "https://open.spotify.com/track/0000000000000000000201"]
        app.launch()
        let stars = app.descendants(matching: .any)["song.rating"].firstMatch
        XCTAssertTrue(stars.waitForExistence(timeout: 20))
        stars.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.5)).tap() // the fourth star
        app.buttons["share.tag.Late night"].tap()
        app.buttons["share.tag.Chill"].tap()
        XCTAssertTrue(app.buttons["share.done"].exists)
        try keep("3-tag-in-tagify")
    }
}
