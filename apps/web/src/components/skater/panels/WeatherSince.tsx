import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { formatWeatherSinceStrip, type WeatherSinceSummary } from '@skating/core';
import { useAction } from 'convex/react';
import { type ReactNode, useEffect, useState } from 'react';
import { useUnits } from '@/lib/units';
import { toastLimitRefusal } from '../../../lib/limitToast';

/**
 * The weather since a report, or around a hazard (Phase 10 / D19; boards 2.1, 2.4): a ruled box with
 * its kicker, when it runs from, one plain line, and the source. Descriptive only — it never says
 * what the weather did to the ice (D3). The attribution is required (L13).
 */
export function WeatherSinceView({
  label,
  since,
  line,
  caveat,
}: {
  label: string;
  /** "Since 11:40 AM", on the kicker's line. */
  since?: ReactNode;
  line: string | null;
  /** "Possibly snow-hidden." */
  caveat?: string;
}) {
  if (line === null && caveat === undefined) return null;
  return (
    <section
      data-slot="weather-since"
      className="flex flex-col gap-(--space-2) border border-solid border-line px-(--space-3_5) py-(--space-3)"
    >
      <div className="flex flex-wrap items-baseline gap-x-(--space-2) gap-y-(--space-1)">
        <h3 className="m-0 text-[0.625rem] leading-none font-medium tracking-head text-fg3 uppercase">
          {label}
        </h3>
        {since !== undefined && (
          <span className="ml-auto font-(family-name:--family-mono) text-mono-sm whitespace-nowrap text-fg2">
            {since}
          </span>
        )}
      </div>
      {line !== null && <p className="m-0 text-assist text-fg1">{line}</p>}
      {caveat !== undefined && <p className="m-0 text-assist text-fg2 italic">{caveat}</p>}
      <p className="m-0 text-[0.6875rem] text-fg3">Weather: Open-Meteo</p>
    </section>
  );
}

/**
 * The live strip: `weather.getWeatherSinceForBody` is an action (a query can't reach Open-Meteo), so
 * it runs on mount, and again when `from` changes. The server derives the window from the id; the client
 * sends no time.
 */
export function WeatherSince(
  props: {
    label: string;
    since?: ReactNode;
    caveat?: string;
    /**
     * When its window starts, as the page has it: an answer moves a hazard's up. The figures are for the
     * window they were asked for, so they go with it, and never sit under a later *Since*.
     */
    from: number;
  } & ({ reportId: string } | { hazardId: string }),
) {
  const getWeather = useAction(api.weather.getWeatherSinceForBody);
  const units = useUnits();
  const [summary, setSummary] = useState<WeatherSinceSummary | null>(null);
  const reportId = 'reportId' in props ? props.reportId : undefined;
  const hazardId = 'hazardId' in props ? props.hazardId : undefined;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `from` isn't sent; a change in it is a new window.
  useEffect(() => {
    let live = true;
    setSummary(null);
    getWeather({
      ...(reportId !== undefined ? { reportId: reportId as Id<'reports'> } : {}),
      ...(hazardId !== undefined ? { hazardId: hazardId as Id<'hazards'> } : {}),
    })
      .then((s) => {
        if (live) setSummary(s);
      })
      .catch((error) => {
        // A limit's refusal says when weather will load again (B07-2); anything else is quiet.
        if (live) toastLimitRefusal(error);
        if (live) setSummary(null);
      });
    return () => {
      live = false;
    };
  }, [getWeather, reportId, hazardId, props.from]);

  return (
    <WeatherSinceView
      label={props.label}
      since={props.since}
      line={summary ? formatWeatherSinceStrip(summary, units) : null}
      {...(props.caveat !== undefined ? { caveat: props.caveat } : {})}
    />
  );
}
