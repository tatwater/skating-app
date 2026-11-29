import { createFileRoute, redirect } from '@tanstack/react-router';
import {
  ImportsRedirect,
  isBare,
  validateImportsSearch,
} from '../components/admin/ImportsRedirect';

/**
 * `/admin/imports` → the run's own Machinery page (B01-8d-2, D351). The old page is gone: every run
 * lists on Corpus or Enrichment. Kept because terminal logs and `.scratch` files still hold its URLs
 * (`?run=`, `?campaign=`); `components/admin/ImportsRedirect` reads where each goes. A bare URL goes
 * to Machinery before anything draws. In no menu and no go key; remove it once those logs no longer
 * matter. This file is only the route binding.
 */
export const Route = createFileRoute('/admin/imports')({
  validateSearch: validateImportsSearch,
  beforeLoad: ({ search }) => {
    if (isBare(search)) throw redirect({ to: '/admin/machinery', replace: true });
  },
  component: AdminImports,
});

function AdminImports() {
  return <ImportsRedirect search={Route.useSearch()} />;
}
