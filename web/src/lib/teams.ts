import type { Match } from './api';

/** One colour per side, used for the crest and stripes. Dark text is readable on both. */
export const teamColor = (match: Match | null, team: string) => (match && team === match.teamB ? '#f79a52' : '#7db4ff');
export const initials = (team: string) => team.split(' ').map((w) => w[0]).join('').slice(0, 3).toUpperCase();
