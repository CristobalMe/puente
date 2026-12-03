/**
 * Key-value storage. Native: SecureStore (Keychain / Android Keystore-encrypted).
 * Web: localStorage, because expo-secure-store has no web implementation. The web build is for
 * demos only; never keep a real wallet key in a browser.
 */
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const web = Platform.OS === "web";

export async function getItem(key: string): Promise<string | null> {
  if (web) return globalThis.localStorage?.getItem(key) ?? null;
  return SecureStore.getItemAsync(key);
}

export async function setItem(key: string, value: string, opts?: SecureStore.SecureStoreOptions): Promise<void> {
  if (web) {
    globalThis.localStorage?.setItem(key, value);
    return;
  }
  await SecureStore.setItemAsync(key, value, opts);
}

export async function deleteItem(key: string): Promise<void> {
  if (web) {
    globalThis.localStorage?.removeItem(key);
    return;
  }
  await SecureStore.deleteItemAsync(key);
}
