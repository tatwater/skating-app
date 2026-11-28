import { createFileRoute } from '@tanstack/react-router';
import { WeatherRoute } from '../components/admin/machinery/weather/WeatherRoute';
import { validateWeatherSearch } from '../components/admin/machinery/weatherSearch';

/**
 * Machinery › Weather (B01-8c-2, D349, D350): the weather crons, their runs and the Open-Meteo meter.
 * Its search (`job`, one of the page's seven crons by registry name; `run`, a `cronRuns` id) is
 * validated, never trusted. This file is only the route binding; the page lives in
 * `components/admin/machinery/weather/WeatherRoute`.
 */
export const Route = createFileRoute('/admin/machinery/weather')({
  validateSearch: validateWeatherSearch,
  component: () => <WeatherRoute />,
});
