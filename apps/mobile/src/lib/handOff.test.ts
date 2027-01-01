import { expect, it } from 'vitest';
import { handOff } from './handOff';

it('an ask is taken once, and a later one takes the place of one nobody took', () => {
  const asks = handOff<string>();
  expect(asks.take()).toBeNull();
  asks.leave('first');
  asks.leave('second');
  expect(asks.take()).toBe('second');
  expect(asks.take()).toBeNull();
});

it('two hand-offs never take each other’s', () => {
  const [one, other] = [handOff<string>(), handOff<string>()];
  one.leave('mine');
  expect(other.take()).toBeNull();
  expect(one.take()).toBe('mine');
});
