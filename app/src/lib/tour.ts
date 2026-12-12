/** Remembers which guided tours this device already showed (SecureStore on native, localStorage on web). */
import { deleteItem, getItem, setItem } from "./storage";

/** `scope` (the merchant id) makes the flag per account; without it the flag is per device. */
const key = (name: string, scope?: string) => (scope ? `tour.${scope}.${name}` : `tour.${name}`);

export async function tourSeen(name: string, scope?: string): Promise<boolean> {
  try {
    return (await getItem(key(name, scope))) === "1";
  } catch {
    return true; // if storage fails, do not nag
  }
}

export async function tourMark(name: string, scope?: string): Promise<void> {
  try {
    await setItem(key(name, scope), "1");
  } catch {
    /* worst case the tour shows again */
  }
}

export async function tourReset(name: string, scope?: string): Promise<void> {
  try {
    await deleteItem(key(name, scope));
  } catch {
    /* ignore */
  }
}
