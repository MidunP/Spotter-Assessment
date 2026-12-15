import React from "react";
import { ArrowDownUp, ArrowRight, Route, LoaderCircle } from "lucide-react";
import { nextHour } from "./format";

import CityField from "./CityField";

export function TripForm({ form, set, trip, run, busy, error, warn }) {
  const changed =
    trip && Object.keys(form).some((key) => form[key] !== trip.inputs[key]);
  const input = (key, type = "text", props = {}) => (
    <input
      required
      type={type}
      value={form[key]}
      onChange={(e) => {
        warn("");
        set({ ...form, [key]: e.target.value });
      }}
      {...props}
    />
  );
  return (
    <form
      id="planner"
      onSubmit={(e) => {
        e.preventDefault();
        run(false);
      }}
    >
      <div className="row">
        <h2>
          <Route size={19} /> Plan a trip
        </h2>
        <small>US cities · Next 48h</small>
      </div>
      <div className="places">
        {["origin", "destination"].map((k) => (
          <div className="location" key={k}>
            <CityField
              name={k}
              value={form[k]}
              onChange={(value) => {
                warn("");
                set({ ...form, [k]: value });
              }}
            />
          </div>
        ))}
        <button
          type="button"
          aria-label="Swap cities"
          onClick={() =>
            set({
              ...form,
              origin: form.destination,
              destination: form.origin,
            })
          }
        >
          <ArrowDownUp size={15} />
        </button>
      </div>
      <div className="fields">
        <label>Departure · local time{input("date", "datetime-local")}</label>
        <label>
          Load (lb){input("load", "number", { min: 0, max: 200000 })}
        </label>
      </div>
      <div className="quick">
        <small>Depart</small>
        {[0, 1, 3, 6].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => {
              warn("");
              set({ ...form, date: nextHour(n) });
            }}
          >
            {n ? "+" + n + "h" : "Now"}
          </button>
        ))}
      </div>
      <div className="row">
        Check every
        <div className="segments">
          {[10, 25, 50].map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={form.spacing === n}
              onClick={() => set({ ...form, spacing: n })}
            >
              {n} mi
            </button>
          ))}
        </div>
      </div>
      <button className="submit" disabled={busy}>
        {busy ? (
          <>
            <LoaderCircle className="spin" size={17} />
            Comparing routes…
          </>
        ) : (
          <>
            Compare live routes
            <ArrowRight size={17} />
          </>
        )}
      </button>
      {busy && trip && (
        <p role="status">
          Checking roads and forecasts. Previous results stay visible.
        </p>
      )}
      {changed && !busy && !error && (
        <div className="pending" role="status">
          Changes haven’t been applied.
          <button type="button" onClick={() => set(trip.inputs)}>
            Undo
          </button>
        </div>
      )}
      {error && (
        <p role="alert">
          {error} {trip && "Previous results remain visible."}
        </p>
      )}
    </form>
  );
}
