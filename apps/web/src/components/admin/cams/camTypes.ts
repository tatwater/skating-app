import type { api } from '@skating/convex/api';
import type { FunctionReturnType } from 'convex/server';

/** One camera as staff read it. */
export type StaffCam = NonNullable<FunctionReturnType<typeof api.lakeCamsStaff.get>>;
/** One camera in a list. */
export type StaffCamRow = FunctionReturnType<typeof api.lakeCamsStaff.list>['cams'][number];
