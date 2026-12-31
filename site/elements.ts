export function titleId(screen: string) {
  return screen === "home" ? "home.headline" : `${screen}.title`;
}
