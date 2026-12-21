import type { Team } from './engine.js';

// Fictional squads for the always-live demo match. Batting order; the last five bowl.
export const DEMO_TEAMS: [Team, Team] = [
  {
    name: 'Mumbai Mavericks',
    players: ['R. Iyer', 'A. Kulkarni', 'S. Deshpande', 'V. Naik', 'K. Patil', 'H. Joshi',
      'M. Shaikh', 'T. Gokhale', 'P. Rane', 'J. Sawant', 'N. Kadam'],
  },
  {
    name: 'Chennai Chargers',
    players: ['A. Raghavan', 'S. Venkatesh', 'K. Subramaniam', 'D. Iyengar', 'R. Natarajan', 'V. Krishnan',
      'M. Pillai', 'G. Murugan', 'B. Selvam', 'L. Anand', 'P. Arumugam'],
  },
];
