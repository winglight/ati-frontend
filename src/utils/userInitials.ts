/** Keep the avatar compact while the menu retains the full username. */
export function userInitials(username: string): string {
  const parts = username.trim().normalize('NFC').toUpperCase().split(/[\s._-]+/u).filter(Boolean);
  if (!parts.length) return '';
  const initials = parts.length > 1
    ? `${Array.from(parts[0])[0]}${Array.from(parts[parts.length - 1])[0]}`
    : parts[0];
  return Array.from(initials).slice(0, 2).join('');
}
