import type { Scoreboard } from '@shared/scoreboard';
import { Card, Empty } from '../components/ui';

export function ScorecardTab({ board }: { board: Scoreboard }) {
  if (!board.innings.length) return <Empty title="Scorecard will appear after the first ball" />;
  return (
    <div className="space-y-4">
      {board.innings.slice().reverse().map((inn) => (
        <Card key={inn.innings} className="overflow-x-auto p-0">
          <h2 className="flex justify-between px-4 pt-4 text-sm font-semibold">
            <span>{inn.battingTeam}, innings {inn.innings}</span>
            <span className="tabular-nums">{inn.runs}/{inn.wickets} ({inn.overs})</span>
          </h2>
          <table className="mt-2 w-full text-sm tabular-nums">
            <caption className="sr-only">Batting, innings {inn.innings}</caption>
            <thead className="text-xs text-slate-400">
              <tr><th scope="col" className="px-4 py-1 text-left font-medium">Batter</th><th scope="col" className="px-1 text-right font-medium">R</th><th scope="col" className="px-1 text-right font-medium">B</th><th scope="col" className="px-1 text-right font-medium">4s</th><th scope="col" className="px-1 text-right font-medium">6s</th><th scope="col" className="px-4 text-right font-medium">SR</th></tr>
            </thead>
            <tbody>
              {inn.batters.map((b) => (
                <tr key={b.name} className="border-t border-white/5">
                  <th scope="row" className="px-4 py-1.5 text-left font-normal">
                    <span className={b.out ? 'text-slate-300' : 'font-semibold'}>{b.name}</span>
                    <span className="block text-xs text-slate-500">{b.out ? b.howOut : 'not out'}</span>
                  </th>
                  <td className="px-1 text-right font-semibold">{b.runs}</td><td className="px-1 text-right">{b.balls}</td>
                  <td className="px-1 text-right">{b.fours}</td><td className="px-1 text-right">{b.sixes}</td>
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
              <tr className="border-t border-white/5"><th scope="col" className="px-4 py-1 text-left font-medium">Bowler</th><th scope="col" className="px-1 text-right font-medium">O</th><th scope="col" className="px-1 text-right font-medium">R</th><th scope="col" className="px-1 text-right font-medium">W</th><th scope="col" className="px-4 text-right font-medium">Econ</th></tr>
            </thead>
            <tbody>
              {inn.bowlers.map((w) => (
                <tr key={w.name} className="border-t border-white/5">
                  <th scope="row" className="px-4 py-1.5 text-left font-normal">{w.name}</th>
                  <td className="px-1 text-right">{w.overs}</td><td className="px-1 text-right">{w.runs}</td>
                  <td className="px-1 text-right font-semibold">{w.wickets}</td>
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
