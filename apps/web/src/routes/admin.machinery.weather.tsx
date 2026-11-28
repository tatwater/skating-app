import { createFileRoute } from '@tanstack/react-router';
import { validateWeatherSearch } from '../components/admin/machinery/weatherSearch';

/**
 * Machinery › Weather (B01-8c-2, D349, D350): the weather crons, their runs and the Open-Meteo meter.
 * Its search (`job`, one of the page's seven crons by registry name; `run`, a `cronRuns` id) is
 * validated, never trusted. This file is only the route binding.
 *
 * PLACEHOLDER: the page (`components/admin/machinery/weather/WeatherRoute`) lands with its lane; until
 * then the route draws nothing and no lane leads to it.
 */
export const Route = createFileRoute('/admin/machinery/weather')({
  validateSearch: validateWeatherSearch,
  component: () => null,
});
