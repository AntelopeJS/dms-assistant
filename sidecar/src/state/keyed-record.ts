function isComplete<K extends string, V>(
  partial: Partial<Record<K, V>>,
  keys: readonly K[],
): partial is Record<K, V> {
  return keys.every((key) => partial[key] !== undefined);
}

/**
 * A record with one value per key, in the order of `keys`: how a table
 * of every provider is built from `PROVIDER_NAMES` without listing them.
 */
export function keyedRecord<K extends string, V>(
  keys: readonly K[],
  valueOf: (key: K) => V,
): Record<K, V> {
  const partial: Partial<Record<K, V>> = {};
  for (const key of keys) partial[key] = valueOf(key);
  if (!isComplete(partial, keys)) {
    throw new Error("a keyed record needs a value for every key");
  }
  return partial;
}
