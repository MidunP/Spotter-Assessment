import React, { useState, useEffect, useRef } from "react";
import {
  CircleDot,
  MapPin,
  Map as StateIcon,
  ChevronRight,
} from "lucide-react";
import directory from "./cities.json";

const normalize = (text) =>
  text
    .normalize("NFD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
const cities = directory.cities.map(([city, code]) => ({
  label: city + ", " + directory.states[code],
  code,
  key: normalize(city),
}));
const states = Object.entries(directory.states).map(([code, label]) => ({
  label,
  code,
  key: normalize(label),
  state: true,
}));
function matches(value) {
  const [city, region = ""] = value.split(",");
  const key = normalize(city);
  const area = normalize(region);
  if (key.length < 2) return [];
  const hits = cities.filter(
    (c) =>
      c.key.startsWith(key) &&
      (!area ||
        c.code.toLowerCase().startsWith(area) ||
        normalize(directory.states[c.code]).startsWith(area)),
  );
  const regions = area
    ? []
    : states.filter(
        (s) => s.key.startsWith(key) || s.code.toLowerCase() === key,
      );
  const exact = regions.find((s) => s.key === key);
  const nearby = exact ? cities.filter((c) => c.code === exact.code) : [];
  const list = nearby.length
    ? [...hits.slice(0, 1), ...nearby, ...hits]
    : [...hits.slice(0, 2), ...regions.slice(0, 5), ...hits];
  return [...new Map(list.map((item) => [item.label, item])).values()].slice(
    0,
    8,
  );
}

export default function CityField({ name, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [extra, setExtra] = useState([]);
  const [message, setMessage] = useState("");
  const input = useRef(null);
  const id = name + "-choices";
  const local = React.useMemo(() => matches(value), [value]);
  const options = [
    ...local,
    ...extra.filter((x) => !local.some((y) => y.label === x.label)),
  ].slice(0, 8);
  const visible = open && value.trim().length >= 2;
  useEffect(() => {
    setExtra([]);
    setActive(-1);
    setMessage("");
    if (!visible || local.length >= 5) return;
    if (value.trim().length < 3) {
      setMessage("Type another letter to narrow the search.");
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        setMessage("Looking for cities…");
        const response = await fetch(
          "/api/cities?q=" + encodeURIComponent(value.trim()),
          { signal: ctrl.signal },
        );
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!ctrl.signal.aborted) {
          setExtra(result.choices.map((label) => ({ label })));
          setMessage("No matches. Try a US city and state.");
        }
      } catch {
        if (!ctrl.signal.aborted)
          setMessage("Search unavailable. Enter a city and state.");
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [value, visible, local]);
  useEffect(() => {
    if (active >= 0)
      document
        .getElementById(id + active)
        ?.scrollIntoView({ block: "nearest" });
  }, [active, id]);
  function choose(item) {
    if (!item) return;
    onChange(item.label);
    setActive(-1);
    setOpen(Boolean(item.state));
    if (!item.state) input.current.blur();
  }
  function keyDown(e) {
    if (e.key === "Escape") {
      setOpen(false);
      return;
    }
    if (e.key === "Enter" && visible && active >= 0) {
      e.preventDefault();
      choose(options[active]);
      return;
    }
    if (!options.length || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    setOpen(true);
    setActive(
      e.key === "ArrowDown"
        ? (active + 1) % options.length
        : active <= 0
          ? options.length - 1
          : active - 1,
    );
  }
  return (
    <>
      <label>
        {name === "origin" ? <CircleDot size={17} /> : <MapPin size={17} />}
        <span>{name === "origin" ? "From" : "To"}</span>
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label={name}
          aria-autocomplete="list"
          aria-expanded={visible}
          aria-controls={id}
          aria-activedescendant={
            visible && active >= 0 ? id + active : undefined
          }
          required
          placeholder="US city, state"
          maxLength={90}
          value={value}
          autoComplete="off"
          onFocus={(e) => {
            e.target.select();
            setOpen(false);
          }}
          onBlur={() => setOpen(false)}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          onKeyDown={keyDown}
        />
      </label>
      {visible && (
        <div className="suggestions">
          <ul id={id} role="listbox" aria-label={name + " suggestions"}>
            {options.map((item, i) => (
              <li
                key={item.label}
                role="option"
                aria-selected={active === i}
                id={id + i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(item)}
              >
                {item.state ? <StateIcon size={16} /> : <MapPin size={16} />}
                <span>{item.label}</span>
                {item.state && (
                  <small>
                    See cities <ChevronRight size={14} />
                  </small>
                )}
              </li>
            ))}
          </ul>
          {!options.length && message && <p role="status">{message}</p>}
        </div>
      )}
    </>
  );
}
