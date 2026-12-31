import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useComesIntoView } from './useComesIntoView';

const answered = vi.fn();
const shown = vi.fn();

function Box({ asked }: { asked: string | null }) {
  const box = useRef<HTMLFieldSetElement>(null);
  const notYet = useComesIntoView(box, asked);
  return (
    <>
      <input aria-label="Notes" />
      {asked === null ? null : (
        <fieldset ref={box} onClickCapture={notYet}>
          <button type="button" onClick={answered}>
            Yes
          </button>
        </fieldset>
      )}
    </>
  );
}

const press = (detail = 1) => fireEvent.click(screen.getByRole('button'), { detail });
const after = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = shown;
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

it('shows what has come up, once, and not what was there', () => {
  const { rerender } = render(<Box asked={null} />);
  expect(shown).not.toHaveBeenCalled();
  rerender(<Box asked="a" />);
  expect(shown).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
  rerender(<Box asked="a" />);
  after(5000);
  expect(shown).toHaveBeenCalledTimes(1);
  rerender(<Box asked="b" />);
  expect(shown).toHaveBeenCalledTimes(2);
});

it('waits for the finger to be up, and a moment after', () => {
  const { rerender } = render(<Box asked={null} />);
  fireEvent.pointerDown(document.body);
  rerender(<Box asked="a" />);
  after(2000);
  expect(shown).not.toHaveBeenCalled();
  fireEvent.pointerUp(document.body);
  after(300);
  expect(shown).not.toHaveBeenCalled();
  after(400);
  expect(shown).toHaveBeenCalledTimes(1);
});

it('leaves the column alone while they’re typing', () => {
  const { rerender } = render(<Box asked={null} />);
  screen.getByRole('textbox').focus();
  rerender(<Box asked="a" />);
  after(5000);
  expect(shown).not.toHaveBeenCalled();
});

it('a press aimed at what was there before isn’t an answer; the next one is, and so is a key', () => {
  render(<Box asked="a" />);
  after(200);
  press();
  expect(answered).not.toHaveBeenCalled();
  press(0);
  expect(answered).toHaveBeenCalledTimes(1);
  after(400);
  press();
  expect(answered).toHaveBeenCalledTimes(2);
});

it('takes a press at once on a line that was there already, and hasn’t moved', () => {
  function Line({ chose }: { chose: string | null }) {
    const box = useRef<HTMLDivElement>(null);
    const notYet = useComesIntoView(box, chose, { stays: true });
    return chose === null ? null : (
      <div ref={box} onClickCapture={notYet}>
        <button type="button" onClick={answered}>
          Where?
        </button>
      </div>
    );
  }
  const { rerender } = render(<Line chose={null} />);
  rerender(<Line chose="a" />);
  // It has only just come up, under a finger that was after something else.
  press();
  expect(answered).not.toHaveBeenCalled();
  after(600);
  rerender(<Line chose="b" />);
  press();
  expect(answered).toHaveBeenCalledTimes(1);
});
