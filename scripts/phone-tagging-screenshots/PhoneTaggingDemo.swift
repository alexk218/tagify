#if DEBUG
import LinkPresentation
import SwiftUI
import UIKit

/// Copied into a throwaway checkout of the iPhone app by capture.sh, never shipped: a stand-in music
/// player with an invented song, for the Tagify Guide's "Phone Tagging" pictures. Its Share button
/// opens the real iOS share sheet. `-TagifyPhoneTaggingDemo spotify|music` picks the layout. The song is the stub server's `linkedSong`, so all three pictures match.
enum PhoneTaggingDemo {
    static let title = "river eyes"
    static let artist = "Isla Marlowe"
    static var service: String? { UserDefaults.standard.string(forKey: "TagifyPhoneTaggingDemo") }
    static var link: URL {
        URL(string: service == "music" ? "https://music.apple.com/us/song/1440833201" : "https://open.spotify.com/track/0000000000000000000201")!
    }
    static var coverURL: URL? { Bundle.main.url(forResource: "PhoneTaggingCover", withExtension: "png") }
    static var cover: UIImage { coverURL.flatMap { UIImage(contentsOfFile: $0.path) } ?? UIImage() }

    @MainActor @ViewBuilder static func wrap<Content: View>(_ content: Content) -> some View {
        if service == "music" {
            PhoneTaggingMusicPlayer().preferredColorScheme(.dark)
        } else if service != nil {
            PhoneTaggingPlayer().preferredColorScheme(.dark)
        } else {
            content
        }
    }
}

private struct PhoneTaggingPlayer: View {
    @State private var sharing = false

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Image(systemName: "chevron.down")
                Spacer()
                VStack(spacing: 2) {
                    Text("Playing from playlist").font(.caption).foregroundStyle(.white.opacity(0.7))
                    Text("Slow evenings").font(.footnote.weight(.bold))
                }
                Spacer()
                Image(systemName: "ellipsis")
            }
            .font(.title3.weight(.semibold))
            .padding(.top, 8)

            Spacer(minLength: 24)
            Image(uiImage: PhoneTaggingDemo.cover)
                .resizable()
                .aspectRatio(1, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                .shadow(color: .black.opacity(0.35), radius: 18, y: 8)
            Spacer(minLength: 24)

            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Text(PhoneTaggingDemo.title).font(.title2.weight(.bold))
                    Text(PhoneTaggingDemo.artist).font(.body).foregroundStyle(.white.opacity(0.7))
                }
                Spacer()
                Image(systemName: "plus.circle").font(.title2)
            }

            VStack(spacing: 6) {
                ZStack(alignment: .leading) {
                    Capsule().fill(.white.opacity(0.3)).frame(height: 4)
                    Capsule().fill(.white).frame(width: 118, height: 4)
                    Circle().fill(.white).frame(width: 12, height: 12).offset(x: 112)
                }
                HStack {
                    Text("1:12")
                    Spacer()
                    Text("-2:31")
                }
                .font(.caption.monospacedDigit())
                .foregroundStyle(.white.opacity(0.7))
            }
            .padding(.top, 20)

            HStack {
                Image(systemName: "shuffle").font(.title3)
                Spacer()
                Image(systemName: "backward.end.fill").font(.title)
                Spacer()
                Image(systemName: "pause.circle.fill").font(.system(size: 66))
                Spacer()
                Image(systemName: "forward.end.fill").font(.title)
                Spacer()
                Image(systemName: "repeat").font(.title3)
            }
            .padding(.top, 14)

            HStack(spacing: 28) {
                Image(systemName: "hifispeaker")
                Spacer()
                Button { sharing = true } label: {
                    Image(systemName: "square.and.arrow.up").frame(width: 32, height: 32)
                }
                .accessibilityLabel("Share")
                .accessibilityIdentifier("demo.share")
                Image(systemName: "list.bullet")
            }
            .font(.title3)
            .padding(.top, 22)
            .padding(.bottom, 24)
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(LinearGradient(colors: [Color(red: 0.18, green: 0.36, blue: 0.43), Color(red: 0.06, green: 0.10, blue: 0.14)],
                                   startPoint: .top, endPoint: .bottom).ignoresSafeArea())
        .sheet(isPresented: $sharing) {
            PhoneTaggingShareSheet()
                .presentationDetents([.medium, .large])
                .ignoresSafeArea()
        }
    }
}

/// The Apple Music listener's player: Share beside the song's name, a volume slider, no round play button.
private struct PhoneTaggingMusicPlayer: View {
    @State private var sharing = false

    private func bar(_ filled: CGFloat) -> some View {
        Capsule().fill(.white.opacity(0.25)).frame(height: 7)
            .overlay(alignment: .leading) { Capsule().fill(.white.opacity(0.8)).frame(width: filled, height: 7) }
    }

    var body: some View {
        VStack(spacing: 0) {
            Capsule().fill(.white.opacity(0.4)).frame(width: 60, height: 5).padding(.top, 10)
            Spacer(minLength: 28)
            Image(uiImage: PhoneTaggingDemo.cover)
                .resizable()
                .aspectRatio(1, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .shadow(color: .black.opacity(0.3), radius: 20, y: 10)
            Spacer(minLength: 28)
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(PhoneTaggingDemo.title).font(.title3.weight(.semibold))
                    Text(PhoneTaggingDemo.artist).font(.title3).foregroundStyle(.white.opacity(0.65))
                }
                Spacer()
                Button { sharing = true } label: {
                    Image(systemName: "square.and.arrow.up").font(.body.weight(.semibold)).frame(width: 34, height: 34)
                        .background(.white.opacity(0.18), in: Circle())
                }
                .accessibilityLabel("Share")
                .accessibilityIdentifier("demo.share")
            }
            bar(110).padding(.top, 24)
            HStack {
                Text("1:12")
                Spacer()
                Text("-2:31")
            }
            .font(.caption.weight(.medium).monospacedDigit())
            .foregroundStyle(.white.opacity(0.6))
            .padding(.top, 8)
            HStack(spacing: 58) {
                Image(systemName: "backward.fill").font(.title)
                Image(systemName: "pause.fill").font(.system(size: 44))
                Image(systemName: "forward.fill").font(.title)
            }
            .padding(.top, 22)
            HStack(spacing: 12) {
                Image(systemName: "speaker.fill").font(.caption)
                bar(170)
                Image(systemName: "speaker.wave.3.fill").font(.caption)
            }
            .foregroundStyle(.white.opacity(0.7))
            .padding(.top, 34)
            HStack {
                Image(systemName: "quote.bubble")
                Spacer()
                Image(systemName: "airplayaudio")
                Spacer()
                Image(systemName: "list.bullet")
            }
            .font(.title3)
            .foregroundStyle(.white.opacity(0.7))
            .padding(.horizontal, 36)
            .padding(.top, 30)
            .padding(.bottom, 20)
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 30)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(LinearGradient(colors: [Color(red: 0.42, green: 0.33, blue: 0.29), Color(red: 0.13, green: 0.20, blue: 0.25)],
                                   startPoint: .top, endPoint: .bottom).ignoresSafeArea())
        .sheet(isPresented: $sharing) {
            PhoneTaggingShareSheet()
                .presentationDetents([.medium, .large])
                .ignoresSafeArea()
        }
    }
}

private struct PhoneTaggingShareSheet: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [SharedSong()], applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

/// Shares the link with its own title and cover, so iOS looks nothing up.
private final class SharedSong: NSObject, UIActivityItemSource {
    func activityViewControllerPlaceholderItem(_ controller: UIActivityViewController) -> Any { PhoneTaggingDemo.link }

    func activityViewController(_ controller: UIActivityViewController, itemForActivityType type: UIActivity.ActivityType?) -> Any? {
        PhoneTaggingDemo.link
    }

    func activityViewControllerLinkMetadata(_ controller: UIActivityViewController) -> LPLinkMetadata? {
        let metadata = LPLinkMetadata()
        metadata.originalURL = PhoneTaggingDemo.link
        metadata.url = PhoneTaggingDemo.link
        metadata.title = "\(PhoneTaggingDemo.title) · \(PhoneTaggingDemo.artist)"
        metadata.iconProvider = NSItemProvider(object: PhoneTaggingDemo.cover)
        return metadata
    }
}
#endif
