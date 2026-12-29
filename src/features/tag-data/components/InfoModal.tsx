import React, { useEffect, useState } from "react";
import { Portal } from "@/components/ui";
import communityPerspectivesScreenshot from "@/assets/communityPerspectivesScreenshot";
import styles from "./InfoModal.module.css";
import { PhoneTaggingGuide } from "@/features/phone-app";
import packageJson from "@/package";
import { isUpgradedSince } from "@/features/onboarding/installedVersion";
import { showFirstRunTipsAgain } from "@/features/onboarding/firstRunTips";
import { INSTALLER_RELEASES_URL } from "@/features/update-check";

import {
  faBook,
  faBaby,
  faTag,
  faStar,
  faRocket,
  faTimes,
  faBrain,
  faBug,
  faWandMagicSparkles,
  faMusic,
  faLock,
  faBox,
  faHardDrive,
  faSearch,
  faBullseye,
  faComments,
  faSmile,
  faGuitar,
  faDownload,
  faCheckCircle,
  faCommentDots,
  faArrowUpRightFromSquare,
  faLightbulb,
  faChartBar,
  faBullhorn,
  faBolt,
  faFilter,
  faCoffee,
  faKeyboard,
  faCompactDisc,
  faMobileScreenButton,
  faFolderTree,
  faSliders,
  faShareNodes,
  faUsers,
  faCloudArrowUp,
  faHeart,
  faPlay,
  faUser,
  faBoxOpen,
  faPeopleGroup,
  faListCheck,
  faLayerGroup,
  faSeedling,
  faShieldHalved,
} from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faGithub,
  faDiscord,
  faWindows,
} from "@fortawesome/free-brands-svg-icons";

interface InfoModalProps {
  onClose: () => void;
  initialSection?: string;
}

const LATEST_WHATS_NEW_VERSION = "3.4.4";
const WHATS_NEW_SEEN_VERSION_KEY = "tagify:info-modal:whats-new-seen-version";

// What's New is marked NEW only for people who had Tagify before these notes' version.
const hasSeenLatestWhatsNew = () => {
  try {
    return (
      localStorage.getItem(WHATS_NEW_SEEN_VERSION_KEY) ===
        LATEST_WHATS_NEW_VERSION ||
      !isUpgradedSince(LATEST_WHATS_NEW_VERSION, packageJson.version)
    );
  } catch {
    return false;
  }
};

const InfoModal: React.FC<InfoModalProps> = ({
  onClose,
  initialSection = "whats-new",
}) => {
  const [activeSection, setActiveSection] = useState(initialSection);
  const [hasSeenWhatsNew, setHasSeenWhatsNew] = useState(hasSeenLatestWhatsNew);
  const [isCommunityPreviewOpen, setIsCommunityPreviewOpen] = useState(false);

  useEffect(() => {
    if (!isCommunityPreviewOpen) {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsCommunityPreviewOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isCommunityPreviewOpen]);

  const sections = [
    { id: "whats-new", title: "What's New", icon: faBullhorn },
    { id: "overview", title: "Overview", icon: faBook },
    { id: "phone-tagging", title: "Phone Tagging", icon: faMobileScreenButton },
    { id: "getting-started", title: "Getting Started", icon: faBaby },
    { id: "tagging", title: "Tagging System", icon: faTag },
    { id: "features", title: "Features", icon: faStar },
    { id: "shortcuts", title: "Shortcuts", icon: faKeyboard },
    { id: "installer", title: "Installer", icon: faDownload },
    { id: "roadmap", title: "What's Coming", icon: faRocket },
  ];

  const getReleaseUrl = (version: string) => {
    return `https://github.com/alexk218/tagify/releases/tag/v${version}`;
  };

  const isMac = navigator.platform.toUpperCase().indexOf("MAC") >= 0;
  const modKey = isMac ? "Cmd" : "Ctrl";
  const shouldHighlightWhatsNew = !hasSeenWhatsNew;

  const handleSectionClick = (sectionId: string) => {
    if (sectionId === "whats-new" && !hasSeenWhatsNew) {
      try {
        localStorage.setItem(
          WHATS_NEW_SEEN_VERSION_KEY,
          LATEST_WHATS_NEW_VERSION,
        );
      } catch {
        // Ignore storage failures; the current session can still clear the badge.
      }

      setHasSeenWhatsNew(true);
    }

    setActiveSection(sectionId);
  };

  return (
    <Portal>
      <div className={styles.modalOverlay} onClick={onClose}>
        <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
          <div className={styles.modalHeader}>
            <h2 className={styles.modalTitle}>
              <span className={styles.titleIcon}>
                <FontAwesomeIcon icon={faTag} />
              </span>
              Tagify Guide
            </h2>
            <button className={styles.closeButton} onClick={onClose}>
              <FontAwesomeIcon icon={faTimes} />
            </button>
          </div>

          <div className={styles.modalContent}>
            {/* Navigation Sidebar */}
            <div className={styles.sidebar}>
              <nav className={styles.navigation}>
                {sections.map((section) => (
                  <button
                    key={section.id}
                    className={`${styles.navButton} ${
                      activeSection === section.id ? styles.navButtonActive : ""
                    }`}
                    onClick={() => handleSectionClick(section.id)}
                  >
                    <span className={styles.navIcon}>
                      <FontAwesomeIcon icon={section.icon} />
                    </span>
                    <span className={styles.navText}>{section.title}</span>
                    {section.id === "whats-new" && shouldHighlightWhatsNew && (
                      <span className={styles.newIndicator}>New</span>
                    )}
                  </button>
                ))}
              </nav>
            </div>

            {/* Content Area */}
            <div className={styles.content}>
              {activeSection === "overview" && (
                <div className={styles.section}>
                  <h3 className={styles.sectionTitle}>Welcome to Tagify!</h3>
                  <p className={styles.text}>
                    Tagify is a powerful music organization tool that transforms
                    how you manage your Spotify library.
                    <br />
                    Tag your tracks with a star rating, energy rating, and your
                    own custom tags.
                    <br />
                    Create playlists by filtering your tagged tracks based on
                    your own custom tags.
                  </p>

                  <div className={styles.featureGrid}>
                    <div className={styles.featureCard}>
                      <div className={styles.featureIcon}>
                        <FontAwesomeIcon icon={faTag} />
                      </div>
                      <h4>Custom Tagging</h4>
                      <p>
                        Organize tracks with custom categories like mood, genre,
                        energy, and context
                      </p>
                    </div>
                    <div className={styles.featureCard}>
                      <div className={styles.featureIcon}>
                        <FontAwesomeIcon icon={faStar} />
                      </div>
                      <h4>Rating System</h4>
                      <p>
                        Rate tracks from 1-5 stars and set energy levels from
                        1-10
                      </p>
                    </div>
                    <div className={styles.featureCard}>
                      <div className={styles.featureIcon}>
                        <FontAwesomeIcon icon={faSearch} />
                      </div>
                      <h4>Advanced Filtering</h4>
                      <p>
                        Find the perfect tracks using multiple filters and smart
                        search
                      </p>
                    </div>
                    <div className={styles.featureCard}>
                      <div className={styles.featureIcon}>
                        <FontAwesomeIcon icon={faBrain} />
                      </div>
                      <h4>Smart Playlists</h4>
                      <p>
                        Automatically sync tracks to playlists based on your
                        tags and criteria
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {activeSection === "whats-new" && (
                <div className={styles.section}>
                  <div className={styles.whatsNewHeader}>
                    <h3 className={styles.sectionTitle}><a href={getReleaseUrl("3.4.4")} target="_blank" rel="noopener noreferrer">What's new in Tagify 3.4.4</a></h3>
                  </div>
                  <ul className={styles.compactUpdates}>
                    {[
                      { title: "No more double songs", description: "tag a song on your phone and your Smart Playlists only add it once.", icon: faMobileScreenButton },
                      { title: "Paste a list of tags", description: "copy genres from anywhere into Search tags and add them all in one click.", icon: faListCheck },
                      { title: "Safer backups", description: "see what changes before you import, and undo it after.", icon: faShieldHalved },
                      { title: "More starter tags", description: "Add a pack has moods, musical elements and usage tags now, not just genres.", icon: faBoxOpen },
                      { title: "Less CPU and battery", description: "some playlists had Tagify rechecking the same songs non-stop.", icon: faBolt },
                    ].map(({ title, description, icon }) => (
                      <li key={title} className={styles.compactUpdate}>
                        <FontAwesomeIcon icon={icon} className={styles.compactUpdateIcon} aria-hidden="true" />
                        <div className={styles.compactUpdateCopy}>
                          <h4 className={styles.compactUpdateTitle}>{title}</h4>
                          <p className={styles.compactUpdateDescription}>{description}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}><span>What's New in Tagify 3.4.3</span></summary>
                    <div>
                  {/* TAGIFY 3.4.3 */}
                  <div className={styles.whatsNewHeader}>
                    <h3 className={styles.sectionTitle}><a href={getReleaseUrl("3.4.3")} target="_blank" rel="noopener noreferrer">What's new in Tagify 3.4.3</a></h3>
                  </div>
                  <ul className={styles.compactUpdates}>
                    {[
                      { title: "Way faster on big libraries", description: "Albums opens in seconds, tagging and scrolling about twice as fast.", icon: faRocket },
                      { title: "Sort by Tag count", description: "find your least-tagged songs.", icon: faFilter },
                      { title: "Smart Playlists follow your phone", description: "songs you tag on your phone or Community join them too.", icon: faMobileScreenButton },
                      { title: "New taste packs", description: "Punk & Hardcore, Classical and more, plus eight new mood tags.", icon: faBoxOpen },
                      { title: "To Tag is a switch now", description: "turn it on in Settings. Already using it? It stays on.", icon: faListCheck },
                    ].map(({ title, description, icon }) => (
                      <li key={title} className={styles.compactUpdate}>
                        <FontAwesomeIcon icon={icon} className={styles.compactUpdateIcon} aria-hidden="true" />
                        <div className={styles.compactUpdateCopy}>
                          <h4 className={styles.compactUpdateTitle}>{title}</h4>
                          <p className={styles.compactUpdateDescription}>{description}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                    </div>
                  </details>
                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}><span>What's New in Tagify 3.4.2</span></summary>
                    <div>
                  {/* TAGIFY 3.4.2 */}
                  <div className={styles.whatsNewHeader}>
                    <h3 className={styles.sectionTitle}><a href={getReleaseUrl("3.4.2")} target="_blank" rel="noopener noreferrer">What's new in Tagify 3.4.2</a></h3>
                  </div>
                  <ul className={styles.compactUpdates}>
                    {[
                      { title: "One place for others' songs", description: "Tagged by others has Your songs and New to you.", icon: faPeopleGroup },
                      { title: "Filters there too", description: "pick tags from a Filters menu and they filter both lists.", icon: faFilter },
                      { title: "Tags in more than one group", description: "(Distortion AND Crunchy) OR (Distortion AND Overdrive) works now.", icon: faLayerGroup },
                      { title: "Faster on big libraries", description: "quicker edits, and renamed tags show up right away.", icon: faRocket },
                    ].map(({ title, description, icon }) => (
                      <li key={title} className={styles.compactUpdate}>
                        <FontAwesomeIcon icon={icon} className={styles.compactUpdateIcon} aria-hidden="true" />
                        <div className={styles.compactUpdateCopy}>
                          <h4 className={styles.compactUpdateTitle}>{title}</h4>
                          <p className={styles.compactUpdateDescription}>{description}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                    </div>
                  </details>
                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}><span>What's New in Tagify 3.4.1</span></summary>
                    <div>
                  {/* TAGIFY 3.4.1 */}
                  <div className={styles.whatsNewHeader}>
                    <h3 className={styles.sectionTitle}><a href={getReleaseUrl("3.4.1")} target="_blank" rel="noopener noreferrer">What's new in Tagify 3.4.1</a></h3>
                  </div>
                  <ul className={styles.compactUpdates}>
                    {[
                      { title: "Community in Tagify", description: "see what everyone else tagged, using your own filters.", icon: faPeopleGroup },
                      { title: "To Tag list", description: "save songs for later and tick them off.", icon: faListCheck },
                      { title: "Calmer Filters", description: 'plus "Any Mood" / "No Mood".', icon: faFilter },
                      { title: "Local files", description: "go into your playlists now.", icon: faHardDrive },
                      { title: "New here?", description: "Tagify asks what you listen to and sets up tags that fit.", icon: faSeedling },
                      { title: "Tag from your iPhone", description: "Share a song in Spotify, pick Tagify.", icon: faMobileScreenButton },
                    ].map(({ title, description, icon }) => (
                      <li key={title} className={styles.compactUpdate}>
                        <FontAwesomeIcon icon={icon} className={styles.compactUpdateIcon} aria-hidden="true" />
                        <div className={styles.compactUpdateCopy}>
                          <h4 className={styles.compactUpdateTitle}>{title}</h4>
                          <p className={styles.compactUpdateDescription}>{description}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                    </div>
                  </details>
                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}><span>What's New in Tagify 3.4.0</span></summary>
                    <div>
                  {/* TAGIFY 3.4.0 */}
                  <div className={styles.whatsNewHeader}>
                    <h3 className={styles.sectionTitle}><a href={getReleaseUrl("3.4.0")} target="_blank" rel="noopener noreferrer">What's new in Tagify 3.4.0</a></h3>
                  </div>
                  <ul className={styles.compactUpdates}>
                    {[
                      { title: "Tagged by others", description: "songs in your library other members tagged, right in your track list.", icon: faPeopleGroup },
                      { title: "Album covers in your track list", description: 'covers next to every song; sort by "Most tagged by others" or filter to songs others tagged.', icon: faCompactDisc },
                      { title: "Smart Playlists with Community", description: "one list with Community when you're connected.", icon: faUsers },
                      { title: "Tag Manager and more", description: "select many tags at once, see long names, Most Used sort.", icon: faFolderTree },
                    ].map(({ title, description, icon }) => (
                      <li key={title} className={styles.compactUpdate}>
                        <FontAwesomeIcon icon={icon} className={styles.compactUpdateIcon} aria-hidden="true" />
                        <div className={styles.compactUpdateCopy}>
                          <h4 className={styles.compactUpdateTitle}>{title}</h4>
                          <p className={styles.compactUpdateDescription}>{description}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                    </div>
                  </details>
                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}><span>What's New in Tagify 3.3.5</span></summary>
                    <div>
                  {/* TAGIFY 3.3.5 */}
                  <div className={styles.whatsNewHeader}>
                    <h3 className={styles.sectionTitle}><a href={getReleaseUrl("3.3.5")} target="_blank" rel="noopener noreferrer">What's new in Tagify 3.3.5</a></h3>
                  </div>
                  <ul className={styles.compactUpdates}>
                    {[
                      { title: "Length and Released filters", description: "filter songs and Smart Playlists by length and release year.", icon: faFilter },
                      { title: "Same filters on Community", description: "they cover your whole library in My library and Smart playlists.", icon: faUsers },
                      { title: "Faster Smart Playlists", description: "the window stays quick with big libraries.", icon: faBolt },
                    ].map(({ title, description, icon }) => (
                      <li key={title} className={styles.compactUpdate}>
                        <FontAwesomeIcon icon={icon} className={styles.compactUpdateIcon} aria-hidden="true" />
                        <div className={styles.compactUpdateCopy}>
                          <h4 className={styles.compactUpdateTitle}>{title}</h4>
                          <p className={styles.compactUpdateDescription}>{description}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                    </div>
                  </details>
                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}><span>What's New in Tagify 3.3.4</span></summary>
                    <div>
                  {/* TAGIFY 3.3.4 */}
                  <div className={styles.whatsNewHeader}>
                    <h3 className={styles.sectionTitle}><a href={getReleaseUrl("3.3.4")} target="_blank" rel="noopener noreferrer">What's new in Tagify 3.3.4</a></h3>
                  </div>
                  <ul className={styles.compactUpdates}>
                    {[
                      { title: "Taste packs", description: 'pick tags that fit your music, in "Tag your first song" or Tag Manager.', icon: faBoxOpen },
                      { title: "Members already tagged", description: "see and add the tags Community members agree on.", icon: faPeopleGroup },
                      { title: "Fresher starter tags", description: "new libraries start closer to how people really tag.", icon: faSeedling },
                      { title: "Safer Community reconnect", description: "approve reconnecting on Community with a code.", icon: faShieldHalved },
                    ].map(({ title, description, icon }) => (
                      <li key={title} className={styles.compactUpdate}>
                        <FontAwesomeIcon icon={icon} className={styles.compactUpdateIcon} aria-hidden="true" />
                        <div className={styles.compactUpdateCopy}>
                          <h4 className={styles.compactUpdateTitle}>{title}</h4>
                          <p className={styles.compactUpdateDescription}>{description}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                    </div>
                  </details>
                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}><span>What's New in Tagify 3.3.3</span></summary>
                    <div>
                  {/* TAGIFY 3.3.3 */}
                  <div className={styles.whatsNewHeader}>
                    <h3 className={styles.sectionTitle}><a href={getReleaseUrl("3.3.3")} target="_blank" rel="noopener noreferrer">What's new in Tagify 3.3.3</a></h3>
                  </div>
                  <ul className={styles.compactUpdates}>
                    {[
                      { title: "Community tags in Now Playing", description: "see how many people tagged the song and what they tagged.", icon: faUsers },
                      { title: "Pick your playlists", description: "choose which playlists go to Community.", icon: faFolderTree },
                      { title: "Smart Playlists fixes", description: "they now follow tags from Community and other computers, and big backups restore.", icon: faBrain },
                    ].map(({ title, description, icon }) => (
                      <li key={title} className={styles.compactUpdate}>
                        <FontAwesomeIcon icon={icon} className={styles.compactUpdateIcon} aria-hidden="true" />
                        <div className={styles.compactUpdateCopy}>
                          <h4 className={styles.compactUpdateTitle}>{title}</h4>
                          <p className={styles.compactUpdateDescription}>{description}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                    </div>
                  </details>
                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}><span>What's New in Tagify 3.3.2</span></summary>
                    <div>
                  {/* TAGIFY 3.3.2 */}
                  <div className={styles.whatsNewHeader}>
                    <h3 className={styles.sectionTitle}><a href={getReleaseUrl("3.3.2")} target="_blank" rel="noopener noreferrer">What's new in Tagify 3.3.2</a></h3>
                  </div>
                  <p className={styles.text}>Community &lt;-&gt; Spotify on steroids</p>
                  <ul className={styles.compactUpdates}>
                    {[
                      { title: "Send your Spotify library", description: "your Liked Songs and playlists, in their folders, so you can tag them on the website, even from your phone.", icon: faCloudArrowUp },
                      { title: "Save songs from Community", description: "click ⊕ next to a song and Tagify adds it to your Liked Songs.", icon: faHeart },
                      { title: "Play in your Spotify", description: "choose My Spotify app in Community's player.", icon: faPlay },
                      { title: "Artist names are back", description: "songs you share show their artists again.", icon: faUser },
                    ].map(({ title, description, icon }) => (
                      <li key={title} className={styles.compactUpdate}>
                        <FontAwesomeIcon icon={icon} className={styles.compactUpdateIcon} aria-hidden="true" />
                        <div className={styles.compactUpdateCopy}>
                          <h4 className={styles.compactUpdateTitle}>{title}</h4>
                          <p className={styles.compactUpdateDescription}>{description}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                    </div>
                  </details>
                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}><span>What's New in Tagify 3.3.1</span></summary>
                    <div>
                  {/* TAGIFY 3.3.1 */}
                  <div className={styles.whatsNewHeader}>
                    <h3 className={styles.sectionTitle}><a href={getReleaseUrl("3.3.1")} target="_blank" rel="noopener noreferrer">What's new in Tagify 3.3.1</a></h3>
                  </div>
                  <p className={styles.text}>Quick fix release!</p>
                  <ul className={styles.compactUpdates}>
                    {[
                      { title: "Albums load again", description: "no more “Unknown Album” or pauses.", icon: faCompactDisc },
                      { title: "Private playlists", description: "private unless you tick Public playlist.", icon: faLock },
                      { title: "Shared Smart Playlists", description: "work again.", icon: faShareNodes },
                    ].map(({ title, description, icon }) => (
                      <li key={title} className={styles.compactUpdate}>
                        <FontAwesomeIcon icon={icon} className={styles.compactUpdateIcon} aria-hidden="true" />
                        <div className={styles.compactUpdateCopy}>
                          <h4 className={styles.compactUpdateTitle}>{title}</h4>
                          <p className={styles.compactUpdateDescription}>{description}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                    </div>
                  </details>
                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}><span>What's New in Tagify 3.3.0</span></summary>
                    <div>
                  {/* TAGIFY 3.3.0 */}
                  <div className={styles.whatsNewHeader}>
                    <h3 className={styles.sectionTitle}><a href={getReleaseUrl("3.3.0")} target="_blank" rel="noopener noreferrer">What's new in Tagify 3.3.0</a></h3>
                  </div>
                  <p className={styles.text}>This one is all about Tagify and <a href="https://tagify.fm" target="_blank" rel="noopener noreferrer">Tagify Community</a> working together!</p>
                  <ul className={styles.compactUpdates}>
                    {[
                      { title: "Tag names other people use", description: "when you name a new tag, Tagify suggests the names other members already use and points out near-duplicates.", icon: faTag },
                      { title: "Share your tags from Sync", description: "see if your profile is public, and publish, keep private or stop sharing right there.", icon: faShareNodes },
                      { title: "Every Community tag", description: "the Community tab in Tag Manager goes through the whole catalog, and the people who share a tag you save get a thank-you.", icon: faUsers },
                      { title: "Lighter sync", description: "fewer backups and connections while you tag, and big library resets work now.", icon: faBolt },
                    ].map(({ title, description, icon }) => (
                      <li key={title} className={styles.compactUpdate}>
                        <FontAwesomeIcon icon={icon} className={styles.compactUpdateIcon} aria-hidden="true" />
                        <div className={styles.compactUpdateCopy}>
                          <h4 className={styles.compactUpdateTitle}>{title}</h4>
                          <p className={styles.compactUpdateDescription}>{description}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <p className={styles.text}><strong>Heads up:</strong> tag search now only finds your existing tags. Create new ones from the now-playing popup or Manage Tags.</p>
                    </div>
                  </details>
                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}><span>What's New in Tagify 3.2.0</span></summary>
                    <div>
                  {/* TAGIFY 3.2.0 */}
                  <div className={styles.whatsNewHeader}>
                    <h3 className={styles.sectionTitle}><a href={getReleaseUrl("3.2.0")} target="_blank" rel="noopener noreferrer">What's New in Tagify 3.2.0</a></h3>
                  </div>
                  <p className={styles.text}>New Stats, quicker tagging and more reliable Smart Playlists.</p>
                  <h4 className={styles.featureTitle}>See the music behind your stats</h4>
                  <p className={styles.text}>Explore your tagging calendar, streaks, favorite tags, ratings, artists, tempo, energy and musical keys. Open a chart’s songs to search, play or turn them into a playlist.</p>
                  <p className={styles.text}>You can also choose to share your tagging calendar, longest streak, average rating and favorite tag pairs on your <a href="https://tagify.fm" target="_blank" rel="noopener noreferrer">Tagify Community profile</a>!</p>
                  <h4 className={styles.featureTitle}>Your tags follow matching releases</h4>
                  <p className={styles.text}>Spotify often has multiple releases of the same recording, like a single and an album release. Tagify detects matching copies and keeps your tags, ratings and energy consistent across them.</p>
                  <p className={styles.text}>+ other minor bug fixes!</p>
                  <p className={styles.text}>Thanks to everyone who tested and reported problems!</p>
                    </div>
                  </details>
                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}><span>What's New in Tagify 3.1.0</span></summary>
                    <div>
                  {/* TAGIFY 3.1.0 */}
                  <div className={styles.whatsNewHeader}>
                    <h3 className={styles.sectionTitle}>
                      <a href={getReleaseUrl("3.1.0")} target="_blank" rel="noopener noreferrer">
                        What's New in Tagify 3.1.0
                      </a>
                    </h3>
                  </div>
                  <p className={styles.text}>lots in here since 3.0.0, so i'm calling this 3.1!</p>
                  <ul className={styles.compactUpdates}>
                    {[
                      { title: "Private notes", description: "add notes on songs, albums, artists and playlists!!", icon: faCommentDots },
                      { title: "Undo / redo", description: "undo / redo for song edits and bulk tagging, next to settings", icon: faKeyboard },
                      { title: "Matching songs", description: "matching copies of the same song now share tags, ratings and energy", icon: faMusic },
                      { title: "New Mac installer", description: "installs, updates and repairs tagify + spicetify, and can block spotify auto-updates", icon: faDownload },
                    ].map(({ title, description, icon }) => (
                      <li key={title} className={styles.compactUpdate}>
                        <FontAwesomeIcon icon={icon} className={styles.compactUpdateIcon} aria-hidden="true" />
                        <div className={styles.compactUpdateCopy}>
                          <h4 className={styles.compactUpdateTitle}>{title}</h4>
                          <p className={styles.compactUpdateDescription}>{description}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <p className={styles.text}>
                    fixed the spotify lag, plus lots of fixes for tags going missing during background updates and cloud sync.
                  </p>
                  <p className={styles.text}>
                    <a href={INSTALLER_RELEASES_URL} target="_blank" rel="noopener noreferrer">download the Mac installer on GitHub</a>
                  </p>
                    </div>
                  </details>
                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}>
                      <span>What's New in Tagify 3.0.0</span>
                    </summary>
                    <div>
                  {/* TAGIFY 3.0.0 */}
                  <div className={styles.whatsNewHeader}>
                    <h3 className={styles.sectionTitle}>
                      <a
                        href={getReleaseUrl("3.0.0")}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        What's New in Tagify 3.0.0
                      </a>
                    </h3>
                  </div>

                  <div
                    className={styles.featureGroup}
                  >
                    <div className={styles.featureHeader}>
                      <span className={styles.featureIcon}>
                        <FontAwesomeIcon icon={faComments} />
                      </span>
                      <h4 className={styles.featureTitle}>Tagify Community</h4>
                      <span className={styles.primaryFeatureBadge}>
                        The big update
                      </span>
                    </div>
                    <div className={styles.primaryFeatureContent}>
                      <div className={styles.primaryFeatureCopy}>
                        <p className={styles.featureDescription}>
                          Keep your music organization safe, discover useful
                          ideas from other listeners, and share as much or as
                          little as you want.
                        </p>
                        <ul className={styles.primaryFeatureList}>
                          <li>
                            <FontAwesomeIcon
                              className={styles.primaryFeatureCheck}
                              icon={faCheckCircle}
                              aria-hidden="true"
                            />
                            See Community perspectives on tracks you already
                            tagged and compare your organization with tags
                            shared by other listeners.
                          </li>
                          <li>
                            <FontAwesomeIcon
                              className={styles.primaryFeatureCheck}
                              icon={faCheckCircle}
                              aria-hidden="true"
                            />
                            Open Manage Tags and choose Community to browse and
                            import tags other people have applied to their
                            tracks.
                          </li>
                          <li>
                            <FontAwesomeIcon
                              className={styles.primaryFeatureCheck}
                              icon={faCheckCircle}
                              aria-hidden="true"
                            />
                            If Spotify ever clears your Tagify data, restore
                            your tags, ratings, Smart Playlists, and settings
                            from your Community cloud backup—so your
                            organization stays protected and you never have to
                            start over.
                          </li>
                          <li>
                            <FontAwesomeIcon
                              className={styles.primaryFeatureCheck}
                              icon={faCheckCircle}
                              aria-hidden="true"
                            />
                            Share your tags and explore public profiles while
                            choosing what stays private.
                          </li>
                        </ul>
                        <a
                          className={styles.primaryFeatureLink}
                          href="https://tagify.fm"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Visit Tagify Community
                          <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
                        </a>
                      </div>
                      <figure className={styles.communityPerspectivesPreview}>
                        <button
                          type="button"
                          className={styles.communityPerspectivesPreviewButton}
                          aria-label="View the Community perspectives example at full size"
                          onClick={() => setIsCommunityPreviewOpen(true)}
                        >
                          <img
                            src={communityPerspectivesScreenshot}
                            alt="Community perspectives showing another listener's public tags on a tagged track"
                            loading="lazy"
                          />
                          <span className={styles.communityPerspectivesZoomHint}>
                            Click to enlarge
                          </span>
                        </button>
                        <figcaption>
                          Click the preview for a closer look.
                        </figcaption>
                      </figure>
                    </div>
                  </div>

                  <div className={styles.featureGroup}>
                    <div className={styles.featureHeader}>
                      <span className={styles.featureIcon}>
                        <FontAwesomeIcon icon={faMobileScreenButton} />
                      </span>
                      <h4 className={styles.featureTitle}>
                        Tag Songs from Your Phone
                      </h4>
                    </div>
                    <p className={styles.featureDescription}>
                      Add a song to an active Smart Playlist from Spotify on
                      your phone. When Tagify is running on your computer, it
                      applies that playlist's tags, rating, and energy, then
                      tells you exactly what changed.
                    </p>
                  </div>

                  <ul className={styles.compactUpdates}>
                    {[
                      {
                        title: "Album Averages",
                        description: "See an album's average track rating and energy.",
                        icon: faCompactDisc,
                      },
                      {
                        title: "Nested Folders",
                        description: "Organize your tags into folders and subfolders.",
                        icon: faFolderTree,
                      },
                      {
                        title: "Spotify Display Choices",
                        description:
                          "Choose stars, energy, tags, or a combined view for Spotify's track lists and playbar.",
                        icon: faSliders,
                      },
                      {
                        title: "Smart Playlist Sharing",
                        description:
                          "Share your Smart Playlist rules so others can create their own playlists.",
                        icon: faShareNodes,
                      },
                    ].map(({ title, description, icon }) => (
                      <li key={title} className={styles.compactUpdate}>
                        <FontAwesomeIcon
                          icon={icon}
                          className={styles.compactUpdateIcon}
                          aria-hidden="true"
                        />
                        <div className={styles.compactUpdateCopy}>
                          <h4 className={styles.compactUpdateTitle}>{title}</h4>
                          <p className={styles.compactUpdateDescription}>
                            {description}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>

                    </div>
                  </details>

                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}>
                      <span>What's New in Tagify 2.5.0</span>
                      <a
                        href={getReleaseUrl("2.5.0")}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.releaseSummaryLink}
                        onClick={(event) => event.stopPropagation()}
                      >
                        View release
                        <FontAwesomeIcon
                          icon={faArrowUpRightFromSquare}
                          className={styles.externalLinkIcon}
                        />
                      </a>
                    </summary>

                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faStar} />
                        </span>
                        <h4 className={styles.featureTitle}>
                          Inline Ratings &amp; Tags
                        </h4>
                      </div>
                      <p className={styles.featureDescription}>
                        Rate, tag, and bulk edit tracks directly from Spotify's
                        track lists.
                      </p>
                    </div>
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faWandMagicSparkles} />
                        </span>
                        <h4 className={styles.featureTitle}>
                          Color Collections
                        </h4>
                      </div>
                      <p className={styles.featureDescription}>
                        Organize saved colors into collections, then reorder,
                        import, or export them.
                      </p>
                    </div>
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faFilter} />
                        </span>
                        <h4 className={styles.featureTitle}>
                          Filters &amp; Albums
                        </h4>
                      </div>
                      <p className={styles.featureDescription}>
                        Use the same filters across Tagify, with an Albums view
                        for managing whole albums.
                      </p>
                    </div>
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faComments} />
                        </span>
                        <h4 className={styles.featureTitle}>
                          Community Requests
                        </h4>
                      </div>
                      <p className={styles.featureDescription}>
                        Submit ideas and bugs in Discord, follow their progress,
                        and test the changes.
                      </p>
                    </div>
                  </details>

                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}>
                      <span>What's New in Tagify 2.4.0</span>
                      <a
                        href={getReleaseUrl("2.4.0")}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.releaseSummaryLink}
                        onClick={(event) => event.stopPropagation()}
                      >
                        View release
                        <FontAwesomeIcon
                          icon={faArrowUpRightFromSquare}
                          className={styles.externalLinkIcon}
                        />
                      </a>
                    </summary>

                    {/* TAGIFY 2.4.0 */}

                    {/* Album and Artist Tagging */}
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faMusic} />
                        </span>
                        <h4 className={styles.featureTitle}>
                          Tag Albums and Artists
                        </h4>
                      </div>
                      <p className={styles.featureDescription}>
                        You can finally tag <strong>albums</strong> and{" "}
                        <strong>artists</strong>!
                      </p>
                    </div>

                    {/* Complex Filtering */}
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faFilter} />
                        </span>
                        <h4 className={styles.featureTitle}>
                          Complex Filtering
                        </h4>
                      </div>
                      <p className={styles.featureDescription}>
                        Mix AND/OR in a single formula (e.g., Tag1 && (Tag2 ||
                        Tag3)) for more powerful and flexible filtering of your
                        tracks and playlists.
                      </p>
                    </div>

                    {/* Improved Tag Management */}
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faTag} />
                        </span>
                        <h4 className={styles.featureTitle}>
                          Improved Tag Management
                        </h4>
                      </div>
                      <p className={styles.featureDescription}>
                        Managing your tag system is now much more flexible. You
                        can add <strong>accent colors</strong> to tags, and move
                        tags across categories and subcategories.
                      </p>
                    </div>

                    {/* Automatic Backups */}
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faDownload} />
                        </span>
                        <h4 className={styles.featureTitle}>
                          Automatic Backups
                        </h4>
                      </div>
                      <p className={styles.featureDescription}>
                        Tagify can now automatically create periodic backups of
                        your tag data, helping protect your music organization
                        if Spotify or Spicetify clears local app storage.
                      </p>
                    </div>
                  </details>

                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}>
                      <span>What's New in Tagify 2.3.0</span>
                      <a
                        href={getReleaseUrl("2.3.0")}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.releaseSummaryLink}
                        onClick={(event) => event.stopPropagation()}
                      >
                        View release
                        <FontAwesomeIcon
                          icon={faArrowUpRightFromSquare}
                          className={styles.externalLinkIcon}
                        />
                      </a>
                    </summary>

                    {/* Faster Tag Data */}
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faHardDrive} />
                        </span>
                        <h4 className={styles.featureTitle}>
                          Much Faster Tag Data
                        </h4>
                      </div>
                      <p className={styles.featureDescription}>
                        Tagify now uses a much faster storage system behind the
                        scenes, making the app feel quicker across the board.
                        Compared with Tagify 2.2.0, performance is easily{" "}
                        <strong>5x faster</strong>, and you can now tag far more
                        tracks without running into the old storage limits.
                      </p>
                    </div>

                    {/* Smart Playlists Improvements */}
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faBrain} />
                        </span>
                        <h4 className={styles.featureTitle}>
                          Smarter Smart Playlists
                        </h4>
                      </div>
                      <p className={styles.featureDescription}>
                        Smart playlists are now easier to use. Tracks now show a
                        clear indicator when they belong to a smart playlist,
                        and the smart playlist menu has been improved to feel
                        cleaner and easier to navigate.
                      </p>
                    </div>

                    {/* Camelot Keys */}
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faCompactDisc} />
                        </span>
                        <h4 className={styles.featureTitle}>Camelot Keys</h4>
                      </div>
                      <p className={styles.featureDescription}>
                        Tagify now shows <strong>Camelot keys</strong> for songs
                        and lets you filter your tagged tracks by them. This is
                        especially useful for DJs and anyone who wants to find
                        songs that mix well together harmonically.
                      </p>
                    </div>
                  </details>

                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}>
                      <span>What's New in Tagify 2.2.0</span>
                      <a
                        href={getReleaseUrl("2.2.0")}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.releaseSummaryLink}
                        onClick={(event) => event.stopPropagation()}
                      >
                        View release
                        <FontAwesomeIcon
                          icon={faArrowUpRightFromSquare}
                          className={styles.externalLinkIcon}
                        />
                      </a>
                    </summary>

                    {/* Tagify Installer */}
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faDownload} />
                        </span>
                        <h4 className={styles.featureTitle}>
                          Tagify Website & Installer
                        </h4>
                      </div>
                      <p className={styles.featureDescription}>
                        Introducing <strong>tagify.fm</strong> and{" "}
                        <strong>TagifyInstaller</strong> - a fully automated
                        installer for Spicetify & Tagify! No more command line
                        tinkering required.
                      </p>
                      <div className={styles.installerLinks}>
                        <a
                          href="https://tagify.fm"
                          target="_blank"
                          rel="noopener noreferrer"
                          className={styles.websiteLink}
                        >
                          tagify.fm
                          <FontAwesomeIcon
                            icon={faArrowUpRightFromSquare}
                            className={styles.externalLinkIcon}
                          />
                        </a>
                        <button
                          className={styles.learnMoreLink}
                          onClick={() => setActiveSection("installer")}
                        >
                          Learn More
                          <FontAwesomeIcon
                            icon={faArrowUpRightFromSquare}
                            className={styles.externalLinkIcon}
                          />
                        </button>
                      </div>
                    </div>

                    {/* Keyboard Shortcuts Feature */}
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faKeyboard} />
                        </span>
                        <h4 className={styles.featureTitle}>
                          Keyboard Shortcuts
                        </h4>
                      </div>
                      <p className={styles.featureDescription}>
                        Speed up your tagging workflow with new keyboard
                        shortcuts for star ratings, energy levels, and more.
                        Check out the{" "}
                        <button
                          className={styles.inlineLink}
                          onClick={() => setActiveSection("shortcuts")}
                        >
                          Shortcuts section
                        </button>{" "}
                        for the full list.
                      </p>
                    </div>

                    {/* Discord Community */}
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faDiscord} />
                        </span>
                        <h4 className={styles.featureTitle}>
                          Discord Community
                        </h4>
                      </div>
                      <p className={styles.featureDescription}>
                        Join the Tagify community on Discord! Get help, share
                        your setups, suggest features, and connect with other
                        Tagify users.
                      </p>
                      <a
                        href="https://discord.gg/C4qbPUbBKV"
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.discordLink}
                      >
                        <FontAwesomeIcon icon={faDiscord} />
                        Join our Discord
                        <FontAwesomeIcon
                          icon={faArrowUpRightFromSquare}
                          className={styles.externalLinkIcon}
                        />
                      </a>
                    </div>

                    {/* Bug Fixes */}
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faBug} />
                        </span>
                        <h4 className={styles.featureTitle}>Bug Fixes</h4>
                      </div>
                      <div className={styles.bugFixList}>
                        <div className={styles.bugFix}>
                          <span className={styles.bugFixIcon}>
                            <FontAwesomeIcon icon={faBolt} />
                          </span>
                          <div>
                            <strong>Stability improvements:</strong> Fixed
                            crashes that occurred on some users' devices
                          </div>
                        </div>
                      </div>
                    </div>
                  </details>

                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}>
                      <span>What's New in Tagify 2.1.0</span>
                      <a
                        href={getReleaseUrl("2.1.0")}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.releaseSummaryLink}
                        onClick={(event) => event.stopPropagation()}
                      >
                        View release
                        <FontAwesomeIcon
                          icon={faArrowUpRightFromSquare}
                          className={styles.externalLinkIcon}
                        />
                      </a>
                    </summary>

                    {/* Bulk Ratings Feature */}
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faStar} />
                        </span>
                        <h4 className={styles.featureTitle}>
                          Bulk Ratings & Energy
                        </h4>
                      </div>
                      <p className={styles.featureDescription}>
                        The bulk tagging interface now supports{" "}
                        <strong>star ratings</strong> and{" "}
                        <strong>energy levels</strong> in addition to tags.
                        Apply ratings to multiple tracks at once, or use track
                        locking to set individual ratings within bulk mode.
                      </p>

                      <div className={styles.usageInstructions}>
                        <strong>How to bulk tag:</strong> Select multiple tracks
                        in any playlist, right-click, and choose{" "}
                        <strong>"Bulk Tag"</strong> to open the bulk tagging
                        interface.
                      </div>
                    </div>
                  </details>

                  <details className={styles.releaseAccordion}>
                    <summary className={styles.releaseSummary}>
                      <span>What's New in Tagify 2.0.0</span>
                      <a
                        href={getReleaseUrl("2.0.0")}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.releaseSummaryLink}
                        onClick={(event) => event.stopPropagation()}
                      >
                        View release
                        <FontAwesomeIcon
                          icon={faArrowUpRightFromSquare}
                          className={styles.externalLinkIcon}
                        />
                      </a>
                    </summary>

                    {/* Smart Playlists Feature */}
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faBrain} />
                        </span>
                        <h4 className={styles.featureTitle}>Smart Playlists</h4>
                      </div>
                      <p className={styles.featureDescription}>
                        Create playlists that automatically stay up-to-date. Set
                        your criteria once, and every track you tag that matches
                        will be <strong>instantly added</strong> - no manual
                        playlist management needed!.
                      </p>

                      {/* Visual Tutorial */}
                      <div className={styles.visualTutorial}>
                        {/* Step 1: Creating Smart Playlist */}
                        <div className={styles.tutorialStep}>
                          <div className={styles.stepInfo}>
                            <div className={styles.stepBadge}>Step 1</div>
                            <div className={styles.stepDetails}>
                              <h6 className={styles.stepTitle}>
                                Define Your Smart Playlist
                              </h6>
                              <p className={styles.stepDesc}>
                                Choose your filters: star ratings, custom tags,
                                energy levels, or BPM ranges. <br />
                                This example uses <strong>5 star</strong> tracks
                                tagged <strong>Disco</strong>.
                              </p>
                            </div>
                          </div>
                          <div className={styles.gifContainer}>
                            <img
                              src="https://raw.githubusercontent.com/alexk218/tagify/main/src/assets/CREATING_SMART_PLAYLIST.gif"
                              alt="Creating a smart playlist with 5 star rating and Disco tag criteria"
                              className={styles.tutorialGif}
                              loading="lazy"
                            />
                            <div className={styles.gifCaption}>
                              Defining the rules for automatic playlist creation
                            </div>
                          </div>
                        </div>

                        {/* Step 2: Automatic Addition */}
                        <div className={styles.tutorialStep}>
                          <div className={styles.stepInfo}>
                            <div className={styles.stepBadge}>Step 2</div>
                            <div className={styles.stepDetails}>
                              <h6 className={styles.stepTitle}>
                                Watch the Magic Happen
                              </h6>
                              <p className={styles.stepDesc}>
                                Now, when tagging any track with{" "}
                                <strong>5 stars</strong> and the{" "}
                                <strong>Disco</strong> tag - it jumps into your
                                playlist automatically.
                              </p>
                            </div>
                          </div>
                          <div className={styles.gifContainer}>
                            <img
                              src="https://raw.githubusercontent.com/alexk218/tagify/main/src/assets/SATISFYING_SMART_CRITERIA.gif"
                              alt="Tagging a track that automatically gets added to the smart playlist"
                              className={styles.tutorialGif}
                              loading="lazy"
                            />
                            <div className={styles.gifCaption}>
                              Track automatically added to playlist when
                              criteria are satisfied
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Bug Fixes */}
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faBug} />
                        </span>
                        <h4 className={styles.featureTitle}>Bug Fixes</h4>
                      </div>
                      <div className={styles.bugFixList}>
                        <div className={styles.bugFix}>
                          <span className={styles.bugFixIcon}>
                            <FontAwesomeIcon icon={faLock} />
                          </span>
                          <div>
                            <strong>Lock state persistence:</strong> Fixed issue
                            where lock state didn't persist after exiting the
                            app
                          </div>
                        </div>
                        <div className={styles.bugFix}>
                          <span className={styles.bugFixIcon}>
                            <FontAwesomeIcon icon={faBolt} />
                          </span>
                          <div>
                            <strong>Instant tag application:</strong> Tags are
                            now applied immediately - no more waiting or losing
                            changes when quickly leaving the app
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Improvements */}
                    <div className={styles.featureGroup}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faWandMagicSparkles} />
                        </span>
                        <h4 className={styles.featureTitle}>Improvements</h4>
                      </div>
                      <div className={styles.improvementList}>
                        <div className={styles.improvement}>
                          <span className={styles.improvementIcon}>
                            <FontAwesomeIcon icon={faWandMagicSparkles} />
                          </span>
                          <div>
                            <strong>Visual enhancements:</strong> Tagify is
                            prettier
                          </div>
                        </div>
                        <div className={styles.improvement}>
                          <span className={styles.improvementIcon}>
                            <FontAwesomeIcon icon={faChartBar} />
                          </span>
                          <div>
                            <strong>Real-time tracklist updates:</strong> Fixed
                            persistent orange bullets for empty tracks. The
                            tracklist column extension now shows accurate,
                            up-to-date tag data
                          </div>
                        </div>
                        <div className={styles.improvement}>
                          <span className={styles.improvementIcon}>
                            <FontAwesomeIcon icon={faMusic} />
                          </span>
                          <div>
                            <strong>Live playbar updates:</strong> Playbar
                            enhancer now updates in real-time based on track
                            tags, ratings, and energy. No more page refreshes
                            needed!
                          </div>
                        </div>
                      </div>
                    </div>
                  </details>
                </div>
              )}

              {activeSection === "phone-tagging" && (
                <div className={styles.section}>
                  <h3 className={styles.sectionTitle}>Tag Spotify songs from your phone</h3>
                  <PhoneTaggingGuide onConnect={onClose} />
                </div>
              )}

              {activeSection === "getting-started" && (
                <div className={styles.section}>
                  <h3 className={styles.sectionTitle}>Getting Started</h3>

                  <div className={styles.stepsList}>
                    <div className={styles.step}>
                      <div className={styles.stepNumber}>1</div>
                      <div className={styles.stepContent}>
                        <h4>Start with a Track</h4>
                        <p>
                          Play any song in Spotify, or use the context menu
                          (right-click) "Tag with Tagify" on any track to begin
                          tagging.
                        </p>
                      </div>
                    </div>

                    <div className={styles.step}>
                      <div className={styles.stepNumber}>2</div>
                      <div className={styles.stepContent}>
                        <h4>Add Your First Tags</h4>
                        <p>
                          Use the tag selector to categorize your track. Try
                          adding a genre, mood, or energy level to start.
                        </p>
                      </div>
                    </div>

                    <div className={styles.step}>
                      <div className={styles.stepNumber}>3</div>
                      <div className={styles.stepContent}>
                        <h4>Set Ratings & Energy</h4>
                        <p>
                          Rate the track with stars (1-5) and set an energy
                          level (1-10) to help with filtering later.
                        </p>
                      </div>
                    </div>

                    <div className={styles.step}>
                      <div className={styles.stepNumber}>4</div>
                      <div className={styles.stepContent}>
                        <h4>Filter & Create Playlists</h4>
                        <p>
                          Use the Track List to see all your tagged music and
                          experiment with filters to create playlists based on
                          your tags.
                        </p>
                      </div>
                    </div>

                    <div className={styles.step}>
                      <div className={styles.stepNumber}>5</div>
                      <div className={styles.stepContent}>
                        <h4>Create Custom Tags</h4>
                        <p>
                          Press "Manage Tags" to create your own custom tags!
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className={styles.step}>
                    <div className={styles.stepNumber}>6</div>
                    <div className={styles.stepContent}>
                      <h4>Protect Your Work - Backup Regularly</h4>
                      <p>
                        Your tags and smart playlists are stored locally in your
                        browser. While this is normally very reliable, it's
                        smart to periodically backup your data to ensure you
                        never lose your hard work. <br />
                        Backup your <strong>tag data</strong> using the{" "}
                        <FontAwesomeIcon icon={faDownload} /> Backup button in
                        the main menu. <br />
                        Backup your <strong>smart playlist data</strong> using
                        the <FontAwesomeIcon icon={faArrowUpRightFromSquare} />{" "}
                        Backup button in the Smart Playlist menu.
                      </p>
                    </div>
                  </div>

                  <div className={styles.tip}>
                    <strong>First-time tip:</strong> Start by tagging 10-15
                    songs with basic categories like genre and mood. This will
                    give you enough data to see how filtering works!
                  </div>

                  <div className={styles.showTipsAgain}>
                    <p>See the tips that point at Tagify's main controls again.</p>
                    <button
                      type="button"
                      className={styles.showTipsAgainButton}
                      onClick={() => {
                        showFirstRunTipsAgain();
                        onClose();
                      }}
                    >
                      Show tips again
                    </button>
                  </div>
                </div>
              )}

              {activeSection === "tagging" && (
                <div className={styles.section}>
                  <h3 className={styles.sectionTitle}>Tagging System</h3>

                  <div className={styles.subsection}>
                    <h4>How Tags Work</h4>
                    <p>
                      Tags live in folders, and folders can hold more folders,
                      as many levels deep as you like:
                    </p>
                    <div className={styles.hierarchy}>
                      <div className={styles.hierarchyLevel}>
                        <strong>Category</strong> →{" "}
                        <span className={styles.example}>Genre & Style</span>
                      </div>
                      <div className={styles.hierarchyLevel}>
                        <strong>Folder</strong> →{" "}
                        <span className={styles.example}>Electronic</span>
                      </div>
                      <div className={styles.hierarchyLevel}>
                        <strong>Folder inside it</strong> →{" "}
                        <span className={styles.example}>House</span>
                      </div>
                      <div className={styles.hierarchyLevel}>
                        <strong>Tag</strong> →{" "}
                        <span className={styles.example}>
                          Deep House, Tech House
                        </span>
                      </div>
                    </div>
                    <p>
                      In Manage Tags, use <strong>+ Add Subfolder</strong> on
                      any folder to add another level. Tags can sit at any
                      level.
                    </p>
                  </div>

                  <div className={styles.subsection}>
                    <h4>Default Categories</h4>
                    <div className={styles.categoryList}>
                      <div className={styles.categoryItem}>
                        <h5>
                          <FontAwesomeIcon icon={faMusic} /> Genre & Style
                        </h5>
                        <p>
                          Primary genres, sub-genres, and era classifications
                        </p>
                      </div>
                      <div className={styles.categoryItem}>
                        <h5>
                          <FontAwesomeIcon icon={faSmile} /> Mood & Energy
                        </h5>
                        <p>
                          Energy levels, emotional tones, and atmospheric
                          qualities
                        </p>
                      </div>
                      <div className={styles.categoryItem}>
                        <h5>
                          <FontAwesomeIcon icon={faGuitar} /> Musical Elements
                        </h5>
                        <p>
                          Vocals, instruments, production styles, and
                          languages
                        </p>
                      </div>
                      <div className={styles.categoryItem}>
                        <h5>
                          <FontAwesomeIcon icon={faBullseye} /> Usage & Context
                        </h5>
                        <p>
                          Activities, timing, and social contexts for listening
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className={styles.tip}>
                    Customize your entire tag system in "Manage Tags"!
                  </div>
                </div>
              )}

              {activeSection === "features" && (
                <div className={styles.section}>
                  <h3 className={styles.sectionTitle}>How to Use Tagify</h3>

                  <div className={styles.featuresCompact}>
                    {/* 1. Create/Manage Tags */}
                    <div className={styles.featureItem}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faTag} />
                        </span>
                        <h4>1. Create & Manage Tags</h4>
                      </div>
                      <p>
                        Click <strong>"Manage Tags"</strong> to build your
                        custom tagging system. Create categories (e.g.,
                        "Genre"), folders inside them (e.g., "Electronic"),
                        folders inside those as deep as you like (e.g.,
                        "House"), and individual tags (e.g., "Deep House").
                        This forms the foundation of your music organization.
                      </p>
                    </div>

                    {/* 2. Apply ratings, energy, and tags */}
                    <div className={styles.featureItem}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faStar} />
                        </span>
                        <h4>2. Rate, Tag & Set Energy</h4>
                      </div>
                      <p>
                        For any track, set <strong>star ratings (1-5)</strong>,{" "}
                        <strong>energy levels (1-10)</strong>, and apply your
                        custom tags. Use the tag selector interface to quickly
                        tag tracks by mood, genre, activity, or any system you
                        create.
                      </p>
                    </div>

                    {/* 3. Update BPM */}
                    <div className={styles.featureItem}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faMusic} />
                        </span>
                        <h4>3. BPM Management</h4>
                      </div>
                      <p>
                        Sometimes Spotify doesn't get the BPM right...
                        <br />
                        Click any BPM value to edit manually, or use the refresh
                        button (↻) to fetch updated BPM from Spotify's audio
                        analysis. Perfect for creating tempo-specific playlists.
                      </p>
                    </div>

                    {/* 4. Lock tracks */}
                    <div className={styles.featureItem}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faLock} />
                        </span>
                        <h4>4. Track Locking</h4>
                      </div>
                      <p>
                        Lock to a specific track to prevent automatic switching
                        when Spotify changes songs. Essential for focused
                        tagging sessions without interruption.
                      </p>
                    </div>

                    {/* 5. Bulk tagging */}
                    <div className={styles.featureItem}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faBox} />
                        </span>
                        <h4>5. Bulk Tagging</h4>
                      </div>
                      <p>
                        Select multiple tracks in any Spotify playlist (Ctrl+A
                        for all), right-click, and choose
                        <strong>"Bulk Tag"</strong> to tag them simultaneously.
                      </p>
                    </div>

                    {/* 6. Import/Export */}
                    <div className={styles.featureItem}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faHardDrive} />
                        </span>
                        <h4>6. Backup your data!</h4>
                      </div>
                      <p>
                        <strong>Tag Data Export/Import:</strong> Download your
                        complete tag library as JSON backup. Import to restore
                        all tags, ratings, and metadata across devices.
                        <br />
                        <strong>Smart Playlist Export/Import:</strong> Backup
                        your smart playlist configurations (criteria, filters,
                        settings) separately from the Smart Playlists panel.
                        <br />
                        <strong>Why backup both?</strong> Tag data contains your
                        music ratings and tags, while smart playlist data
                        contains your automation rules. Both are essential for a
                        complete restore (in case something goes wrong...). Also
                        allows you to share data between devices!
                        <br />
                        <FontAwesomeIcon icon={faLightbulb} />{" "}
                        <strong>Best Practice:</strong> Export both monthly and
                        before major changes like deleting tag categories or
                        modifying smart playlist criteria.
                      </p>
                    </div>

                    {/* 7. Smart filtering + playlist creation */}
                    <div className={styles.featureItem}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faSearch} />
                        </span>
                        <h4>7. Smart Filtering & Playlist Creation</h4>
                      </div>
                      <p>
                        Filter by any combination of tags (include/exclude),
                        ratings, energy levels, and BPM ranges.
                        <br />
                        Click tags once for{" "}
                        <span className={styles.includeTag}>include</span>,
                        twice for
                        <span className={styles.excludeTag}>exclude</span>.
                        <br />
                        <strong>Filter Logic:</strong>{" "}
                        <span className={styles.filterMode}>ALL</span> = tracks
                        must have ALL selected tags,{" "}
                        <span className={styles.filterMode}>ANY</span> = tracks
                        need at least ONE selected tag.
                        <br />
                        Then click <strong>"Create Playlist"</strong>
                        or <strong>"Play All"</strong> to enjoy your filtered
                        results.
                      </p>
                    </div>

                    {/* 8. Tracklist/playbar icons */}
                    <div className={styles.featureItem}>
                      <div className={styles.featureHeader}>
                        <span className={styles.featureIcon}>
                          <FontAwesomeIcon icon={faBullseye} />
                        </span>
                        <h4>8. Visual Tag Indicators</h4>
                      </div>
                      <div className={styles.indicatorDemo}>
                        <p>
                          Track status indicators appear in playlists and the
                          playbar:
                        </p>
                        <div className={styles.indicatorExamples}>
                          <div className={styles.indicatorExample}>
                            <span className={styles.orangeBullet}>●</span>
                            <span>Orange = Missing tags (needs attention)</span>
                          </div>
                          <div className={styles.indicatorExample}>
                            <span className={styles.greenBullet}>●</span>
                            <span>Green = Fully tagged (complete)</span>
                          </div>
                        </div>
                        <p className={styles.indicatorTip}>
                          <strong>Click</strong> any indicator to tag that track
                          instantly.
                          <br />
                          <strong>Hover</strong> to see current tags.
                          <br />
                          You can disable both tracklist & playbar indicators in
                          settings.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeSection === "shortcuts" && (
                <div className={styles.section}>
                  <h3 className={styles.sectionTitle}>Keyboard Shortcuts</h3>
                  <p className={styles.text}>
                    Speed up your tagging workflow with these keyboard
                    shortcuts.
                  </p>
                  <div className={styles.shortcutsContainer}>
                    {/* Star Ratings */}
                    <div className={styles.shortcutGroup}>
                      <h4 className={styles.shortcutGroupTitle}>
                        <FontAwesomeIcon icon={faStar} />
                        Star Ratings
                      </h4>
                      <div className={styles.shortcutItem}>
                        <div className={styles.shortcutKeys}>
                          <kbd>1</kbd>-<kbd>0</kbd>
                        </div>
                        <div className={styles.shortcutDesc}>
                          Set star rating (0.5-5 stars)
                        </div>
                      </div>
                    </div>
                    {/* Energy Ratings */}
                    <div className={styles.shortcutGroup}>
                      <h4 className={styles.shortcutGroupTitle}>
                        <FontAwesomeIcon icon={faBolt} />
                        Energy Ratings
                      </h4>
                      <div className={styles.shortcutItem}>
                        <div className={styles.shortcutKeys}>
                          <kbd>Shift</kbd> + <kbd>1</kbd>-<kbd>0</kbd>
                        </div>
                        <div className={styles.shortcutDesc}>
                          Set energy level (1-10)
                        </div>
                      </div>
                    </div>
                    {/* Bulk Tagger */}
                    <div className={styles.shortcutGroup}>
                      <h4 className={styles.shortcutGroupTitle}>
                        <FontAwesomeIcon icon={faBox} />
                        Bulk Tagger
                      </h4>
                      <div className={styles.shortcutItem}>
                        <div className={styles.shortcutKeys}>
                          <kbd>{modKey}</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd>
                        </div>
                        <div className={styles.shortcutDesc}>Save changes</div>
                      </div>
                    </div>
                  </div>
                  <div className={styles.shortcutNote}>
                    <FontAwesomeIcon icon={faLightbulb} />
                    <span>
                      <strong>Note:</strong> When Tagify is not open, shortcuts
                      apply to the <em>currently playing track</em> - not the
                      locked track.
                    </span>
                  </div>
                  <div className={styles.shortcutFeedback}>
                    <p>
                      Have ideas for more useful shortcuts?{" "}
                      <a
                        href="https://github.com/alexk218/tagify/discussions/categories/ideas-feature-requests"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Let us know in our feature requests board!
                        <FontAwesomeIcon
                          icon={faArrowUpRightFromSquare}
                          className={styles.externalLinkIcon}
                        />
                      </a>
                    </p>
                  </div>
                </div>
              )}

              {activeSection === "installer" && (
                <div className={styles.section}>
                  <h3 className={styles.sectionTitle}>Tagify Installer</h3>

                  <div className={styles.installerHero}>
                    <div className={styles.installerPreview}>
                      <img
                        src="https://raw.githubusercontent.com/alexk218/tagify/main/src/assets/INSTALLER_PREVIEW.png"
                        alt="Tagify Installer Preview"
                        loading="lazy"
                      />
                    </div>
                    <div className={styles.installerHeroText}>
                      <p>
                        A fully automated installer for{" "}
                        <strong>Spicetify</strong> & <strong>Tagify</strong>.
                      </p>

                      <a
                        href="https://tagify.fm"
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.platformBadge}
                      >
                        <FontAwesomeIcon icon={faWindows} />
                        Windows only (for now)
                      </a>
                    </div>
                  </div>

                  <div className={styles.installerFeatures}>
                    <h4>What does it do?</h4>
                    <div className={styles.installerFeatureList}>
                      <div className={styles.installerFeatureItem}>
                        <span className={styles.installerFeatureIcon}>
                          <FontAwesomeIcon icon={faDownload} />
                        </span>
                        <div>
                          <strong>Install</strong>
                          <p>
                            Automatically installs Spicetify and Tagify from
                            scratch
                          </p>
                        </div>
                      </div>
                      <div className={styles.installerFeatureItem}>
                        <span className={styles.installerFeatureIcon}>
                          <FontAwesomeIcon icon={faRocket} />
                        </span>
                        <div>
                          <strong>Update</strong>
                          <p>
                            Keep Spicetify and Tagify up-to-date with one click
                          </p>
                        </div>
                      </div>
                      <div className={styles.installerFeatureItem}>
                        <span className={styles.installerFeatureIcon}>
                          <FontAwesomeIcon icon={faWandMagicSparkles} />
                        </span>
                        <div>
                          <strong>Repair</strong>
                          <p>Fix broken Spicetify states automatically</p>
                        </div>
                      </div>
                      <div className={styles.installerFeatureItem}>
                        <span className={styles.installerFeatureIcon}>
                          <FontAwesomeIcon icon={faBrain} />
                        </span>
                        <div>
                          <strong>Smart Detection</strong>
                          <p>
                            Automatically detects your installation state and
                            performs the required actions
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className={styles.installerWarning}>
                    <div className={styles.warningHeader}>
                      <FontAwesomeIcon icon={faLock} />
                      <strong>Important: Keep the Installer!</strong>
                    </div>
                    <p>
                      Don't delete the installer after running it! You'll need
                      it again because:
                    </p>
                    <ul>
                      <li>
                        <strong>Spotify updates</strong> often break or disable
                        Spicetify - run the installer to repair it
                      </li>
                      <li>
                        <strong>Spicetify updates</strong> - run the installer
                        to apply them
                      </li>
                      <li>
                        <strong>New Tagify versions</strong> - run the installer
                        to update
                      </li>
                    </ul>
                    <p className={styles.warningTip}>
                      💡 <strong>Tip:</strong> Whenever Tagify isn't visible in
                      Spotify - it's likely that your Spotify has updated. Open
                      the installer and execute to fix!
                    </p>
                  </div>

                  <div className={styles.installerCta}>
                    <a
                      href="https://tagify.fm"
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.websiteLink}
                    >
                      tagify.fm
                      <FontAwesomeIcon
                        icon={faArrowUpRightFromSquare}
                        className={styles.externalLinkIcon}
                      />
                    </a>
                    <a
                      href="https://tagify.fm"
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.installerDownloadLink}
                    >
                      <FontAwesomeIcon icon={faDownload} />
                      Download Installer
                      <FontAwesomeIcon
                        icon={faArrowUpRightFromSquare}
                        className={styles.externalLinkIcon}
                      />
                    </a>
                  </div>
                </div>
              )}

              {activeSection === "roadmap" && (
                <div className={styles.section}>
                  <h3 className={styles.sectionTitle}>What's Coming Next...</h3>

                  <div className={styles.roadmapList}>
                    {/* Community Section */}
                    <div className={styles.communitySection}>
                      <div className={styles.communityHeader}>
                        <span className={styles.communityIcon}>
                          <FontAwesomeIcon icon={faComments} />
                        </span>
                        <h4 className={styles.communityTitle}>
                          Join the Community
                        </h4>
                      </div>
                      <p className={styles.communityDescription}>
                        Want to influence Tagify's development? Join our GitHub
                        Discussions to:
                      </p>
                      <div className={styles.communityFeatures}>
                        <div className={styles.communityFeature}>
                          <span className={styles.featureCheckmark}>
                            <FontAwesomeIcon icon={faCheckCircle} />
                          </span>
                          <span>See the detailed roadmap</span>
                        </div>
                        <div className={styles.communityFeature}>
                          <span className={styles.featureCheckmark}>
                            <FontAwesomeIcon icon={faCheckCircle} />
                          </span>
                          <span>Post ideas & feature requests</span>
                        </div>
                        <div className={styles.communityFeature}>
                          <span className={styles.featureCheckmark}>
                            <FontAwesomeIcon icon={faCheckCircle} />
                          </span>
                          <span>Vote on which features you want most</span>
                        </div>
                      </div>

                      <div className={styles.communityAction}>
                        <a
                          href="https://github.com/alexk218/tagify/discussions"
                          target="_blank"
                          rel="noopener noreferrer"
                          className={styles.discussionsLink}
                        >
                          <span className={styles.discussionsIcon}>
                            <FontAwesomeIcon icon={faCommentDots} />
                          </span>
                          Visit GitHub Discussions
                          <span className={styles.externalLinkIcon}>
                            <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
                          </span>
                        </a>
                      </div>
                    </div>

                    {/* Discord Section */}
                    <div className={styles.communitySection}>
                      <div className={styles.communityHeader}>
                        <span className={styles.communityIcon}>
                          <FontAwesomeIcon icon={faDiscord} />
                        </span>
                        <h4 className={styles.communityTitle}>
                          Join the Discord
                        </h4>
                      </div>
                      <p className={styles.communityDescription}>
                        Chat with other Tagify users, get setup help, share your
                        tagging workflows, and talk through ideas before they
                        become feature requests.
                      </p>

                      <div className={styles.communityAction}>
                        <a
                          href="https://discord.gg/C4qbPUbBKV"
                          target="_blank"
                          rel="noopener noreferrer"
                          className={styles.discordLink}
                        >
                          <FontAwesomeIcon icon={faDiscord} />
                          Join our Discord
                          <span className={styles.externalLinkIcon}>
                            <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
                          </span>
                        </a>
                      </div>
                    </div>

                    <a
                      href="https://forms.gle/UoAFsHnWjzieUQFm8"
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.surveyLink}
                    >
                      <span className={styles.surveyIcon}>
                        <FontAwesomeIcon icon={faLightbulb} />
                      </span>
                      Share Feedback & Ideas. Help shape Tagify's roadmap.
                      <span className={styles.externalLinkIcon}>
                        <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
                      </span>
                    </a>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className={styles.modalFooter}>
            <div className={styles.footerContent}>
              <div className={styles.footerInfo}>
                <span className={styles.version}>
                  Tagify v{packageJson.version}
                </span>
                <span className={styles.divider}>•</span>
                <a
                  href="https://github.com/alexk218/tagify"
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Help others discover Tagify - star the repo!"
                  className={styles.githubLink}
                >
                  <FontAwesomeIcon
                    icon={faGithub}
                    size="xl"
                    beatFade
                    className="fa-fade"
                    style={
                      {
                        "--fa-animation-duration": "3s",
                        "--fa-beat-fade-scale": "1.20",
                      } as React.CSSProperties & Record<string, string>
                    }
                  />
                </a>
                <a
                  href="https://buymeacoffee.com/alexk218"
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Give Alex a coffee :)"
                  className={styles.githubLink}
                >
                  <FontAwesomeIcon
                    icon={faCoffee}
                    size="lg"
                    bounce
                    className="fa-bounce"
                    style={
                      {
                        "--fa-animation-duration": "5s",
                        "--fa-bounce-height": "-15px",
                      } as React.CSSProperties & Record<string, string>
                    }
                  />
                </a>
                <a
                  href="https://tagify.fm"
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Visit our website"
                  className={styles.githubLink}
                >
                  <FontAwesomeIcon
                    icon={faCompactDisc}
                    size="lg"
                    spin
                    style={
                      {
                        "--fa-animation-duration": "4s",
                      } as React.CSSProperties & Record<string, string>
                    }
                  />
                </a>
              </div>
              <button className={styles.primaryButton} onClick={onClose}>
                Start Tagging!
              </button>
            </div>
          </div>

        </div>

        {isCommunityPreviewOpen && (
          <div
            className={styles.screenshotLightbox}
            role="dialog"
            aria-modal="true"
            aria-label="Community perspectives example"
            onClick={(event) => {
              event.stopPropagation();
              setIsCommunityPreviewOpen(false);
            }}
          >
            <div
              className={styles.screenshotLightboxContent}
              onClick={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                className={styles.screenshotLightboxClose}
                aria-label="Close enlarged screenshot"
                onClick={() => setIsCommunityPreviewOpen(false)}
              >
                <FontAwesomeIcon icon={faTimes} />
              </button>
              <img
                src={communityPerspectivesScreenshot}
                alt="Enlarged Community perspectives example showing another listener's public tags"
              />
            </div>
          </div>
        )}
      </div>
    </Portal>
  );
};

export default InfoModal;
