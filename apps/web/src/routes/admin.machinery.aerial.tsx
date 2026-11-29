import { createFileRoute } from '@tanstack/react-router';
import { AerialRoute } from '../components/admin/machinery/aerial/AerialRoute';
import { validateAerialSearch } from '../components/admin/machinery/aerialSearch';

/**
 * Machinery › Summer aerial (B05-3, D364; the founder: "B for now, maybe C eventually"): the summer
 * aerial's builds, newest first, and the open build drawn whole from its stage rows. Its search
 * (`build`, a campaign id; `run`, a stage row's id) is validated, never trusted. This file is only
 * the route binding; the page lives in `components/admin/machinery/aerial/AerialRoute`.
 */
export const Route = createFileRoute('/admin/machinery/aerial')({
  validateSearch: validateAerialSearch,
  component: () => <AerialRoute />,
});
