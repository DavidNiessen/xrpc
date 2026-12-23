import { definePlugin, type PluginUpdate } from "@xrpc/sdk";

interface Settings {
  username: string;
  ratings: boolean;
  opponentName: boolean;
  showOpening: boolean;
  showBoard: boolean;
  watch: boolean;
  correspondence: boolean;
}

interface Side {
  user?: { id: string; name: string; title?: string };
  rating?: number;
  provisional?: boolean;
  aiLevel?: number;
}

interface Game {
  id: string;
  rated: boolean;
  variant: string;
  speed: string;
  createdAt: number;
  status: string;
  players: { white: Side; black: Side };
  opening?: { eco: string; name: string };
  moves?: string;
  clock?: { initial: number; increment: number };
  daysPerTurn?: number;
  arenaTour?: { name?: string };
}

const speeds: Record<string, string> = { ultraBullet: "UltraBullet" };
const variants: Record<string, string> = {
  chess960: "Chess960",
  kingOfTheHill: "King of the Hill",
  racingKings: "Racing Kings",
  threeCheck: "Three-check",
  fromPosition: "From position",
};
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Lichess writes quarter minutes as fractions, as in "½+0". */
export function formatClock({ clock, daysPerTurn }: Pick<Game, "clock" | "daysPerTurn">) {
  if (clock) {
    const fractions: Record<number, string> = { 15: "¼", 30: "½", 45: "¾" };
    const minutes = fractions[clock.initial] ?? String(clock.initial / 60);
    return `${minutes}+${clock.increment}`;
  }
  return daysPerTurn ? `${daysPerTurn} day${daysPerTurn === 1 ? "" : "s"}` : null;
}

function describe(side: Side): string {
  if (side.user) return side.user.name;
  return side.aiLevel ? `Stockfish level ${side.aiLevel}` : "Anonymous";
}

export function describeGame(game: Game, settings: Settings): PluginUpdate | null {
  if (game.status !== "started" && game.status !== "created") return null;
  if (game.speed === "correspondence" && !settings.correspondence) return null;
  const { white, black } = game.players;
  const isBlack = black.user?.id === settings.username.trim().toLowerCase();
  const [me, opponent] = isBlack ? [black, white] : [white, black];
  const named = settings.opponentName;
  const color = isBlack ? "black" : "white";
  const speed = speeds[game.speed] ?? capitalize(game.speed);
  const variant =
    game.variant === "standard" ? null : (variants[game.variant] ?? capitalize(game.variant));
  const plies = game.moves?.split(" ").filter(Boolean).length ?? 0;
  const opening = settings.showOpening ? game.opening : undefined;
  return {
    variables: {
      opponent: named ? describe(opponent) : "an opponent",
      opponentTitle: named ? opponent.user?.title : null,
      opponentRating: settings.ratings ? opponent.rating : null,
      player: me.user?.name,
      rating: settings.ratings ? me.rating : null,
      speed,
      variant,
      mode: variant ?? speed,
      clock: formatClock(game),
      rated: game.rated ? "Rated" : "Casual",
      color: capitalize(color),
      opening: opening?.name,
      openingName: opening?.name.split(":")[0],
      eco: opening?.eco,
      move: plies ? Math.ceil(plies / 2) : null,
      tournament: game.arenaTour?.name,
      // The picture contains both names. The number at the end makes Discord load the picture again after each move.
      board:
        settings.showBoard && named
          ? `https://lichess1.org/game/export/gif/thumbnail/${game.id}.gif?ply=${plies}`
          : null,
      url: `https://lichess.org/${game.id}/${color}`,
      opponentUrl:
        named && opponent.user
          ? `https://lichess.org/@/${encodeURIComponent(opponent.user.name)}`
          : null,
      startedAt: game.createdAt,
    },
    // Not part of the manifest: without it, the app adds its own button.
    ...(settings.watch ? { presence: { buttons: [{ label: "Watch", url: "{url}" }] } } : {}),
  };
}

/** Bridges the time in which Lichess does not answer. */
let last: { username: string; game: Game } | null = null;

export default definePlugin<Settings>({
  activate() {
    last = null;
  },

  async update(ctx) {
    const username = ctx.settings.username.trim();
    let status: number;
    try {
      const response = await ctx.http.fetch(
        `https://lichess.org/api/user/${encodeURIComponent(username)}/current-game`,
        {
          headers: { accept: "application/json" },
          query: { moves: true, opening: true, tags: false, clocks: false, evals: false },
        },
      );
      status = response.status;
      if (response.ok) last = { username, game: response.json<Game>() };
    } catch (error) {
      ctx.log.warn("Lichess did not answer:", error);
      return null;
    }
    if (status === 404) {
      throw new Error(`Lichess has no games by a user called "${username}".`);
    }
    if (status !== 200) ctx.log.warn(`Lichess answered with status ${status}`);
    const update = last?.username === username ? describeGame(last.game, ctx.settings) : null;
    // Lichess asks to wait for a full minute after this status.
    return update && status === 429 ? { ...update, nextUpdate: 65_000 } : update;
  },
});
