import { fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cameWithWindow,
  focusedByKey,
  mouseLiesStill,
  pageArrived,
  watchTouch,
  wentThere,
} from './lastTouch';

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

  it('takes the focus a window gives back for nobody’s, until the next Tab', () => {
    fireEvent.keyDown(document.body, { key: 'Tab' });
    fireEvent.blur(window);
    vi.advanceTimersByTime(LONG);
    // Before the window has said that it's back, and after.
    for (const says of [() => {}, () => fireEvent.focus(window)]) {
      says();
      expect(cameWithWindow()).toBe(true);
      expect(wentThere()).toBe(false);
      expect(focusedByKey()).toBe(false);
    }
    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(cameWithWindow()).toBe(false);
    expect(wentThere()).toBe(true);
    fireEvent.pointerDown(document.body);
    vi.advanceTimersByTime(LONG);
    expect(wentThere()).toBe(true);
  });

  it('a Tab on the last page isn’t one on this', () => {
    fireEvent.keyDown(document.body, { key: 'Tab' });
    pageArrived();
    expect(focusedByKey()).toBe(false);
    expect(wentThere()).toBe(false);
  });

  it('knows a mouse that has lain still since Tab', () => {
    const here = { clientX: 30, clientY: 40 };
    fireEvent.pointerMove(document.body, here);
    expect(mouseLiesStill(here)).toBe(false);
    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(mouseLiesStill(here)).toBe(true);
    // The page moves under it, and the browser says so as if it had moved.
    fireEvent.pointerMove(document.body, here);
    expect(mouseLiesStill(here)).toBe(true);
    expect(mouseLiesStill({ clientX: 31, clientY: 40 })).toBe(false);
    fireEvent.pointerMove(document.body, { clientX: 31, clientY: 40 });
    expect(mouseLiesStill({ clientX: 31, clientY: 40 })).toBe(false);
    // Nor once something has been pressed.
    fireEvent.keyDown(document.body, { key: 'Tab' });
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(mouseLiesStill({ clientX: 31, clientY: 40 })).toBe(false);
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
