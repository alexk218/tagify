// Deterministic "heavy user" library for the performance audit (perf-audit.mjs).
// Same { songs, seed } always gives the same library, so runs can be compared.
// No real user data: every name, URI and note is generated here.
import type { ArtistData, PlaylistData, TagCategory, TagDataStructure, TrackData } from "@/types/tagData";
import type { SmartPlaylistCriteria, SmartPlaylistFilterCriteria } from "@/features/smart-playlists/model/smartPlaylist.types";
import { buildTaxonomyFromCategoryTree, TAG_DATA_SCHEMA_VERSION } from "@/utils/tagTaxonomy";
import { compileTrackCriteria } from "@/features/smart-playlists/utils/smartPlaylist.criteria";

export interface PerfLibraryOptions {
  songs?: number;
  seed?: number;
  /**
   * Adds two Smart Playlists for measuring a single addition (the smartAdd scenario): one holding
   * nearly every song and one holding about 1,000. Off by default, so every other measurement keeps
   * the same library.
   */
  largeSmartPlaylists?: boolean;
}
/** One of the smartAdd Smart Playlists, with songs that join it (and no other) when given `tagName`. */
export interface PerfSmartAddPlaylist { playlistId: string; playlistName: string; size: number; tagName: string; targets: string[] }
export interface PerfNote { uri: string; text: string }
/** What the fake Spotify answers with: playlist contents, liked songs, the "now playing" song. */
export interface PerfSpotifyWorld {
  playlistTracks: Record<string, string[]>;
  likedSongs: string[];
  artistNames: Record<string, string>;
  nowPlaying: string;
  owner: string;
}
export interface PerfFixture {
  library: TagDataStructure; notes: PerfNote[]; spotify: PerfSpotifyWorld; summary: Record<string, number>;
  smartAdd?: { large: PerfSmartAddPlaylist; small: PerfSmartAddPlaylist };
}

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const DAY = 86_400_000;
// Fixed "now" so dates do not drift between runs: 2026-11-01.
const EPOCH_END = Date.UTC(2026, 10, 1);
const EPOCH_START = EPOCH_END - 4 * 365 * DAY;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Random {
  private next: () => number;
  constructor(seed: number) { this.next = mulberry32(seed); }
  float() { return this.next(); }
  int(min: number, max: number) { return min + Math.floor(this.next() * (max - min + 1)); }
  chance(p: number) { return this.next() < p; }
  pick<T>(items: readonly T[]) { return items[Math.floor(this.next() * items.length)]; }
  /** Skewed pick: low indexes are much more common (popular tags, prolific artists). */
  zipf<T>(items: readonly T[], skew = 1.6) { return items[Math.min(items.length - 1, Math.floor(items.length * Math.pow(this.next(), skew)))]; }
  id(length = 22) { let out = ""; for (let i = 0; i < length; i++) out += BASE62[Math.floor(this.next() * 62)]; return out; }
}

const CATEGORY_PLAN: Array<[string, string[], string[]]> = [
  ["Genre", ["Electronic", "Rock", "Hip-Hop", "Jazz"], ["House", "Techno", "Ambient", "Drum & Bass", "Garage", "Disco", "Indie", "Post-Punk", "Shoegaze", "Boom Bap", "Trap", "Lo-fi", "Bebop", "Fusion", "Soul Jazz", "Minimal", "Dub", "Breaks", "Electro", "Trance", "Grunge", "Psych", "Krautrock", "Afrobeat", "Neo-Soul", "Downtempo", "Jungle", "Footwork", "IDM", "Synthwave"]],
  ["Mood", ["Bright", "Dark", "Calm"], ["Happy", "Euphoric", "Melancholic", "Moody", "Dreamy", "Tense", "Romantic", "Nostalgic", "Angry", "Hopeful", "Chill", "Mellow", "Playful", "Bittersweet", "Hypnotic", "Serene", "Brooding", "Uplifting", "Wistful", "Gritty", "Warm", "Cold"]],
  ["Energy & Vibe", ["Tidewell", "High"], ["Slow Burn", "Groovy", "Driving", "Bouncy", "Peak Time", "Warm-up", "Laid-back", "Pumping", "Rolling", "Floaty", "Punchy", "Heavy", "Light", "Steady", "Explosive", "Building", "Smooth", "Raw", "Tight", "Loose"]],
  ["Usage & Context", ["Activity", "Time"], ["Workout", "Running", "Focus", "Study", "Sleep", "Party", "Dinner", "Road Trip", "Morning", "Late Night", "Sunday", "Commute", "Cooking", "Reading", "Coding", "Cleaning", "Gaming", "Pre-game", "After Hours", "Sunrise", "Sunset"]],
  ["Instruments", ["Keys", "Strings", "Percussion"], ["Piano", "Rhodes", "Synth Pads", "Organ", "Acoustic Guitar", "Electric Guitar", "Bass Guitar", "Violin", "Cello", "Harp", "Drum Machine", "Live Drums", "Congas", "808", "Saxophone", "Trumpet", "Flute", "Vibraphone", "Marimba", "Sitar"]],
  ["Vocals", ["Style", "Language"], ["Instrumental", "Female Vocal", "Male Vocal", "Choir", "Spoken Word", "Rap", "Falsetto", "Chopped Vocals", "Harmonies", "Whisper", "English", "Spanish", "French", "Portuguese", "Japanese", "German", "Korean", "Arabic", "Yoruba"]],
  ["Era", ["Decade", "Scene"], ["60s", "70s", "80s", "90s", "2000s", "2010s", "2020s", "Classic", "Modern", "Retro", "Detroit", "Chicago", "Berlin", "UK", "Ibiza", "NYC", "Tokyo", "Lagos", "Rio"]],
  ["DJ", ["Role", "Mixing"], ["Opener", "Closer", "Peak", "Tool", "Bomb", "Transition", "Long Intro", "Long Outro", "Acapella", "Edit", "Remix", "Bootleg", "Harmonic Mix", "Scratch", "Loopable", "Breakdown", "Drop", "Rework", "Dub Mix"]],
  ["Texture", ["Sound", "Production"], ["Lush", "Sparse", "Dusty", "Crisp", "Distorted", "Clean", "Saturated", "Airy", "Muddy", "Glitchy", "Analog", "Digital", "Field Recording", "Tape", "Reverb", "Dry", "Wide", "Mono", "Layered"]],
  ["Personal", ["Collections", "Memories"], ["All-time Favorite", "Guilty Pleasure", "Discover Weekly", "From a Friend", "Concert", "Festival", "Summer 2023", "Winter 2024", "Travel", "Childhood", "Wedding", "Breakup", "Rediscovered", "Needs Review", "Deep Cut", "Grower", "One Hit"]],
  ["Rhythm", ["Feel", "Meter"], ["Four on the Floor", "Broken Beat", "Swing", "Shuffle", "Half-time", "Double-time", "Syncopated", "Polyrhythm", "Straight", "Triplet", "Off-beat", "Stomp", "Clap", "Rimshot", "Groove", "Polymeter", "Odd Meter"]],
  ["Status", ["Library", "Quality"], ["To Learn", "Mastered", "Needs Better Copy", "Clean Version", "Explicit", "Live Version", "Radio Edit", "Extended", "Original", "Covered", "Sampled", "Unreleased", "Vinyl Rip", "Lossless", "Archive", "Hidden Gem", "Overplayed"]],
];

const WORDS = ["Night", "Light", "Echo", "River", "Glass", "Velvet", "Static", "Neon", "Golden", "Silent", "Electric", "Paper", "Ocean", "Midnight", "Shadow", "Summer", "Satellite", "Desert", "Crystal", "Wild", "Lunar", "Fever", "Signal", "Honey", "Iron", "Blue", "Ghost", "Motion", "Garden", "City", "Fire", "Rain", "Cloud", "Dream", "Heart", "Machine", "Dance", "Love", "Distance", "Memory"];
const FIRST = ["Ana", "Leo", "Mira", "Kai", "Nora", "Jun", "Iris", "Omar", "Sol", "Zoe", "Theo", "Lina", "Rui", "Ada", "Max", "Ivy", "Eli", "Yara", "Noah", "Esme"];
const LAST = ["Vega", "Moreau", "Okafor", "Lindqvist", "Tanaka", "Silva", "Novak", "Haddad", "Reyes", "Kowalski", "Brandt", "Achebe", "Rossi", "Kim", "Dubois", "Fischer", "Costa", "Ivanova", "Mensah", "Larsen"];
const CAMELOT = Array.from({ length: 24 }, (_, i) => `${(i % 12) + 1}${i < 12 ? "A" : "B"}`);

const title = (random: Random, words: number) => Array.from({ length: words }, () => random.pick(WORDS)).join(" ");
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function buildTaxonomy(random: Random) {
  const categories: TagCategory[] = CATEGORY_PLAN.map(([name, folders, tagNames], c) => ({
    id: `cat_perf${c}`,
    name,
    subcategories: folders.map((folder, f) => ({
      id: `sub_perf${c}x${f}`,
      name: folder,
      tags: tagNames.filter((_, t) => t % folders.length === f).map((tagName, t) => ({
        id: `tag_perf${c}x${f}x${t}`,
        name: tagName,
        accentId: random.chance(0.2) ? random.pick(["blue", "teal", "green", "amber", "rose", "slate"] as const) : null,
      })),
    })),
  }));
  return buildTaxonomyFromCategoryTree(categories);
}

function emptyCriteria(): SmartPlaylistFilterCriteria {
  return {
    includeTagClauses: [], clauseConnectors: [], ratingFilters: [],
    energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null,
    camelotKeyFilters: [], lengthMinFilter: null, lengthMaxFilter: null, releaseYearMinFilter: null, releaseYearMaxFilter: null,
  };
}

/** Fifteen recipes a heavy user really keeps: single tag, AND/OR mixes, excludes, ratings, ranges, keys, years. */
function buildSmartPlaylistCriteria(random: Random, tagIds: string[], popular: string[]): Array<[string, SmartPlaylistFilterCriteria]> {
  const t = (n: number) => popular[n % popular.length];
  const any = () => random.pick(tagIds);
  const recipes: Array<[string, Partial<SmartPlaylistFilterCriteria>]> = [
    ["Five stars", { ratingFilters: [5] }],
    ["Favorites", { ratingFilters: [4, 5] }],
    ["Peak time", { includeTagClauses: [{ tagIds: [t(0)], excludedTagIds: [], operator: "AND" }], energyMinFilter: 7, energyMaxFilter: 10 }],
    ["Warm-up 118-124", { includeTagClauses: [{ tagIds: [t(1), t(2)], excludedTagIds: [], operator: "OR" }], bpmMinFilter: 118, bpmMaxFilter: 124 }],
    ["Focus, no vocals", { includeTagClauses: [{ tagIds: [t(3)], excludedTagIds: [t(4)], operator: "AND" }] }],
    ["Late night 8A/9A", { includeTagClauses: [{ tagIds: [t(5)], excludedTagIds: [], operator: "AND" }], camelotKeyFilters: ["8A", "9A"] }],
    ["90s gems", { includeTagClauses: [{ tagIds: [any()], excludedTagIds: [], operator: "AND" }], releaseYearMinFilter: 1990, releaseYearMaxFilter: 1999, ratingFilters: [3, 4, 5] }],
    ["Two-clause mix", { includeTagClauses: [{ tagIds: [t(6), t(7)], excludedTagIds: [], operator: "AND" }, { tagIds: [t(8)], excludedTagIds: [t(9)], operator: "AND" }], clauseConnectors: ["OR"] }],
    ["Short bangers", { includeTagClauses: [{ tagIds: [t(10)], excludedTagIds: [], operator: "AND" }], lengthMaxFilter: 210, energyMinFilter: 8, energyMaxFilter: 10 }],
    ["Chill rated", { includeTagClauses: [{ tagIds: [t(11)], excludedTagIds: [], operator: "AND" }], ratingFilters: [4, 5], energyMinFilter: 1, energyMaxFilter: 4 }],
    ["Group: whole genre", { includeTagClauses: [{ tagIds: ["group:cat_perf0"], excludedTagIds: [], operator: "OR" }], ratingFilters: [5] }],
    ["Three tags any", { includeTagClauses: [{ tagIds: [t(12), t(13), t(14)], excludedTagIds: [], operator: "OR" }] }],
    ["Long DJ tools", { includeTagClauses: [{ tagIds: [any()], excludedTagIds: [any()], operator: "AND" }], lengthMinFilter: 360 }],
    ["Slow & moody", { includeTagClauses: [{ tagIds: [t(15)], excludedTagIds: [], operator: "AND" }], bpmMinFilter: 70, bpmMaxFilter: 100 }],
    ["Recent rated", { releaseYearMinFilter: 2020, releaseYearMaxFilter: 2026, ratingFilters: [4, 5], energyMinFilter: 5, energyMaxFilter: 10 }],
  ];
  return recipes.map(([name, criteria]) => [name, { ...emptyCriteria(), ...criteria }]);
}

/**
 * The smartAdd Smart Playlists. Runs after everything else and draws no random numbers, so the rest
 * of the library stays as generated. Untagged songs get one filler tag (except the large playlist's
 * targets), which no other Smart Playlist depends on: their memberships stay the same.
 */
function addSmartAddPlaylists(
  tracks: Record<string, TrackData>, trackUris: string[], tagNames: Record<string, string>,
  smartPlaylists: SmartPlaylistCriteria[], playlistTracks: Record<string, string[]>, taxonomy: TagDataStructure["taxonomy"],
): { large: PerfSmartAddPlaylist; small: PerfSmartAddPlaylist } {
  const tagIds = Object.keys(tagNames);
  const matchers = smartPlaylists.map((playlist) => compileTrackCriteria(playlist.criteria, taxonomy));
  const keepsMemberships = (uri: string, tagIdsAfter: string[]) => matchers.every((matches) => matches(tracks[uri]) === matches({ ...tracks[uri], tagIds: tagIdsAfter }));
  const untagged = trackUris.filter((uri) => tracks[uri].tagIds.length === 0);
  const largeTargets = untagged.slice(0, 12), filled = untagged.slice(12);
  const filler = tagIds.find((tag) => [...largeTargets, ...filled].every((uri) => keepsMemberships(uri, [tag])));
  if (!filler || filled.length < 12) throw new Error("No filler tag leaves the other Smart Playlists unchanged");
  for (const uri of filled) tracks[uri] = { ...tracks[uri], tagIds: [filler] };
  const smallTargets = filled.slice(0, 12);
  const songsWith = new Map<string, number>();
  for (const uri of trackUris) for (const tag of tracks[uri].tagIds) songsWith.set(tag, (songsWith.get(tag) ?? 0) + 1);
  const smallTag = tagIds
    .filter((tag) => tag !== filler && smallTargets.every((uri) => keepsMemberships(uri, [filler, tag])))
    .sort((a, b) => Math.abs((songsWith.get(a) ?? 0) - 1_000) - Math.abs((songsWith.get(b) ?? 0) - 1_000) || a.localeCompare(b))[0];
  if (!smallTag) throw new Error("No tag for the small Smart Playlist");
  const make = (index: number, playlistId: string, name: string, clauseTagIds: string[], operator: "AND" | "OR"): SmartPlaylistCriteria => {
    const criteria = { ...emptyCriteria(), includeTagClauses: [{ tagIds: clauseTagIds, excludedTagIds: [], operator }] };
    const matches = compileTrackCriteria(criteria, taxonomy);
    const members = trackUris.filter((uri) => matches(tracks[uri]));
    playlistTracks[playlistId] = members;
    // Newer than the others, so the startup check (ten oldest first) doesn't read them.
    const createdAt = EPOCH_END - (40 - index) * DAY;
    return { id: `smart_perf_add${index}`, playlistId, playlistName: name, criteria, isActive: true, createdAt, updatedAt: createdAt, lastSyncAt: EPOCH_END - DAY, smartPlaylistTrackUris: members };
  };
  const large = make(0, "PerfAllTaggedSongs0001", "Tagify: All tagged songs", tagIds, "OR");
  const small = make(1, "PerfOneTagPlaylist0001", `Tagify: ${tagNames[smallTag]}`, [smallTag], "AND");
  smartPlaylists.push(large, small);
  const describe = (playlist: SmartPlaylistCriteria, tagName: string, targets: string[]): PerfSmartAddPlaylist =>
    ({ playlistId: playlist.playlistId, playlistName: playlist.playlistName, size: playlist.smartPlaylistTrackUris!.length, tagName, targets });
  return { large: describe(large, tagNames[filler], largeTargets), small: describe(small, tagNames[smallTag], smallTargets) };
}

export function createPerfFixture({ songs = 50_000, seed = 1, largeSmartPlaylists = false }: PerfLibraryOptions = {}): PerfFixture {
  const random = new Random(seed);
  const taxonomy = buildTaxonomy(random);
  const tagIds = Object.keys(taxonomy.tagsById);
  // A popularity order unrelated to taxonomy order, so common tags are spread across categories.
  const popular = [...tagIds].sort(() => random.float() - 0.5);

  const artistPool = Math.max(50, Math.round(songs * 0.12));
  const artists = Array.from({ length: artistPool }, () => ({ uri: `spotify:artist:${random.id()}`, name: `${random.pick(FIRST)} ${random.pick(LAST)}${random.chance(0.3) ? ` ${random.pick(WORDS)}` : ""}` }));
  const albumPool = Math.max(30, Math.round(songs * 0.2));
  const albums = Array.from({ length: albumPool }, () => {
    const id = random.id();
    return { uri: `spotify:album:${id}`, id, name: title(random, random.int(1, 3)), artist: random.zipf(artists, 1.3), year: random.int(1965, 2026) };
  });

  const tracks: Record<string, TrackData> = {};
  const trackUris: string[] = [];
  const notes: PerfNote[] = [];
  const span = EPOCH_END - EPOCH_START;
  // The one time-relative value: "checked two days ago", so the monthly retry is not due.
  const detailsCheckedAt = Math.floor(Date.now() / DAY) * DAY - 2 * DAY;
  for (let i = 0; i < songs; i++) {
    const uri = `spotify:track:${random.id()}`;
    const album = random.zipf(albums, 1.2);
    const featured = random.chance(0.25) ? random.zipf(artists) : null;
    const tagCount = random.chance(0.15) ? 0 : random.int(1, 8);
    const tags = new Set<string>();
    while (tags.size < tagCount) tags.add(random.zipf(popular, 2.2));
    // Song i was added at a distinct time, oldest first, with edits up to 90 days later.
    const dateCreated = EPOCH_START + Math.floor((span * i) / songs) + i;
    const dateModified = Math.min(EPOCH_END - (songs - i), dateCreated + (random.chance(0.6) ? random.int(0, 90) * DAY : 0) + 1);
    const track: TrackData = {
      name: title(random, random.int(1, 4)),
      artists: featured && featured.name !== album.artist.name ? `${album.artist.name}, ${featured.name}` : album.artist.name,
      albumName: album.name,
      albumUri: album.uri,
      albumImageUrl: `/cover/${album.id}.svg`,
      rating: random.chance(0.8) ? random.int(1, 5) : 0,
      energy: random.chance(0.75) ? random.int(1, 10) : 0,
      bpm: random.chance(0.7) ? random.int(70, 175) : null,
      camelotKey: random.chance(0.5) ? random.pick(CAMELOT) : null,
      tagIds: [...tags],
      dateCreated,
      dateModified,
    };
    if (random.chance(0.85)) {
      track.durationMs = random.int(95, 540) * 1000;
      track.releaseDate = random.chance(0.7) ? isoDay(Date.UTC(album.year, random.int(0, 11), random.int(1, 28))) : String(album.year);
    } else {
      // A long-time library has already looked these up and given up for now (retried monthly).
      track.songDetailsAttempts = 3;
      track.songDetailsCheckedAt = detailsCheckedAt;
    }
    if (track.bpm === null || track.camelotKey === null) {
      // Audio features were looked up and Spotify had none: the backfill does not retry these.
      track.audioFeaturesBackfillRevision = "spotify-client-audio-analysis-v1";
      track.backfillAttempts = 3;
    }
    // Tagify drops songs with nothing on them, so every saved song carries something.
    // (Deterministic, so the random sequence, and every other generated value, is unchanged.)
    if (!track.tagIds.length && !track.rating && !track.energy && track.bpm === null) track.rating = 1 + (i % 5);
    tracks[uri] = track;
    trackUris.push(uri);
    if (random.chance(0.05)) notes.push({ uri, text: `${title(random, random.int(2, 6))}. Mix out at ${random.int(1, 6)}:${String(random.int(0, 59)).padStart(2, "0")}.` });
  }

  const artistData: Record<string, ArtistData> = {};
  const artistNames: Record<string, string> = {};
  for (const artist of artists) artistNames[artist.uri] = artist.name;
  for (const artist of artists.slice(0, Math.min(3_000, artists.length))) {
    const created = EPOCH_START + Math.floor(random.float() * span);
    artistData[artist.uri] = {
      name: artist.name, imageUrl: null,
      rating: random.chance(0.7) ? random.int(1, 5) : 0,
      energy: random.chance(0.5) ? random.int(1, 10) : 0,
      tagIds: Array.from(new Set(Array.from({ length: random.int(0, 4) }, () => random.zipf(popular, 2)))),
      dateCreated: created, dateModified: created + random.int(0, 30) * DAY,
    };
  }

  // Albums and playlists share the playlists store, keyed by their Spotify URI.
  const playlists: Record<string, PlaylistData> = {};
  for (const album of albums.slice(0, Math.min(2_000, albums.length))) {
    const created = EPOCH_START + Math.floor(random.float() * span);
    playlists[album.uri] = {
      name: album.name, ownerName: album.artist.name, imageUrl: `/cover/${album.id}.svg`, trackCount: random.int(4, 16),
      rating: random.chance(0.7) ? random.int(1, 5) : 0, energy: random.chance(0.4) ? random.int(1, 10) : 0,
      tagIds: Array.from(new Set(Array.from({ length: random.int(0, 3) }, () => random.zipf(popular, 2)))),
      dateCreated: created, dateModified: created + random.int(0, 30) * DAY,
    };
  }
  const owner = "perf-fixture-user";
  const playlistTracks: Record<string, string[]> = {};
  for (let i = 0; i < 40; i++) {
    const id = random.id();
    const size = random.int(20, Math.min(1_500, Math.max(25, Math.floor(songs / 20))));
    const members = new Set<string>();
    while (members.size < Math.min(size, trackUris.length)) members.add(random.pick(trackUris));
    playlistTracks[id] = [...members];
    const created = EPOCH_START + Math.floor(random.float() * span);
    playlists[`spotify:playlist:${id}`] = {
      name: `${title(random, random.int(1, 3))} ${i + 1}`, ownerName: owner, imageUrl: null, description: null, trackCount: members.size,
      snapshotId: `perf-snapshot-${id}`,
      rating: random.chance(0.6) ? random.int(1, 5) : 0, energy: random.chance(0.5) ? random.int(1, 10) : 0,
      tagIds: Array.from(new Set(Array.from({ length: random.int(0, 3) }, () => random.zipf(popular, 2)))),
      dateCreated: created, dateModified: created + random.int(0, 30) * DAY,
    };
  }

  const smartPlaylists: SmartPlaylistCriteria[] = buildSmartPlaylistCriteria(random, tagIds, popular).map(([name, criteria], i) => {
    const playlistId = random.id();
    const matches = compileTrackCriteria(criteria, taxonomy);
    const members = trackUris.filter((uri) => matches(tracks[uri]));
    playlistTracks[playlistId] = members;
    const createdAt = EPOCH_END - (60 - i) * DAY;
    return {
      id: `smart_perf${i}`, playlistId, playlistName: `Tagify: ${name}`, criteria, isActive: i !== 14,
      createdAt, updatedAt: createdAt, lastSyncAt: EPOCH_END - DAY, smartPlaylistTrackUris: members,
    };
  });

  // Liked songs: most of the library plus some untagged songs Spotify knows about.
  const likedSongs = trackUris.filter(() => random.chance(0.8));

  const smartAdd = largeSmartPlaylists
    ? addSmartAddPlaylists(tracks, trackUris, Object.fromEntries(tagIds.map((tag) => [tag, taxonomy.tagsById[tag].name])), smartPlaylists, playlistTracks, taxonomy)
    : undefined;

  const library: TagDataStructure = {
    schemaVersion: TAG_DATA_SCHEMA_VERSION,
    taxonomy,
    tracks,
    playlists,
    artists: artistData,
    smartPlaylists,
  };
  return {
    library,
    notes,
    spotify: { playlistTracks, likedSongs, artistNames, nowPlaying: trackUris[Math.floor(trackUris.length / 2)], owner },
    summary: {
      songs, categories: taxonomy.categoryOrder.length, tags: tagIds.length, artistsWithData: Object.keys(artistData).length,
      albumsWithData: Object.keys(playlists).filter((uri) => uri.startsWith("spotify:album:")).length,
      playlistsWithData: Object.keys(playlists).filter((uri) => uri.startsWith("spotify:playlist:")).length,
      smartPlaylists: smartPlaylists.length, notes: notes.length,
      taggedSongs: trackUris.filter((uri) => tracks[uri].tagIds.length).length,
    },
    ...(smartAdd ? { smartAdd } : {}),
  };
}

/** The library only, for callers that just need a TagDataStructure. */
export function createPerfLibrary(options: PerfLibraryOptions = {}): TagDataStructure {
  return createPerfFixture(options).library;
}
