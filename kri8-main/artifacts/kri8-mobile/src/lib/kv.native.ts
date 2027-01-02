/**
 * Key-value storage — native implementation backed by MMKV.
 * Resolved by Metro on iOS and Android. Never bundled on web.
 */
import { MMKV } from 'react-native-mmkv';

export interface KVStorage {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  delete(key: string): void;
  keys(): string[];
}

export function createStorage(id: string): KVStorage {
  const mmkv = new MMKV({ id });
  return {
    getString: (key) => mmkv.getString(key),
    set: (key, value) => mmkv.set(key, value),
    delete: (key) => mmkv.delete(key),
    keys: () => mmkv.getAllKeys(),
  };
}
