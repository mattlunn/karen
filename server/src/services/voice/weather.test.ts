import { OpenMeteoResponse, toForecast } from './weather';

const response: OpenMeteoResponse = {
  current: { temperature_2m: 6.6, weather_code: 3, wind_speed_10m: 8.1 },
  hourly: {
    time: ['2026-12-06T13:00', '2026-12-06T14:00'],
    temperature_2m: [7.1, 7.4],
    precipitation_probability: [10, 65],
    weather_code: [3, 61],
  },
  daily: {
    time: ['2026-12-06'],
    weather_code: [61],
    temperature_2m_max: [9.4],
    temperature_2m_min: [3.6],
    precipitation_probability_max: [80],
    precipitation_sum: [2.3],
    wind_speed_10m_max: [14.2],
    sunrise: ['2026-12-06T07:52'],
    sunset: ['2026-12-06T15:53'],
  },
};

describe('toForecast', () => {
  it('names the conditions and lines each hour and day up with its readings', () => {
    const forecast = toForecast(response);

    expect(forecast.now).toEqual({ temperature: 6.6, condition: 'overcast', wind: 8.1 });
    expect(forecast.next_24_hours[1]).toEqual({ time: '2026-12-06T14:00', temperature: 7.4, condition: 'light rain', rain_chance_percent: 65 });
    expect(forecast.next_7_days[0]).toEqual({
      date: '2026-12-06',
      condition: 'light rain',
      high: 9.4,
      low: 3.6,
      rain_chance_percent: 80,
      rain: 2.3,
      max_wind: 14.2,
      sunrise: '2026-12-06T07:52',
      sunset: '2026-12-06T15:53',
    });
  });

  it('copes with a code it does not know', () => {
    expect(toForecast({ ...response, current: { ...response.current, weather_code: 42 } }).now.condition).toBe('unknown');
  });
});
