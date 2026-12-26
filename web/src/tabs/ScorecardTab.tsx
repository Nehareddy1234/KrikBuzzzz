import type { Scoreboard } from '@shared/scoreboard';
import type { Ball, Match } from '../lib/api';
import { RunChart } from '../components/RunChart';
import { Crest } from '../components/ScoreHeader';
import { Card, Empty } from '../components/ui';

export function ScorecardTab({ match, board, balls }: { match: Match | null; board: Scoreboard; balls: Ball[] }) {
  if (!board.innings.length) return <Empty icon="card" title="No scorecard yet" hint="It appears after the first ball." />;
  return (
    <div className="space-y-4">
      {/* On desktop the chart sits under the score instead. */}
      <div className="rounded-2xl bg-pitch-800 sm:max-w-md lg:hidden"><RunChart match={match} balls={balls} /></div>
      {board.innings.slice().reverse().map((inn) => (
        <Card key={inn.innings} className="overflow-x-auto !p-0">
          <h2 className="outfield flex items-center gap-3 px-4 py-3 font-semibold">
            <Crest small match={match} team={inn.battingTeam} />
            <span className="min-w-0 flex-1 truncate">{inn.battingTeam}</span>
            <span className="font-score text-2xl font-bold tabular-nums">{inn.runs}/{inn.wickets} <span className="text-base font-semibold text-slate-300">{inn.overs}</span></span>
          </h2>
          <table className="mt-2 w-full text-sm tabular-nums">
            <caption className="sr-only">Batting, innings {inn.innings}</caption>
            <thead className="text-xs text-slate-400">
              <tr><th scope="col" className="px-4 py-1 text-left font-medium">Batter</th><th scope="col" className="px-1.5 text-right font-medium">R</th><th scope="col" className="px-1.5 text-right font-medium">B</th><th scope="col" className="px-1.5 text-right font-medium">4s</th><th scope="col" className="px-1.5 text-right font-medium">6s</th><th scope="col" className="px-4 text-right font-medium">SR</th></tr>
            </thead>
            <tbody>
              {inn.batters.map((b) => (
                <tr key={b.name} className="border-t border-white/5">
                  <th scope="row" className="px-4 py-2 text-left font-normal">
                    <span className={b.out ? '' : 'font-semibold text-amber-200'}>{b.name}</span>
                    <span className="block text-xs text-slate-400">{b.out ? b.howOut : 'not out'}</span>
                  </th>
                  <td className="px-1.5 text-right font-semibold">{b.runs}</td><td className="px-1.5 text-right">{b.balls}</td>
                  <td className="px-1.5 text-right">{b.fours}</td><td className="px-1.5 text-right">{b.sixes}</td>
                  <td className="px-4 text-right text-slate-400">{b.balls ? ((b.runs / b.balls) * 100).toFixed(1) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-white/5 px-4 py-2 text-xs text-slate-400">
            Extras {inn.extras.total} (wd {inn.extras.wide}, nb {inn.extras.noball}, b {inn.extras.bye}, lb {inn.extras.legbye}) · Run rate {inn.runRate.toFixed(2)}
          </p>
          <table className="w-full text-sm tabular-nums">
            <caption className="sr-only">Bowling, innings {inn.innings}</caption>
            <thead className="text-xs text-slate-400">
              <tr className="border-t border-white/5"><th scope="col" className="px-4 py-1 text-left font-medium">Bowler</th><th scope="col" className="px-1.5 text-right font-medium">O</th><th scope="col" className="px-1.5 text-right font-medium">R</th><th scope="col" className="px-1.5 text-right font-medium">W</th><th scope="col" className="px-4 text-right font-medium">Econ</th></tr>
            </thead>
            <tbody>
              {inn.bowlers.map((w) => (
                <tr key={w.name} className="border-t border-white/5">
                  <th scope="row" className="px-4 py-2 text-left font-normal">{w.name}</th>
                  <td className="px-1.5 text-right">{w.overs}</td><td className="px-1.5 text-right">{w.runs}</td>
                  <td className="px-1.5 text-right font-semibold">{w.wickets}</td>
                  <td className="px-4 text-right text-slate-400">{w.legalBalls ? ((w.runs / w.legalBalls) * 6).toFixed(2) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ))}
    </div>
  );
}
