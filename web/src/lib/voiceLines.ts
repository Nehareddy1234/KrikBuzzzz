/**
 * Every line the voice can say. The app picks from these, and scripts/voice/record.mjs records them, so the
 * two can't drift apart. Lines say only what the ball data holds: who, and what happened. {n} is a surname.
 */
export const VOICE_PATH = '/voice/v1';

export const NAMES = ['Iyer', 'Kulkarni', 'Deshpande', 'Naik', 'Patil', 'Joshi', 'Shaikh', 'Gokhale', 'Rane', 'Sawant', 'Kadam',
  'Raghavan', 'Venkatesh', 'Subramaniam', 'Iyengar', 'Natarajan', 'Krishnan', 'Pillai', 'Murugan', 'Selvam', 'Anand', 'Arumugam'];
export const TEAMS = ['Mumbai Mavericks', 'Chennai Chargers'];
export const MAX_SCORE = 250;

export const GENERAL: Record<string, string[]> = {
  welcome: ["Welcome to Krikbuzz Live! Let's get back to the action."],
  dot: ['No run.', 'Dot ball.', 'Nothing doing there.', 'And that is a dot ball.', 'No run off that one.', 'Good, tight bowling.', 'Well bowled.'],
  one: ['Just the single.', 'They take one.', 'Quick single!', 'One more to the total.', 'Easy single.', "And they'll jog through for one."],
  two: ["They'll come back for two!", 'Good running! Two more.', 'Two runs.', 'Back for the second!'],
  three: ['Three runs! Brilliant running!', "They'll get three!"],
  wide: ["That's a wide.", 'Wide ball!', 'Too wide, says the umpire.'],
  noball: ["No ball! That's a gift.", "It's a no ball!"],
  bye: ['They sneak a bye.', 'Byes, off that one.'],
  legbye: ['Off the pads, leg bye.', 'Leg byes.'],
  four: ["Four! That's a cracking shot!"],
  six: ['Six! That is massive!'],
  out: ["He's out! Big wicket!"],
  tie: ["It's a tie! Unbelievable!"],
};

export const PLAYER: Record<string, string[]> = {
  one: ['{n}, takes the single.', 'Just one for {n}.'],
  dot: ['{n} finds no run there.'],
  four: ['Four! Brilliant from {n}!', "That's four! What a shot, {n}!", 'Oh, {n}! Four runs!', 'Cracking shot from {n}! Four!'],
  six: ['Six! {n} goes big!', "That's huge! Six for {n}!", 'Oh, {n}! That is massive! Six!', '{n} launches it! Six!'],
  caught: ["In the air, and taken! {n} is out!", "Caught! {n} has to go!"],
  bowled: ['Bowled him! {n} is gone!', 'Cleaned up! {n} is bowled!'],
  lbw: ['L B W! {n} is out!'],
  'run out': ['Run out! {n} is gone!'],
  stumped: ['Stumped! {n} is out!'],
};

const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = '. . twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
export function inWords(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : '');
  return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${inWords(n % 100)}` : ''}`;
}

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** Every clip: file name, words, and how excited to sound. */
export function allClips(): Array<{ id: string; text: string; mood: 'calm' | 'big' | 'score' }> {
  const out: ReturnType<typeof allClips> = [];
  const BIG = ['four', 'six', 'out', 'tie', 'caught', 'bowled', 'lbw', 'run out', 'stumped'];
  const mood = (k: string) => (BIG.includes(k) ? 'big' as const : 'calm' as const);
  for (const [k, lines] of Object.entries(GENERAL)) lines.forEach((text, i) => out.push({ id: `${k}-${i}`, text, mood: mood(k) }));
  for (const n of NAMES) for (const [k, lines] of Object.entries(PLAYER))
    lines.forEach((t, i) => out.push({ id: `${slug(n)}-${slug(k)}-${i}`, text: t.replace('{n}', n), mood: mood(k) }));
  for (const t of TEAMS) {
    out.push({ id: `over-${slug(t)}`, text: `${t.split(' ')[1]},`, mood: 'score' });
    out.push({ id: `win-${slug(t)}`, text: `${t} win it!`, mood: 'big' });
  }
  for (let i = 0; i <= MAX_SCORE; i++) out.push({ id: `runs-${i}`, text: `${inWords(i)},`, mood: 'score' });
  for (let i = 0; i <= 10; i++) out.push({ id: `for-${i}`, text: i ? `for ${inWords(i)}.` : 'for no loss.', mood: 'score' });
  return out;
}
