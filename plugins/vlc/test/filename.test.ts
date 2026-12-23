import { expect, it } from "vitest";
import { mediaType, parseFileName } from "../src/filename";

it.each([
  ["Arrival.2016.1080p.BluRay.x264-GRP.mkv", "Arrival", 2016],
  ["Blade.Runner.2049.2017.2160p.UHD.BluRay.mkv", "Blade Runner 2049", 2017],
  ["Blade Runner 2049.mkv", "Blade Runner 2049", null],
  ["2001.A.Space.Odyssey.1968.REMASTERED.720p.mkv", "2001 A Space Odyssey", 1968],
  ["1917.mkv", "1917", null],
  ["1917 (2019) [1080p].mp4", "1917", 2019],
  ["the_big_lebowski_(1998).avi", "The Big Lebowski", 1998],
  ["Charlotte's Web.mp4", "Charlotte's Web", null],
  ["Dune Part Two (2024) {imdb-tt15239678}.mkv", "Dune Part Two", 2024],
  ["Aliens.Directors.Cut.1080p.WEB-DL.DDP5.1.H.264.mkv", "Aliens", null],
  ["Holiday 2019-08-12.mp4", "Holiday 2019-08-12", null],
  ["Lecture 3 - Intro to HTTP.mp4", "Lecture 3 - Intro to HTTP", null],
  ["Dr. Strangelove.mkv", "Dr. Strangelove", null],
  ["1080p.mkv", "1080p", null],
])("reads the film %s", (filename, title, year) => {
  expect(parseFileName(filename)).toEqual({
    title,
    year,
    season: null,
    episode: null,
    episodeTitle: "",
  });
});

it.each([
  ["The.Expanse.S02E05.Home.1080p.BluRay.x265-GRP.mkv", "The Expanse", 2, 5, "Home"],
  ["The Expanse - S02E05 - Home.mkv", "The Expanse", 2, 5, "Home"],
  ["severance.s01e03.web.h264-grp.mkv", "Severance", 1, 3, ""],
  ["Friends 1x02 The One With the Sonogram.avi", "Friends", 1, 2, "The One With the Sonogram"],
  ["Doctor.Who.2005.S01E01.Rose.720p.mkv", "Doctor Who", 1, 1, "Rose"],
  ["Show.S01E01E02.1080p.mkv", "Show", 1, 1, ""],
  ["[Group] Frieren - 05v2 [1080p].mkv", "Frieren", null, 5, ""],
  ["[Group]_Mushishi_-_12_[720p].mkv", "Mushishi", null, 12, ""],
])("reads the episode %s", (filename, title, season, episode, episodeTitle) => {
  expect(parseFileName(filename)).toMatchObject({ title, season, episode, episodeTitle });
});

it("keeps an episode code without a series", () => {
  expect(parseFileName("S01E02.mkv")).toMatchObject({ title: "S01E02", season: 1, episode: 2 });
});

it("tells video from audio", () => {
  expect(mediaType("a.MKV")).toBe("video");
  expect(mediaType("a.flac")).toBe("audio");
  expect(mediaType("watch?v=abc")).toBeNull();
});
