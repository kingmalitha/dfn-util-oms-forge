/** Active / inactive look shared by the sidebar tiles and the settings nav rows. */
export function navTile(active: boolean): string {
  return active
    ? "border-surface-line bg-surface-active text-nav-active"
    : "border-transparent text-nav-idle hover:bg-surface-hover hover:text-nav-active";
}
