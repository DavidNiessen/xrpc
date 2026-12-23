interface Condition {
  text: string;
  emoji: string;
  image: string;
}

const picture = (code: string) =>
  `https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@1.1.0/assets/${code}.webp`;

const looks = {
  sun: ["☀️", picture("2600-fe0f")],
  moon: ["🌙", picture("1f319")],
  sunCloud: ["🌤️", picture("1f324-fe0f")],
  halfCloud: ["⛅", picture("26c5")],
  cloud: ["☁️", picture("2601-fe0f")],
  fog: ["🌫️", picture("1f32b-fe0f")],
  sunRain: ["🌦️", picture("1f326-fe0f")],
  rain: ["🌧️", picture("1f327-fe0f")],
  snow: ["🌨️", picture("1f328-fe0f")],
  storm: ["⛈️", picture("26c8-fe0f")],
  ice: ["🧊", picture("1f9ca")],
} as const;

/** Codes in use by Open-Meteo: words, look by day, look by night if it differs. */
const codes: Record<number, [text: string, day: keyof typeof looks, night?: keyof typeof looks]> = {
  0: ["Clear sky", "sun", "moon"],
  1: ["Mostly clear", "sunCloud", "moon"],
  2: ["Partly cloudy", "halfCloud", "cloud"],
  3: ["Overcast", "cloud"],
  45: ["Fog", "fog"],
  48: ["Freezing fog", "fog"],
  51: ["Light drizzle", "sunRain", "rain"],
  53: ["Drizzle", "rain"],
  55: ["Heavy drizzle", "rain"],
  56: ["Light freezing drizzle", "ice"],
  57: ["Freezing drizzle", "ice"],
  61: ["Light rain", "rain"],
  63: ["Rain", "rain"],
  65: ["Heavy rain", "rain"],
  66: ["Light freezing rain", "ice"],
  67: ["Freezing rain", "ice"],
  71: ["Light snow", "snow"],
  73: ["Snow", "snow"],
  75: ["Heavy snow", "snow"],
  77: ["Snow grains", "snow"],
  80: ["Light showers", "sunRain", "rain"],
  81: ["Showers", "rain"],
  82: ["Violent showers", "rain"],
  85: ["Light snow showers", "snow"],
  86: ["Snow showers", "snow"],
  95: ["Thunderstorm", "storm"],
  96: ["Thunderstorm with hail", "storm"],
  99: ["Thunderstorm with heavy hail", "storm"],
};

export const knownCodes = Object.keys(codes).map(Number);

export function conditionOf(code: number, isDay: boolean): Condition {
  const [text, day, night = day] = codes[code] ?? ["Weather", "halfCloud"];
  const [emoji, image] = looks[isDay ? day : night];
  return { text, emoji, image };
}

const directions = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
export const directionOf = (degrees: number) =>
  directions[Math.round((((degrees % 360) + 360) % 360) / 45) % 8];
