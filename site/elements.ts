import type { WordKey } from "./words.ts";

/** Every page of the design: each one has a title in the English deck. */
export type Screen = WordKey extends infer Key ? Key extends `${infer Name}.screen.title` ? Name : never : never;

export function titleId(screen: string) {
  return screen === "home" ? "home.headline" : `${screen}.title`;
}
