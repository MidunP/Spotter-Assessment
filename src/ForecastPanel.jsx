import React from "react";
import { Layers, CloudSun } from "lucide-react";
import { levels, colors, clock } from "./format";
export function ForecastPanel({ trip, hour, slide, heat, toggle }) {
  return (
    <div className="panel">
      <div className="row">
        <b>
          <CloudSun size={19} /> Corridor forecast
        </b>
        <button aria-pressed={heat} onClick={() => toggle(!heat)}>
          <Layers size={15} /> Heatmap {heat ? "on" : "off"}
        </button>
      </div>
      <div className="row time">
        <span>
          +{hour}h · {clock(trip.now + hour * 3600)}
        </span>
        <small>Dots show risk at ETA</small>
      </div>
      <input
        type="range"
        aria-label="Forecast hour"
        min="0"
        max="48"
        value={hour}
        onChange={(e) => {
          slide(+e.target.value);
          toggle(true);
        }}
      />
      <div className="row ticks">
        {["Now", "12h", "24h", "36h", "48h"].map((s, i) => (
          <button
            key={s}
            aria-pressed={hour === i * 12}
            onClick={() => {
              slide(i * 12);
              toggle(true);
            }}
          >
            {s}
          </button>
        ))}
      </div>
      <div className="legend">
        {levels.map((s, i) => (
          <span key={s}>
            <i style={{ background: colors[i] }} />
            {s}
          </span>
        ))}
      </div>
    </div>
  );
}
