class ForecastLimit extends Error {}
const cache = new Map();
const batchSize = 40;

async function observations(trip) {
  const first = Math.floor(trip.now / 3600) * 3600;
  const missing = trip.locations.filter((point) => {
    const item = cache.get(String(point));
    return (
      !item ||
      item.expires <= Date.now() ||
      item.start > first ||
      item.end < first + (trip.hours + 1) * 3600
    );
  });
  const pending = new Map();
  for (let i = 0; i < missing.length; i += batchSize) {
    const points = missing.slice(i, i + batchSize);
    const params = new URLSearchParams({
      latitude: points.map((p) => p[1]).join(","),
      longitude: points.map((p) => p[0]).join(","),
      hourly: "wind_speed_10m,rain,showers,snowfall",
      timeformat: "unixtime",
      forecast_hours: trip.hours + 3,
      past_hours: 2,
      wind_speed_unit: "mph",
      precipitation_unit: "inch",
    });
    const response = await fetch(
      "https://api.open-meteo.com/v1/forecast?" + params,
      { signal: AbortSignal.timeout(15000), referrerPolicy: "no-referrer" },
    );
    if (response.status === 429) throw new ForecastLimit();
    if (!response.ok) throw new Error();
    const body = await response.json();
    const rows = Array.isArray(body) ? body : [body];
    const indexed = rows.some((row) => "location_id" in row);
    if (rows.length !== points.length) throw new Error();
    rows.forEach(({ location_id, hourly, hourly_units }, position) => {
      const point = points[indexed ? (location_id ?? 0) : position];
      if (!point || pending.has(String(point))) throw new Error();
      pending.set(String(point), { point, hourly, hourly_units });
    });
  }
  return trip.locations.map(
    (p) => pending.get(String(p)) ?? cache.get(String(p)).row,
  );
}

export async function scoreRoads(trip) {
  try {
    const rows = await observations(trip);
    const response = await fetch("/api/score", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: trip.token, rows }),
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json();
    if (!response.ok) return { ...trip, weatherError: result.error };
    // Only reuse observations that passed Django validation. Never extend their TTL.
    for (const row of rows) {
      const key = String(row.point);
      if (cache.get(key)?.row === row) continue;
      const times = row.hourly.time;
      cache.set(key, {
        row,
        start: times[0],
        end: times.at(-1),
        expires: Date.now() + 600000,
      });
    }
    while (cache.size > 800) cache.delete(cache.keys().next().value);
    return result;
  } catch (error) {
    return {
      ...trip,
      weatherError:
        error instanceof ForecastLimit
          ? "Weather provider request limit reached. Try again later."
          : "Forecast unavailable. Please try again later.",
    };
  }
}
