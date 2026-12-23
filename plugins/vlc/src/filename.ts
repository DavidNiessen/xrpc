export interface FileInfo {
  title: string;
  year: number | null;
  /** Only for episodes. `title` is the series then. */
  season: number | null;
  episode: number | null;
  episodeTitle: string;
}

const videoExtension =
  /\.(mkv|mp4|m4v|avi|mov|wmv|flv|webm|mpe?g|m2?ts|ts|vob|ogv|ogm|3gp|divx|rmvb|asf|iso)$/i;
const audioExtension =
  /\.(mp3|flac|m4a|m4b|aac|ogg|oga|opus|wav|wma|aiff?|ape|alac|mka|mid|dsf|wv)$/i;

/** Words that only occur in the names of releases. The title ends before the first one. */
const release =
  /[ ([{]+(?:\d{3,4}[pi]|[48]k|uhd|hdr(?:10)?\+?|web[ -]?(?:dl|rip)|web(?= (?:[hx] ?26|\d{3,4}p))|blu-?ray|b[dr]rip|dvd(?:rip|scr|[59])?|hd(?:tv|rip)|pdtv|remux|[xh] ?26[45]|hevc|avc|av1|xvid|divx|10 ?bit|aac(?:\d.*)?|e?ac3|ddp?(?: ?\d.*)?|dts(?:-?hd)?|truehd|atmos)(?=$|[ )\]},.-])/i;
/** These could be part of a title too, so they only go if they come last. */
const leftovers =
  /[ ([{]+(?:proper|repack|extended(?: (?:cut|edition))?|unrated|uncut|remastered|directors? cut|theatrical|imax|multi|dual|internal|limited|complete)[)\]}]?$/i;

export const mediaType = (filename: string): "video" | "audio" | null => {
  if (videoExtension.test(filename)) return "video";
  return audioExtension.test(filename) ? "audio" : null;
};

function clean(text: string): string {
  const end = text.search(release);
  let result = end >= 0 ? text.slice(0, end) : text;
  for (let before = ""; before !== result; ) {
    before = result;
    result = result.replace(leftovers, "").replace(/[ \-([{]+$/, "");
  }
  result = result.replace(/^[ \-)\]}]+/, "").trim();
  return result === result.toLowerCase()
    ? result.replace(/(^| )\p{L}/gu, (start) => start.toUpperCase())
    : result;
}

/** Turns `The.Expanse.S02E05.Home.1080p.BluRay.x265-GRP.mkv` into its parts. */
export function parseFileName(filename: string): FileInfo {
  let name = filename.replace(videoExtension, "").replace(audioExtension, "");
  // Groups that translate anime put their name in front: "[Group] Show - 05 [1080p]".
  const group = /^\[[^\]]+\][ _.]*/.exec(name)?.[0] ?? "";
  name = name.slice(group.length) || name;
  if (!name.includes(" ")) name = name.replace(/[._]/g, " ");
  name = name.replace(/_/g, " ").replace(/ +/g, " ").trim();

  const code =
    /(?:^|[ ([-])s(\d{1,2})[ .-]?e(\d{1,3})(?:-?e\d{1,3})*(?=$|[ )\].-])/i.exec(name) ??
    /(?:^|[ ([-])(\d{1,2})x(\d{2,3})(?=$|[ )\].-])/i.exec(name) ??
    (group ? / - ()(\d{1,3})(?:v\d)?(?=$| )/.exec(name) : null);
  const show = code ? name.slice(0, code.index) : "";
  const main = code && show.trim() ? show : name;

  // The last year counts, as in "Blade Runner 2049 (2017)", but never the first word.
  const year = [...main.matchAll(/(?<=[^ ] *)[ ([]+((?:19|20)\d{2})(?=$|[ )\]])/g)]
    .filter((match) => Number(match[1]) <= new Date().getFullYear() + 1)
    .at(-1);
  const title = clean(year ? main.slice(0, year.index) : main) || filename;
  return {
    title,
    year: year ? Number(year[1]) : null,
    season: code?.[1] ? Number(code[1]) : null,
    episode: code ? Number(code[2]) : null,
    episodeTitle: code ? clean(` ${name.slice(code.index + code[0].length)}`) : "",
  };
}
