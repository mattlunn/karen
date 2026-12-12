export interface OpenMeteoResponse {
  current: { temperature_2m: number; weather_code: number; wind_speed_10m: number };
  hourly: { time: string[]; temperature_2m: number[]; precipitation_probability: number[]; weather_code: number[] };
  daily: {
    time: string[];
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_probability_max: number[];
    precipitation_sum: number[];
    wind_speed_10m_max: number[];
    sunrise: string[];
    sunset: string[];
  };
}

// WMO weather interpretation codes, as Open-Meteo reports them.
const CONDITIONS: Record<number, string> = {
  0: 'clear', 1: 'mostly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'freezing fog',
  51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle', 56: 'freezing drizzle', 57: 'freezing drizzle',
  61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'freezing rain', 67: 'freezing rain',
  71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains',
  80: 'light showers', 81: 'showers', 82: 'heavy showers', 85: 'snow showers', 86: 'heavy snow showers',
  95: 'thunderstorms', 96: 'thunderstorms with hail', 99: 'thunderstorms with hail',
};

function condition(code: number): string {
  return CONDITIONS[code] ?? 'unknown';
}

export function toForecast({ current, hourly, daily }: OpenMeteoResponse) {
  return {
    units: { temperature: '°C', wind: 'mph', rain: 'mm' },
    now: { temperature: current.temperature_2m, condition: condition(current.weather_code), wind: current.wind_speed_10m },
    next_24_hours: hourly.time.map((time, i) => ({
      time,
      temperature: hourly.temperature_2m[i],
      condition: condition(hourly.weather_code[i]),
      rain_chance_percent: hourly.precipitation_probability[i],
    })),
    next_7_days: daily.time.map((date, i) => ({
      date,
      condition: condition(daily.weather_code[i]),
      high: daily.temperature_2m_max[i],
      low: daily.temperature_2m_min[i],
      rain_chance_percent: daily.precipitation_probability_max[i],
      rain: daily.precipitation_sum[i],
      max_wind: daily.wind_speed_10m_max[i],
      sunrise: daily.sunrise[i],
      sunset: daily.sunset[i],
    })),
  };
}

export async function fetchForecast(latitude: number, longitude: number): Promise<ReturnType<typeof toForecast>> {
  // Two decimal places is about a kilometre: plenty for a forecast, without sending an exact address.
  const params = new URLSearchParams({
    latitude: latitude.toFixed(2),
    longitude: longitude.toFixed(2),
    current: 'temperature_2m,weather_code,wind_speed_10m',
    hourly: 'temperature_2m,precipitation_probability,weather_code',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max,sunrise,sunset',
    forecast_hours: '24',
    forecast_days: '7',
    wind_speed_unit: 'mph',
    timezone: 'Europe/London',
  });
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);

  if (!response.ok) {
    throw new Error(`Open-Meteo request failed (${response.status}): ${await response.text()}`);
  }

  return toForecast(await response.json());
}
