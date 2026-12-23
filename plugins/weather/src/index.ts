import { definePlugin, type HttpOptions, type PluginContext } from "@xrpc/sdk";
import { conditionOf, directionOf } from "./conditions";

interface Settings {
  city: string;
  hideCity: boolean;
  placeName: string;
  temperature: "celsius" | "fahrenheit";
  wind: "kmh" | "mph" | "ms" | "kn";
}

type Place = {
  query: string;
  name: string;
  region: string;
  country: string;
  latitude: number;
  longitude: number;
};

/** https://open-meteo.com/en/docs/geocoding-api leaves empty fields and empty results out. */
interface Search {
  results?: {
    name: string;
    latitude: number;
    longitude: number;
    country?: string;
    admin1?: string;
  }[];
}

/** https://open-meteo.com/en/docs */
type Forecast = {
  utc_offset_seconds: number;
  current: {
    temperature_2m: number;
    apparent_temperature: number;
    relative_humidity_2m: number;
    is_day: 0 | 1;
    weather_code: number;
    wind_speed_10m: number;
    wind_direction_10m: number;
  };
  daily: {
    temperature_2m_max: (number | null)[];
    temperature_2m_min: (number | null)[];
    precipitation_probability_max: (number | null)[];
    sunrise: number[];
    sunset: number[];
  };
};

type Report = { place: string; units: string; at: number; forecast: Forecast };

const windUnits = { kmh: "km/h", mph: "mph", ms: "m/s", kn: "kn" };
const MINUTE = 60_000;

/** The answer, or `null` while the service is out of reach. */
async function ask<T>(
  ctx: PluginContext<Settings>,
  url: string,
  query: HttpOptions["query"],
): Promise<T | null> {
  let response: Awaited<ReturnType<typeof ctx.http.fetch>>;
  try {
    response = await ctx.http.fetch(url, { query });
  } catch (error) {
    if (String(error).includes("permission")) throw error;
    ctx.log.warn("The weather service cannot be reached.", error);
    return null;
  }
  if (response.status === 429 || response.status >= 500) {
    ctx.log.warn(`The weather service is busy (status ${response.status}).`);
    return null;
  }
  if (!response.ok) {
    let reason = `status ${response.status}`;
    try {
      reason = response.json<{ reason?: string }>().reason ?? reason;
    } catch {
      // The status has to do.
    }
    throw new Error(`The weather service refused the request: ${reason}`);
  }
  return response.json<T>();
}

async function findPlace(ctx: PluginContext<Settings>): Promise<Place | null> {
  const query = ctx.settings.city.trim();
  const known = await ctx.storage.get<Place>("place");
  if (known?.query === query) return known;
  const found = await ask<Search>(ctx, "https://geocoding-api.open-meteo.com/v1/search", {
    name: query,
    count: 1,
    language: "en",
    format: "json",
  });
  if (!found) return null;
  const [match] = found.results ?? [];
  if (!match) {
    throw new Error(
      `No place called "${query}" was found. Check the spelling or add the country, such as "Paris, France".`,
    );
  }
  // Two decimals are about a kilometre, which is finer than the forecast.
  const round = (value: number) => Math.round(value * 100) / 100;
  const place: Place = {
    query,
    name: match.name,
    region: match.admin1 ?? "",
    country: match.country ?? "",
    latitude: round(match.latitude),
    longitude: round(match.longitude),
  };
  await ctx.storage.set("place", place);
  return place;
}

/** Asks four times an hour. Without a connection, the last weather is good for two hours. */
async function currentReport(ctx: PluginContext<Settings>, place: Place): Promise<Report | null> {
  const { temperature, wind } = ctx.settings;
  const units = `${temperature}/${wind}`;
  const stored = await ctx.storage.get<Report>("report");
  const last = stored?.place === place.query && stored.units === units ? stored : null;
  const age = last ? Date.now() - last.at : Number.POSITIVE_INFINITY;
  if (age < 15 * MINUTE) return last;

  const forecast = await ask<Forecast>(ctx, "https://api.open-meteo.com/v1/forecast", {
    latitude: place.latitude,
    longitude: place.longitude,
    current:
      "temperature_2m,apparent_temperature,relative_humidity_2m,is_day,weather_code,wind_speed_10m,wind_direction_10m",
    daily: "temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset",
    temperature_unit: temperature,
    wind_speed_unit: wind,
    timeformat: "unixtime",
    timezone: "auto",
    forecast_days: 1,
  });
  if (!forecast) return age < 120 * MINUTE ? last : null;
  const report: Report = { place: place.query, units, at: Date.now(), forecast };
  await ctx.storage.set("report", report);
  return report;
}

/** Unix seconds as the clock at the place shows them. */
export function clockAt(seconds: number, offset: number): string {
  return new Date((seconds + offset) * 1000).toISOString().slice(11, 16);
}

export default definePlugin<Settings>({
  async update(ctx) {
    const { settings } = ctx;
    const place = await findPlace(ctx);
    if (!place) return null;

    const report = await currentReport(ctx, place);
    if (!report) return null;
    const { current, daily, utc_offset_seconds: offset } = report.forecast;
    const condition = conditionOf(current.weather_code, current.is_day === 1);
    const whole = (value: number | null | undefined) =>
      typeof value === "number" ? Math.round(value) : null;
    const [sunrise] = daily.sunrise;
    const [sunset] = daily.sunset;
    // The times of sunrise and sunset would give the place away.
    const open = !settings.hideCity;
    return {
      variables: {
        condition: condition.text,
        emoji: condition.emoji,
        image: condition.image,
        temperature: whole(current.temperature_2m),
        unit: settings.temperature === "fahrenheit" ? "°F" : "°C",
        feelsLike: whole(current.apparent_temperature),
        high: whole(daily.temperature_2m_max[0]),
        low: whole(daily.temperature_2m_min[0]),
        rainChance: whole(daily.precipitation_probability_max[0]),
        humidity: whole(current.relative_humidity_2m),
        wind: whole(current.wind_speed_10m),
        windUnit: windUnits[settings.wind],
        windDirection: directionOf(current.wind_direction_10m),
        day: current.is_day === 1,
        place: open ? place.name : settings.placeName.trim(),
        city: open ? place.name : null,
        region: open ? place.region : null,
        country: open ? place.country : null,
        sunrise: open && sunrise ? clockAt(sunrise, offset) : null,
        sunset: open && sunset ? clockAt(sunset, offset) : null,
      },
    };
  },
});
