// @vitest-environment node
import { describe, expect, it } from "vitest";
import { validRymCandidate, type SpotifyAlbumCandidate, type SpotifyAlbumSearchResult } from "../rym/albumCandidate";
import type { RymRelease } from "../rym/rymExport.mjs";
import { describeRymMatch, looseRymKey, preselectRymAlbum, rankRymCandidates, suggestRymAlbum } from "../rym/rymMatching";

// Cases below mirror releases and Spotify results observed in the live 128-release acceptance export.
let next = 0;
const release = (title: string, artists: string[], year: number | null, releaseType = "album"): RymRelease => ({
  id: String(++next), url: `https://rateyourmusic.com/release/${releaseType}/x/${next}/`, title, artists, year, releaseType, tags: ["rock"],
});
const album = (title: string, artists: string[], year: number | null, releaseType = "ALBUM", playable = true): SpotifyAlbumCandidate => ({
  uri: `spotify:album:${String(++next).padStart(22, "a")}`, title, artists, year, releaseType, playable, imageUrl: null,
});
const results = (...albums: SpotifyAlbumCandidate[]): Extract<SpotifyAlbumSearchResult, { status: "available" }> => ({ status: "available", albums, hasMore: true, omittedResults: false });
const other = album("Rust Cathedral", ["Rust Cathedral"], 1980);

describe("automatic RYM album matching", () => {
  it("preselects a unique exact identity even when Spotify has more result pages", () => {
    const exact = album("Total Dissent", ["Rust Cathedral"], 2010);
    expect(preselectRymAlbum(release("Total Dissent", ["Rust Cathedral"], 2010), results(exact, other))).toBe(exact);
  });

  it("ignores punctuation, accents, spacing and ampersands", () => {
    expect(looseRymKey("Overclocked...to Self-Repair")).toBe(looseRymKey("Overclocked…To Self-Repair"));
    expect(looseRymKey("Morvïn")).toBe(looseRymKey("Morvin"));
    const telex = album("Calm & Clear / Orbit Relay", ["The Paper Lanterns"], 1995, "SINGLE");
    expect(preselectRymAlbum(release("Calm and Clear / Orbit Relay", ["The Paper Lanterns"], 1995, "single"), results(telex))).toBe(telex);
    const war = album("Ash and Rain", ["Morvin"], 1984);
    expect(preselectRymAlbum(release("Ash and Rain", ["Morvïn"], 1984), results(war))).toBe(war);
  });

  it("accepts Spotify's EP suffix and its single type for EPs", () => {
    const dormancy = album("The End Of Stillness - EP", ["Morvin"], 2020, "EP");
    expect(preselectRymAlbum(release("The End of Stillness", ["Morvin"], 2020, "ep"), results(dormancy))).toBe(dormancy);
    const creep = album("Driftwood", ["The Paper Lanterns"], 1992, "SINGLE");
    expect(preselectRymAlbum(release("Driftwood", ["The Paper Lanterns"], 1992, "ep"), results(creep))).toBe(creep);
  });

  it("matches localized RYM names written as native [Latin]", () => {
    const anger = album("St. Ember", ["Iron Orchard"], 2003);
    expect(preselectRymAlbum(release("セイント・エンバー [St. Ember]", ["アイアンオーチャード [Iron Orchard]"], 2003), results(anger))).toBe(anger);
  });

  it("requires review for editions, other versions, duplicates, year or type differences and missing data", () => {
    const killEmAll = release("Hold 'Em All", ["Iron Orchard"], 1983);
    expect(preselectRymAlbum(killEmAll, results(album("Hold 'Em All (Remastered)", ["Iron Orchard"], 1983)))).toBeNull();
    const bleach = release("Rinse", ["Velvet Static"], 1989);
    expect(preselectRymAlbum(bleach, results(album("Rinse", ["Velvet Static"], 1989), album("Rinse (Deluxe Edition)", ["Velvet Static"], 1989)))).toBeNull();
    const reload = release("Rewind", ["Iron Orchard"], 1997);
    expect(preselectRymAlbum(reload, results(album("Rewind", ["Iron Orchard"], 1997), album("Rewind", ["Iron Orchard"], 1997)))).toBeNull();
    expect(preselectRymAlbum(release("Driftwood", ["The Paper Lanterns"], 1993, "single"), results(album("Driftwood", ["The Paper Lanterns"], 1992, "SINGLE")))).toBeNull();
    expect(preselectRymAlbum(release("Cobalt", ["Velvet Static"], 1992, "single"), results(album("Cobalt", ["Velvet Static"], 1992, "COMPILATION")))).toBeNull();
    expect(preselectRymAlbum(release("Lila", ["Dale Fenwick", "Iron Orchard"], 2011), results(album("Lila", ["Dale Fenwick"], 2011)))).toBeNull();
    const hollowface = album("Hollowface", ["Morvin"], 1989);
    expect(preselectRymAlbum(release("Hollowface", ["Morvin"], null), results(hollowface))).toBeNull();
    expect(preselectRymAlbum(release("Hollowface", ["Morvin"], 1989), { ...results(hollowface), omittedResults: true })).toBeNull();
    expect(preselectRymAlbum(release("Hollowface", ["Morvin"], 1989), results({ ...hollowface, playable: false }))).toBeNull();
    expect(preselectRymAlbum(release("Hollowface", ["Morvin"], 1989), { status: "unavailable" })).toBeNull();
  });

  it("does not treat a different title that starts the same as another version", () => {
    const sm = album("T&N", ["Iron Orchard"], 1999);
    expect(preselectRymAlbum(release("T&N", ["Iron Orchard"], 1999), results(sm, album("T&N2", ["Iron Orchard"], 2020)))).toBe(sm);
  });
});

describe("RYM album suggestions", () => {
  it("ranks the closest album first and suggests it with plain-language differences", () => {
    const remaster = album("Hold 'Em All (Remastered)", ["Iron Orchard"], 1983);
    const ranked = rankRymCandidates(release("Hold 'Em All", ["Iron Orchard"], 1983), [other, album("Iron Orchard (Remastered)", ["Iron Orchard"], 1991), remaster]);
    expect(ranked[0]).toBe(remaster);
    const source = release("Hold 'Em All", ["Iron Orchard"], 1983);
    expect(suggestRymAlbum(source, ranked)).toBe(remaster);
    expect(describeRymMatch(source, remaster, ranked)).toEqual(["Different edition"]);
  });

  it("explains year, type and other versions", () => {
    const creep = album("Driftwood", ["The Paper Lanterns"], 1992, "SINGLE");
    expect(describeRymMatch(release("Driftwood", ["The Paper Lanterns"], 1993, "single"), creep)).toEqual(["Spotify lists 1992"]);
    const lithium = album("Cobalt", ["Velvet Static"], 1992, "COMPILATION");
    expect(describeRymMatch(release("Cobalt", ["Velvet Static"], 1992, "single"), lithium)).toEqual(["Spotify lists a compilation"]);
    const bleach = album("Rinse", ["Velvet Static"], 1989);
    expect(describeRymMatch(release("Rinse", ["Velvet Static"], 1989), bleach, [bleach, album("Rinse (Deluxe Edition)", ["Velvet Static"], 1989)])).toEqual(["1 other version on Spotify"]);
  });

  it("tolerates censored titles but never suggests another artist's album", () => {
    const live = album("Live S**t: Feast & Famine", ["Iron Orchard"], 1993);
    const binge = release("Live Shit: Feast & Famine", ["Iron Orchard"], 1993);
    expect(suggestRymAlbum(binge, rankRymCandidates(binge, [other, live]))).toBe(live);
    expect(describeRymMatch(binge, live)).toEqual(["Title differs"]);
    const sixFeet = release("Nine Miles Down Under EP", ["Iron Orchard"], 2010, "ep");
    expect(suggestRymAlbum(sixFeet, rankRymCandidates(sixFeet, [album("Nine Miles Under", ["Mira Solenne"], 2016, "SINGLE")]))).toBeNull();
  });

  it("does not suggest albums with different numbers or years more than one apart", () => {
    const woodstock = release("Riverstock 94", ["Various Artists"], 1994);
    expect(suggestRymAlbum(woodstock, rankRymCandidates(woodstock, [album("Riverstock '99", ["Various Artists"], 1994, "COMPILATION")]))).toBeNull();
    const promo = release("Iron Orchard", ["Iron Orchard"], 1988, "ep");
    expect(suggestRymAlbum(promo, rankRymCandidates(promo, [album("Iron Orchard (Remastered)", ["Iron Orchard"], 1991)]))).toBeNull();
  });

  it("prefers the closest edition when several need review", () => {
    const justice = release("...And Mercy for None", ["Iron Orchard"], 1988);
    const boxSet = album("...And Mercy for None (Remastered Deluxe Box Set)", ["Iron Orchard"], 1988);
    const remaster = album("...And Mercy for None (Remastered)", ["Iron Orchard"], 1988);
    expect(suggestRymAlbum(justice, rankRymCandidates(justice, [boxSet, remaster]))).toBe(remaster);
  });

  it("does not suggest an unrelated title or an unavailable album", () => {
    const morvin = release("Morvin", ["Morvin"], 2003);
    expect(suggestRymAlbum(morvin, rankRymCandidates(morvin, [album("The Best of Morvin", ["Morvin"], 1992, "COMPILATION")]))).toBeNull();
    const angel = release("Velvet Rat", ["Morvin"], 1991);
    expect(suggestRymAlbum(angel, rankRymCandidates(angel, [album("Velvet Rat", ["Morvin"], 1991, "ALBUM", false)]))).toBeNull();
  });
});

describe("validRymCandidate", () => {
  const album: SpotifyAlbumCandidate = { uri: "spotify:album:4LH4d3cOWNNsVw41Gqt2kv", title: "Hollowface", artists: ["Morvin"],
    year: 1989, releaseType: "album", playable: true, imageUrl: "https://i.scdn.co/image/example" };

  it("accepts a complete Spotify album", () => {
    expect(validRymCandidate(album)).toBe(true);
    expect(validRymCandidate({ ...album, year: null, releaseType: null, imageUrl: null })).toBe(true);
  });

  it.each([
    ["a track link", { uri: "spotify:track:4LH4d3cOWNNsVw41Gqt2kv" }],
    ["an empty title", { title: "  " }],
    ["no artists", { artists: [] }],
    ["an impossible year", { year: 99 }],
    ["an insecure cover", { imageUrl: "http://example.com/cover.jpg" }],
    ["unknown playability", { playable: "yes" }],
  ])("rejects %s", (_name, change) => {
    expect(validRymCandidate({ ...album, ...change })).toBe(false);
  });
});
