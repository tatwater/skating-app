import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from 'react';

import {
  ReadingDot,
  ReadingLetterDot,
  ReadingStem,
  ReadingTag,
} from '@/components/kit/reading-tag';

import type { ProjectingMap } from './MapMarksLayer';
import {
  type Box,
  type PlacedTag,
  placeReadings,
  type ReadingModel,
  tagWords,
} from './readingSpots';

/** The plates, their stems and their dots, each on its spot, for a map or a picture of one. */
export function ReadingMarks({
  tags,
  dots,
}: {
  tags: readonly PlacedTag[];
  dots: readonly { letter: string; thin: boolean; x: number; y: number }[];
}) {
  const plated = tags.filter(({ lettered }) => !lettered);
  return (
    <>
      {plated.map(({ id, at, rows, x, y }) => (
        <ReadingStem
          key={id}
          data-reading={id}
          at={at}
          thin={rows[0]?.thin === true}
          className="absolute top-0 left-0"
          style={{ transform: `translate(${x}px, ${y}px)` }}
        />
      ))}
      {dots.map(({ letter, thin, x, y }) => (
        <span
          key={letter}
          data-spot={letter}
          className="absolute top-0 left-0 block size-0"
          style={{ transform: `translate(${x}px, ${y}px)` }}
        >
          <ReadingDot thin={thin} />
        </span>
      ))}
      {tags
        .filter(({ lettered }) => lettered)
        .map((tag) => (
          <ReadingLetterDot
            key={tag.id}
            role="img"
            aria-label={tagWords(tag)}
            data-reading={tag.id}
            letters={tag.rows.map(({ letter }) => letter)}
            thin={tag.rows[0]?.thin === true}
            className="absolute top-0 left-0"
            style={{ transform: `translate(${tag.x}px, ${tag.y}px)` }}
          />
        ))}
      {plated.map((tag) => (
        <ReadingTag
          key={tag.id}
          role="img"
          aria-label={tagWords(tag)}
          data-reading={tag.id}
          rows={tag.rows}
          more={tag.more}
          moreThin={tag.moreThin}
          at={tag.at}
          className="absolute top-0 left-0"
          style={{ transform: `translate(${tag.x}px, ${tag.y}px)` }}
        />
      ))}
    </>
  );
}

/** The open report's readings on the live map, over its photos and under every put-in and hazard. */
export function ReadingTags({
  map,
  readings,
  clearOf,
  avoid,
  placed: placedRef,
}: {
  map: ProjectingMap;
  readings: readonly ReadingModel[];
  /** What's drawn over them as the map is now. It's the same one while that is the same. */
  clearOf: () => readonly Box[];
  /** What they're drawn over, and leave to be seen where they can: the photos. The same one, likewise. */
  avoid: () => readonly Box[];
  /** Where the plates are now, for a press on one, and for a lake's name to keep off them. */
  placed: RefObject<readonly PlacedTag[]>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<readonly PlacedTag[]>([]);
  // Moved by hand with the map, as every mark is, and rendered again only when a plate changes.
  const follow = useCallback(() => {
    const put = (node: HTMLElement | undefined, { x, y }: { x: number; y: number }) => {
      if (node) node.style.transform = `translate(${x}px, ${y}px)`;
    };
    const tags = placeReadings((at) => map.project(at), readings, {
      clearOf: clearOf(),
      avoid: avoid(),
    });
    placedRef.current = tags;
    const nodes = [...(host.current?.querySelectorAll<HTMLElement>('[data-reading]') ?? [])];
    // Each has two, its plate and its stem under all of them, or its lettered dot.
    for (const node of nodes) {
      const tag = tags.find(({ id }) => id === node.dataset.reading);
      if (tag) put(node, tag);
    }
    const dots = [...(host.current?.querySelectorAll<HTMLElement>('[data-spot]') ?? [])];
    for (const { letter, lng, lat } of readings)
      put(
        dots.find(({ dataset }) => dataset.spot === letter),
        map.project([lng, lat]),
      );
    setDrawn((was) => (plates(was) === plates(tags) ? was : tags));
  }, [map, readings, clearOf, avoid, placedRef]);
  // After every render, since what one put in the page is where the map was.
  useLayoutEffect(follow);
  useLayoutEffect(() => {
    map.on('move', follow);
    map.on('resize', follow);
    return () => {
      map.off('move', follow);
      map.off('resize', follow);
      placedRef.current = [];
    };
  }, [map, follow, placedRef]);
  return (
    <div ref={host} data-slot="reading-tags">
      <ReadingMarks tags={drawn} dots={readings.map((r) => ({ ...r, x: 0, y: 0 }))} />
    </div>
  );
}

/** What's on each plate and how it hangs: all that a move of the map can change but where it is. */
const plates = (tags: readonly PlacedTag[]) =>
  JSON.stringify(
    tags.map(({ rows, more, moreThin, at, lettered }) => [rows, more, moreThin, at, lettered]),
  );
