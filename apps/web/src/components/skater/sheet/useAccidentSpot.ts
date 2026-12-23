import { api } from '@skating/convex/api';
import { type LatLng, type PostSheet, type SheetReport, updateReport } from '@skating/core';
import { useConvex, useQuery } from 'convex/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '@/components/kit/toast';
import { fileSpot, noteFiled, placeSpot, unfiledKeys, withFiledSpots } from '@/lib/accidentSpot';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { toastServerRefusal } from '@/lib/limitToast';
import { updateSheet } from '@/lib/sheetStore';

/**
 * The spot's two actions, held above both places that offer them (the section, and the question
 * asked at *Post*): picking it on its own map, and putting it on the lake's map now. A spot already on
 * the map that this sheet doesn't know about, sent before a reload, is found and says so.
 */
export function useAccidentSpot(post: PostSheet): AccidentSpotActions {
  const convex = useConvex();
  const keys = unfiledKeys(post);
  const known = useQuery(
    api.hazards.filedUnder,
    keys.length > 0 ? { idempotencyKeys: keys } : 'skip',
  );
  useEffect(() => {
    if (known === undefined || known.length === 0) return;
    noteFiled(known);
    updateSheet(withFiledSpots, { quiet: true });
  }, [known]);
  const [pickingFor, setPickingFor] = useState<string | null>(null);
  const [pinning, setPinning] = useState(false);
  const busy = useRef(false);
  const place = useCallback((reportId: string, coord: LatLng) => {
    updateSheet((post) =>
      updateReport(post, reportId, (r) => placeSpot(r, coord, () => crypto.randomUUID())),
    );
  }, []);
  const pinNow = useCallback(
    async (report: SheetReport) => {
      if (busy.current) return;
      busy.current = true;
      setPinning(true);
      try {
        await fileSpot(convex, report, Date.now());
        updateSheet(withFiledSpots);
      } catch (error) {
        // The spot stays picked, and still goes out with the report.
        if (!toastServerRefusal(error)) toast({ title: ACCIDENT_WEB_WORDS.pinFailed, tone: 'bad' });
      } finally {
        busy.current = false;
        setPinning(false);
      }
    },
    [convex],
  );
  const checking = keys.length > 0 && known === undefined;
  return { pickingFor, pick: setPickingFor, place, pinning, checking, pinNow };
}

export interface AccidentSpotActions {
  /** The Report whose spot is being picked, or `null`. */
  pickingFor: string | null;
  pick: (reportId: string | null) => void;
  place: (reportId: string, coord: LatLng) => void;
  pinning: boolean;
  /** Not known yet whether a picked spot is on the map already, so it can't be moved. */
  checking: boolean;
  pinNow: (report: SheetReport) => Promise<void>;
}
