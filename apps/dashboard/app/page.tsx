import { TEAM_COLORS, loadJson, type RaceResult, type Standing } from "../lib/api";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  try {
    const [standings, race] = await Promise.all([
      loadJson<{ season: number; round: number; standings: Standing[] }>("/v1/standings?season=2024"),
      loadJson<{ raceName: string; date: string; results: RaceResult[] }>("/v1/races/2024/24/results"),
    ]);
    return (
      <div className="grid">
        <section className="panel">
          <header>
            <h1>{standings.season} drivers</h1>
            <p>After round {standings.round}</p>
          </header>
          <table>
            <thead>
              <tr>
                <th>Pos</th>
                <th>Driver</th>
                <th>Wins</th>
                <th className="right">Points</th>
              </tr>
            </thead>
            <tbody>
              {standings.standings.map((row) => (
                <tr key={row.driverId} className={row.position === 1 ? "p1" : undefined}>
                  <td className="pos">{row.position}</td>
                  <td>
                    <div className="who">
                      <b>
                        {row.givenName} {row.familyName}
                      </b>
                      <span className="team">
                        <i className="swatch" style={{ background: TEAM_COLORS[row.constructorId] ?? "#888" }} />
                        {row.constructorName}
                      </span>
                    </div>
                  </td>
                  <td className="meta">{row.wins}</td>
                  <td className="points">{row.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="panel">
          <header>
            <h2>{race.raceName}</h2>
            <p>{race.date}</p>
          </header>
          <table>
            <thead>
              <tr>
                <th>Pos</th>
                <th>Driver</th>
                <th className="right">Pts</th>
              </tr>
            </thead>
            <tbody>
              {race.results.slice(0, 10).map((row) => (
                <tr key={row.driverId}>
                  <td className="pos">{row.position}</td>
                  <td>
                    <div className="who">
                      <b>
                        {row.code ?? row.familyName} · {row.familyName}
                      </b>
                      <span>{row.status}</span>
                    </div>
                  </td>
                  <td className="right">{row.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    );
  } catch (error) {
    return (
      <div className="error">
        The API is not answering. Start it with <code>pnpm dev:api</code> (fixture mode works without Docker).{" "}
        {error instanceof Error ? error.message : ""}
      </div>
    );
  }
}
