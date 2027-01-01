import { cameraClock } from '@skating/core';
import { useState } from 'react';

/** The clock a camera's age is read by: the page's, never behind the server's since it answered. */
export function useCameraClock(now: number, servedAt: number): number {
  const [got, setGot] = useState({ servedAt, now });
  if (got.servedAt !== servedAt) setGot({ servedAt, now });
  return cameraClock(now, servedAt, got.servedAt === servedAt ? got.now : now);
}
