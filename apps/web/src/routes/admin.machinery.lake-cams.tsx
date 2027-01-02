import { createFileRoute } from '@tanstack/react-router';
import { CamsRoute } from '../components/admin/machinery/cams/CamsRoute';
import { validateCamsSearch } from '../components/admin/machinery/camsSearch';

/** Machinery › Lake cams (B10 §6). Only the route binding; the page is `machinery/cams/CamsRoute`. */
export const Route = createFileRoute('/admin/machinery/lake-cams')({
  validateSearch: validateCamsSearch,
  component: () => <CamsRoute />,
});
