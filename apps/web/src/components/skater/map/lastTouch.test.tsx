import { fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { focusedByKey, pageArrived, watchTouch, wentThere } from './lastTouch';

const LONG = 10_000;

describe('lastTouch', () => {
  let stop = () => {};
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance'] });
    stop = watchTouch();
    fireEvent.pointerDown(document.body);
    vi.advanceTimersByTime(LONG);
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it('is Tab’s doing after Tab, and not after a press', () => {
    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(focusedByKey()).toBe(true);
    expect(wentThere()).toBe(true);
    fireEvent.pointerDown(document.body);
    expect(focusedByKey()).toBe(false);
    expect(wentThere()).toBe(false);
  });

  it('takes a key that closes or presses something for a press, and no account of any other', () => {
    for (const key of ['Escape', 'Enter', ' ']) {
      fireEvent.keyDown(document.body, { key: 'Tab' });
      fireEvent.keyDown(document.body, { key });
      expect(focusedByKey()).toBe(false);
      expect(wentThere()).toBe(false);
    }
    vi.advanceTimersByTime(LONG);
    for (const key of ['Shift', 'ArrowDown', 'a']) fireEvent.keyDown(document.body, { key });
    expect(wentThere()).toBe(true);
    fireEvent.keyDown(document.body, { key: 'Tab' });
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(focusedByKey()).toBe(true);
  });

  it('takes a focus with nothing behind it for a screen reader’s, but not right after a press or a page', () => {
    expect(wentThere()).toBe(true);
    fireEvent.pointerUp(document.body);
    expect(wentThere()).toBe(false);
    vi.advanceTimersByTime(LONG);
    pageArrived();
    expect(wentThere()).toBe(false);
    vi.advanceTimersByTime(LONG);
    expect(wentThere()).toBe(true);
    expect(focusedByKey()).toBe(false);
  });

  it('listens for as long as anybody needs it', () => {
    const second = watchTouch();
    second();
    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(focusedByKey()).toBe(true);
    stop();
    fireEvent.pointerDown(document.body);
    expect(focusedByKey()).toBe(true);
    stop = watchTouch();
  });
});
