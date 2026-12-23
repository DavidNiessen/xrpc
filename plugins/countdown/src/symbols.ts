interface Symbol {
  emoji: string;
  /** File in the picture set, the code points of the emoji. */
  code: string;
}

export const symbols: Record<string, Symbol | undefined> = {
  party: { emoji: "🎉", code: "1f389" },
  birthday: { emoji: "🎂", code: "1f382" },
  christmas: { emoji: "🎄", code: "1f384" },
  newYear: { emoji: "🎆", code: "1f386" },
  halloween: { emoji: "🎃", code: "1f383" },
  easter: { emoji: "🐰", code: "1f430" },
  heart: { emoji: "❤️", code: "2764-fe0f" },
  wedding: { emoji: "💍", code: "1f48d" },
  baby: { emoji: "👶", code: "1f476" },
  graduation: { emoji: "🎓", code: "1f393" },
  exam: { emoji: "📚", code: "1f4da" },
  holiday: { emoji: "🏝️", code: "1f3dd-fe0f" },
  flight: { emoji: "✈️", code: "2708-fe0f" },
  concert: { emoji: "🎤", code: "1f3a4" },
  game: { emoji: "🎮", code: "1f3ae" },
  movie: { emoji: "🎬", code: "1f3ac" },
  sport: { emoji: "🏆", code: "1f3c6" },
  launch: { emoji: "🚀", code: "1f680" },
  home: { emoji: "🏡", code: "1f3e1" },
  weekend: { emoji: "🍹", code: "1f379" },
  hourglass: { emoji: "⏳", code: "23f3" },
};

export const pictureOf = ({ code }: Symbol) =>
  `https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@1.1.0/assets/${code}.webp`;
