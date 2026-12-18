import { createFileRoute } from '@tanstack/react-router';
import { RefreshRoute } from '../components/admin/refresh/RefreshRoute';

/**
 * Dev's Refresh page (B07 §5): dev takes production's copy from here. The route exists in every
 * build, but only dev's rail shows it; anywhere else the layout and the page send the viewer to the
 * Overview, and the server refuses every refresh function. This file is only the route binding; the
 * page lives in `components/admin/refresh/RefreshRoute`.
 */
export const Route = createFileRoute('/admin/refresh')({
  component: () => <RefreshRoute />,
});
