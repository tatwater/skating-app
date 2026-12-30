/**
 * Story-only: the signed-out picture behind the form, with the approved board's own shades over it,
 * so the form is judged on the ground it will stand on. The app's stage draws the real one.
 */
import type { CSSProperties, ReactNode } from 'react';
import landTall from '@/assets/signed-out/land-tall.webp';
import landWide from '@/assets/signed-out/land-wide.webp';
import { StageAuth } from './StageAuth';

const night = (a: number) => `rgb(9 14 18 / ${a})`;
const down = (stops: string) => `linear-gradient(180deg, ${stops})`;

/** `boards.cjs`, `scrims(wide)`: the left shade, the top's, the foot's. */
const WIDE_SHADES: CSSProperties[] = [
  {
    inset: '0 auto 0 0',
    width: 1060,
    background: `linear-gradient(90deg, ${night(0.93)} 0%, ${night(0.9)} 24%, ${night(0.78)} 44%, ${night(0.5)} 64%, ${night(0.2)} 83%, ${night(0)} 100%)`,
  },
  { inset: '0 0 auto', height: 170, background: down(`${night(0.72)} 0%, ${night(0)} 100%`) },
];

/** `scrims(tall)`, and the create-account board's own shade under the form. */
const TALL_SHADES: CSSProperties[] = [
  {
    inset: '0 0 auto',
    height: 560,
    background: down(`${night(0.93)} 0%, ${night(0.88)} 58%, ${night(0.45)} 82%, ${night(0)} 100%`),
  },
  {
    inset: '0 0 auto',
    height: 844,
    background: down(
      `${night(0.5)} 0%, ${night(0.86)} 52%, ${night(0.8)} 68%, ${night(0.1)} 86%, ${night(0)} 100%`,
    ),
  },
];

export type StoryShape = 'wide' | 'phone' | 'small phone' | 'sideways phone';

/** Each shape's width, and where the board puts the column on it. */
const SHAPES: Record<StoryShape, { width: number; left: number; top: number; column: number }> = {
  wide: { width: 1280, left: 115, top: 152, column: 424 },
  phone: { width: 390, left: 22, top: 100, column: 346 },
  'small phone': { width: 320, left: 22, top: 100, column: 276 },
  'sideways phone': { width: 740, left: 22, top: 76, column: 424 },
};

/** The form's column where the stage will put it, on the picture. */
export function OnThePicture({ shape, children }: { shape: StoryShape; children: ReactNode }) {
  const { width, left, top, column } = SHAPES[shape];
  const tall = shape === 'phone' || shape === 'small phone';
  return (
    <div
      data-slot="picture"
      style={{
        position: 'relative',
        overflow: 'hidden',
        boxSizing: 'border-box',
        width,
        minHeight: tall ? 844 : 900,
        paddingBlock: `${top}px 96px`,
        paddingLeft: left,
        background: '#090e12',
      }}
    >
      <img
        src={tall ? landTall : landWide}
        alt=""
        style={{
          position: 'absolute',
          top: 0,
          left: tall ? -100 : 0,
          width: tall ? 490 : 2200,
          maxWidth: 'none',
        }}
      />
      {(tall ? TALL_SHADES : WIDE_SHADES).map((shade) => (
        <div key={String(shade.background)} style={{ position: 'absolute', ...shade }} />
      ))}
      <div style={{ position: 'relative', width: column }}>
        <StageAuth>{children}</StageAuth>
      </div>
    </div>
  );
}
