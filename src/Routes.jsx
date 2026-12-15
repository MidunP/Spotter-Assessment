import React from "react";
import {
  ShieldCheck,
  Timer,
  ListOrdered,
  MoveRight,
  ChevronDown,
} from "lucide-react";
import { levels, colors, clock, letter, measurement, jump } from "./format";
const duration = (s) =>
  Math.floor(Math.round(s / 60) / 60) + "h " + (Math.round(s / 60) % 60) + "m";
const miles = (n) => (n > 0 && n < 0.05 ? "<0.1" : +n.toFixed(1));

function reason(trip) {
  const best = trip.routes[trip.best];
  const runner = trip.routes[trip.ranking[1]];
  if (!runner)
    return trip.routes.length === 1
      ? "Only available route."
      : "Every other route includes a No Travel checkpoint.";
  const compared = " than Route " + letter(runner.id) + ".";
  for (const i of [3, 2]) {
    const diff = runner.exposure[i] - best.exposure[i];
    if (diff > 0)
      return (
        miles(diff) +
        " fewer " +
        levels[i].toLowerCase() +
        "-risk miles" +
        compared
      );
  }
  if (best.average < runner.average)
    return "Lower average weather risk" + compared;
  if (best.seconds < runner.seconds)
    return "Same risk score, shorter drive" + compared;
  return "Tied with Route " + letter(runner.id) + " on risk and time.";
}

export const Routes = React.memo(function Routes({
  trip,
  active,
  select,
  focus,
}) {
  const r = trip.routes[active];
  const ordered = [...trip.routes].sort(
    (a, b) => Number(b.id === trip.best) - Number(a.id === trip.best),
  );
  return (
    <section id="results">
      <div className="row">
        <h2>Route comparison</h2>
        <small>
          {trip.load.toLocaleString("en-US")} lb · {trip.spacing} mi
        </small>
      </div>
      <p>
        {trip.names.join(" → ")}
        <br />
        {trip.demo ? "Sample · " : ""}Depart {clock(trip.departure)}
        <button className="edit" onClick={() => jump("#planner")}>
          Edit trip
        </button>
      </p>
      {trip.routes.length < 3 && (
        <p role="alert">
          Only {trip.routes.length} distinct option(s) available.
        </p>
      )}
      {trip.weatherError ? (
        <p role="alert">
          {trip.weatherError} Showing roads and ETAs only. Risk and
          recommendations are unavailable.
        </p>
      ) : (
        trip.best === null && (
          <p role="alert">No Travel on every route. Change departure.</p>
        )
      )}
      {ordered.map((a) => (
        <React.Fragment key={a.id}>
          <button
            key={a.id}
            aria-pressed={active === a.id}
            className="card"
            onClick={() => {
              select(a.id);
              focus(null);
            }}
          >
            <div className="row">
              <b>Route {letter(a.id)}</b>
              {trip.best === a.id && (
                <strong>
                  <ShieldCheck size={14} /> Recommended
                </strong>
              )}
              <span className="status">
                <i style={{ background: colors[a.peak] }} />
                {levels[a.peak] ?? "Unrated"}
              </span>
            </div>
            <div className="metrics">
              <b>
                <Timer size={15} />
                {duration(a.seconds)}
              </b>{" "}
              · {Math.round(a.miles)} mi · ETA {clock(a.points.at(-1).eta)}
            </div>
            {!trip.weatherError && (
              <>
                <div className="bar">
                  {a.exposure.map((d, i) => (
                    <div
                      key={i}
                      style={{
                        width: (d / a.miles) * 100 + "%",
                        background: colors[i],
                      }}
                    />
                  ))}
                </div>
                <small>
                  {a.peak === 4
                    ? miles(a.exposure[4]) + " no travel mi"
                    : miles(a.exposure[3]) + " severe mi"}{" "}
                  · {miles(a.exposure[2])} high mi · Avg {a.average.toFixed(2)}
                  /4
                </small>
              </>
            )}
            {a.id === trip.best && (
              <span className="why">
                <ShieldCheck size={16} />
                {reason(trip)}
              </span>
            )}
          </button>
          {a.id === active && (
            <button
              className="inspect"
              onClick={(e) => {
                e.stopPropagation();
                const list = document.querySelector("#stops");
                list.open = true;
                jump("#stops");
              }}
            >
              <ListOrdered size={15} /> View {a.points.length} checkpoints{" "}
              <MoveRight size={15} />
            </button>
          )}
        </React.Fragment>
      ))}
      <details>
        <summary>
          How we rank routes <ChevronDown size={15} />
        </summary>
        <p>
          Any No Travel checkpoint rules a route out. We compare severe miles
          first, then high miles, then distance-weighted risk (0–4), then time.
          Each checkpoint represents half the distance to its neighbors.
        </p>
      </details>
      <details key={r.id} id="stops">
        <summary>
          Route {letter(r.id)} · {r.points.length} checkpoints{" "}
          <ChevronDown size={15} />
        </summary>
        {r.points.map((p, i) => (
          <button
            className="point"
            key={i}
            onClick={() => {
              focus({ key: r.id + "-" + i });
              if (innerWidth < 800)
                document.querySelector("main").scrollIntoView();
            }}
          >
            <div className="row">
              <b>
                <i style={{ background: colors[p.risk] }} />
                {levels[p.risk] ?? "Unrated"} · mi {miles(p.mile)}
              </b>
              {clock(p.eta)}
            </div>
            {p.weather && (
              <small>
                Wind {measurement(p.weather[0], "wind")} mph · Rain{" "}
                {measurement(p.weather[1], "rain")} · Snow{" "}
                {measurement(p.weather[2], "snow")} in/hr
              </small>
            )}
          </button>
        ))}
      </details>
      <p>
        Road estimates exclude truck restrictions, stops and traffic. Check
        official road advisories before driving.
      </p>
    </section>
  );
});
