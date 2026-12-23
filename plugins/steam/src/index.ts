import { definePlugin, type PluginContext } from "@xrpc/sdk";

interface Settings {
  apiKey: string;
  steamId: string;
  showPlaytime: boolean;
  nonSteam: boolean;
  hidden: string[];
}

interface Player {
  personaname?: string;
  profileurl?: string;
  avatarfull?: string;
  /** Missing while no game runs or the profile hides it. */
  gameid?: string;
  gameextrainfo?: string;
}

/** Minutes */
interface Playtime {
  playtime_forever?: number;
  playtime_2weeks?: number;
}

interface StoreItem {
  name?: string;
  assets?: { asset_url_format?: string; header?: string };
}

type Session = { gameId: string; startedAt: number; seenAt: number };
type Artwork = Record<string, string>;

const API = "https://api.steampowered.com";
const IMAGES = "https://shared.akamai.steamstatic.com/store_item_assets/";
/** Longer than a restart of xrpc or the computer takes. */
const SESSION_GAP = 10 * 60_000;
const PLAYTIME_LIFETIME = 10 * 60_000;
const ARTWORK_CACHE = 100;

const keyError = () =>
  new Error("Steam does not accept the API key. Copy it again from steamcommunity.com/dev/apikey.");

/** Shortcuts to other games have an ID beyond 32 bits. */
export const isSteamApp = (gameId: string) => /^\d{1,10}$/.test(gameId) && Number(gameId) < 2 ** 32;

export function formatPlaytime(minutes: number | undefined): string | null {
  if (!minutes) return null;
  const hours = Math.floor(minutes / 60);
  const [count, unit] = hours ? [hours, "hour"] : [minutes, "minute"];
  return `${String(count).replace(/\B(?=(\d{3})+$)/g, ",")} ${unit}${count === 1 ? "" : "s"}`;
}

export function isHidden(game: { id: string; name: string }, hidden: string[]): boolean {
  return hidden.some((entry) => {
    const text = entry.trim().toLowerCase();
    return text !== "" && (text === game.id || game.name.toLowerCase().includes(text));
  });
}

/** Newer games keep their pictures under addresses that only this request knows. */
async function findArtwork(ctx: PluginContext<Settings>, appId: string): Promise<string> {
  const cache = (await ctx.storage.get<Artwork>("artwork")) ?? {};
  const known = cache[appId];
  if (known) return known;
  const fallback = `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`;
  try {
    const response = await ctx.http.fetch(`${API}/IStoreBrowseService/GetItems/v1/`, {
      query: {
        key: ctx.settings.apiKey.trim(),
        input_json: JSON.stringify({
          ids: [{ appid: Number(appId) }],
          context: { language: "english", country_code: "US" },
          data_request: { include_assets: true },
        }),
      },
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
    const { response: answer } = response.json<{ response?: { store_items?: StoreItem[] } }>();
    const assets = answer?.store_items?.[0]?.assets;
    const artwork =
      assets?.asset_url_format && assets.header
        ? IMAGES + assets.asset_url_format.replace("${FILENAME}", assets.header)
        : fallback;
    const entries = [...Object.entries(cache), [appId, artwork] as const].slice(-ARTWORK_CACHE);
    await ctx.storage.set("artwork", Object.fromEntries(entries));
    return artwork;
  } catch (error) {
    ctx.log.warn("Artwork lookup failed:", error);
    return fallback;
  }
}

let playtime: { appId: string; value: Playtime | null; at: number } | null = null;

async function findPlaytime(ctx: PluginContext<Settings>, appId: string): Promise<Playtime | null> {
  if (playtime?.appId === appId && Date.now() - playtime.at < PLAYTIME_LIFETIME) {
    return playtime.value;
  }
  let value: Playtime | null = null;
  try {
    const response = await ctx.http.fetch(`${API}/IPlayerService/GetRecentlyPlayedGames/v1/`, {
      query: { key: ctx.settings.apiKey.trim(), steamid: ctx.settings.steamId.trim() },
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
    const { response: answer } = response.json<{
      response?: { games?: (Playtime & { appid: number })[] };
    }>();
    value = answer?.games?.find((game) => String(game.appid) === appId) ?? null;
  } catch (error) {
    ctx.log.warn("Playtime lookup failed:", error);
  }
  playtime = { appId, value, at: Date.now() };
  return value;
}

/** Written down, so that the timer goes on after a restart. */
async function sessionStart(ctx: PluginContext<Settings>, gameId: string): Promise<number> {
  const now = Date.now();
  const last = await ctx.storage.get<Session>("session");
  const same = last?.gameId === gameId && now - last.seenAt < SESSION_GAP;
  const startedAt = same ? last.startedAt : now;
  await ctx.storage.set("session", { gameId, startedAt, seenAt: now });
  return startedAt;
}

export default definePlugin<Settings>({
  activate() {
    playtime = null;
  },

  async update(ctx) {
    const { settings } = ctx;
    const steamId = settings.steamId.trim();
    let status: number;
    let player: Player | undefined;
    try {
      const response = await ctx.http.fetch(`${API}/ISteamUser/GetPlayerSummaries/v2/`, {
        query: { key: settings.apiKey.trim(), steamids: steamId },
      });
      status = response.status;
      if (response.ok) {
        const answer = response.json<{ response?: { players?: Player[] } }>();
        player = answer.response?.players?.[0];
      }
    } catch (error) {
      ctx.log.warn("Steam did not answer:", error);
      return null;
    }
    if (status === 401 || status === 403) throw keyError();
    if (status < 200 || status > 299) {
      // Steam is down for maintenance every Tuesday.
      ctx.log.warn(`Steam answered with status ${status}`);
      return null;
    }
    if (!player) throw new Error(`Steam does not know the SteamID64 ${steamId}.`);

    const gameId = player.gameid;
    if (!gameId) return null;
    const onSteam = isSteamApp(gameId);
    const game = player.gameextrainfo?.trim() || (onSteam ? `App ${gameId}` : "");
    if (!game || (!onSteam && !settings.nonSteam)) return null;
    if (isHidden({ id: gameId, name: game }, settings.hidden)) return null;

    const played = onSteam && settings.showPlaytime ? await findPlaytime(ctx, gameId) : null;
    return {
      variables: {
        game,
        appId: onSteam ? gameId : null,
        artwork: onSteam ? await findArtwork(ctx, gameId) : null,
        storeUrl: onSteam ? `https://store.steampowered.com/app/${gameId}` : null,
        playtime: formatPlaytime(played?.playtime_forever),
        hours: played?.playtime_forever ? Math.floor(played.playtime_forever / 60) : null,
        recentPlaytime: formatPlaytime(played?.playtime_2weeks),
        player: player.personaname,
        avatar: player.avatarfull,
        profileUrl: player.profileurl,
        startedAt: await sessionStart(ctx, gameId),
      },
    };
  },
});
