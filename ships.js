// Shows the ships in Vancouver harbour on a small map, live. The data comes from Open Waters AIS, where
// volunteers share the tracking data that ships send. It allows web pages to connect
// without an account, but only twice per visitor, so this disconnects when nobody can see the map.
//
// The messages are decoded by the NMEA 0183 library, which is written in Ada. ais.wasm is the library
// compiled to WebAssembly, with the functions in its examples/browser directory.
(() => {
  // The edges of the map, in degrees. The coastline in index.html is drawn for these.
  const SOUTH = 49.265, WEST = -123.175, NORTH = 49.335, EAST = -123.013981;
  const WIDTH = 1500, HEIGHT = 1000; // The size of the map, in its own units

  const FEED = "https://ais.openwaters.io/v1/stream" +
    `?bbox=${SOUTH},${WEST},${NORTH},${EAST}&snapshot=1`;
  const RETRY_AFTER = 60_000;
  const FORGET_AFTER = 30 * 60_000;

  // Between messages, a ship is drawn where its speed and course would take it, for this long at most
  const ESTIMATE_FOR = 2 * 60_000;
  const MOVING = 0.5; // Knots
  const DEGREES_PER_KNOT_MS = 1 / 60 / 3_600_000;

  const TAP_DISTANCE = 28; // Pixels
  const MARK_SCALE = 0.42; // Pixels for each unit of the shapes below

  const MOVING_SHAPE = "M0-26 15 20 0 12-15 20z";
  const STILL_SHAPE = "M0-11a11 11 0 1 0 .1 0z";

  const box = document.querySelector(".harbour");
  const map = box.querySelector("svg");
  const caption = box.querySelector(".caption");
  const card = box.querySelector(".ship");
  const ships = new Map();
  let chosen = null;
  let decode = null;
  let stream = null;
  let retry = null;
  let failed = false;
  let visible = false;

  // Loads the library, and returns a function that decodes a sentence. That function returns what the
  // sentence says about a ship, or null if it's about something else or is only part of a message.
  async function load() {
    const fail = () => { throw new Error("The decoder failed"); };
    const { instance } = await WebAssembly.instantiateStreaming(fetch("ais.wasm"), {
      env: { __gnat_grow: fail, __gnat_put_exception: fail },
    });
    const ais = instance.exports;
    ais.adainit();
    const buffer = new Uint8Array(ais.memory.buffer, ais.buffer(), 1024);
    const known = value => value < 0 ? null : value;

    return sentence => {
      const { written, read } = new TextEncoder().encodeInto(sentence, buffer);
      if (read < sentence.length || !ais.read(written)) return null;
      const news = { mmsi: ais.mmsi() };
      if (ais.has_position()) {
        news.latitude = ais.latitude();
        news.longitude = ais.longitude();
        news.speed = known(ais.speed()) ?? 0;
        news.course = known(ais.course());
        news.heading = known(ais.heading());
      }
      // Each of these writes a text to the buffer, and returns its length
      const text = write => new TextDecoder().decode(buffer.subarray(0, write()));
      const details = {
        name: text(ais.name), callSign: text(ais.call_sign), destination: text(ais.destination),
        category: text(ais.category), status: text(ais.status),
        length: ais.length(), beam: ais.beam(), draught: known(ais.draught()),
      };
      // A ship sends its details in several kinds of message, so leave out those that aren't in this one
      news.details = Object.fromEntries(Object.entries(details).filter(([, value]) => value));
      return news;
    };
  }

  function update(news, time) {
    let ship = ships.get(news.mmsi);
    if (!ship) {
      ship = { mmsi: news.mmsi };
      ships.set(news.mmsi, ship);
    }
    Object.assign(ship, news.details);
    if (news.latitude !== undefined && !(time < ship.time)) {
      const { latitude, longitude, speed, course, heading } = news;
      Object.assign(ship, { time, latitude, longitude, speed, course, heading });
      if (!ship.mark) addMark(ship);
    }
  }

  function addMark(ship) {
    const make = tag => document.createElementNS("http://www.w3.org/2000/svg", tag);
    ship.mark = make("g");
    ship.mark.append(make("path"));
    map.append(ship.mark);
  }

  // Ships can be small and close together, so this chooses the nearest one to the click
  map.addEventListener("click", event => {
    const { left, top, width } = map.getBoundingClientRect();
    const unit = width / WIDTH;
    const x = (event.clientX - left) / unit, y = (event.clientY - top) / unit;
    const away = ship => Math.hypot(ship.x - x, ship.y - y) * unit;
    const near = [...ships.values()].filter(ship => ship.mark && away(ship) < TAP_DISTANCE);
    near.sort((one, other) => away(one) - away(other));
    choose(near[0] ?? null);
  });
  card.querySelector("button").addEventListener("click", () => choose(null));
  document.addEventListener("keydown", event => { if (event.key === "Escape") choose(null); });

  function choose(ship) {
    chosen = ship;
    if (ship) {
      map.append(ship.mark); // Draw it over the others
      // Keep the card away from the ship
      card.classList.toggle("right", ship.x < WIDTH / 2);
    }
    draw();
  }

  // Changes the name of a value in the library, such as AT_ANCHOR, to words
  const words = name => name[0] + name.slice(1).toLowerCase().replaceAll("_", " ");

  function age(time) {
    const seconds = Math.max(0, Math.round((Date.now() - time) / 1000));
    return seconds < 60 ? `${seconds} s ago` : `${Math.floor(seconds / 60)} min ago`;
  }

  function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
  }

  function describe(ship) {
    const { name, category, status, speed, course, heading, destination, length, beam, draught } = ship;
    const degrees = value => `${Math.round(value) % 360}°`;
    const facts = {
      Status: status && !status.startsWith("RESERVED") && words(status),
      Speed: isMoving(ship) ? `${speed.toFixed(1)} knots` : "Not moving",
      Course: isMoving(ship) && degrees(course),
      Heading: heading !== null && degrees(heading),
      Destination: destination,
      Size: length && beam && `${length} × ${beam} m`,
      Draught: draught && `${draught.toFixed(1)} m`,
      "Call sign": ship.callSign,
      MMSI: String(ship.mmsi),
      Updated: age(ship.time),
    };
    setText(card.querySelector("h3"), name || "Name not received yet");
    setText(card.querySelector("p"), !category || /^(RESERVED|REGIONAL|OTHER)$/.test(category) ? "Ship" : words(category));
    const list = card.querySelector("dl");
    const shown = Object.entries(facts).filter(([, value]) => value);
    if ([...list.querySelectorAll("dt")].map(term => term.textContent).join() !== shown.map(([term]) => term).join()) {
      list.replaceChildren(...shown.flatMap(() => [document.createElement("dt"), document.createElement("dd")]));
    }
    shown.flat().forEach((text, index) => setText(list.children[index], text));
  }

  const isMoving = ship => ship.speed >= MOVING && ship.course !== null;

  function place(ship) {
    let { latitude, longitude } = ship;
    const elapsed = Math.max(0, Date.now() - ship.time);
    if (isMoving(ship) && elapsed < ESTIMATE_FOR) {
      const distance = ship.speed * DEGREES_PER_KNOT_MS * elapsed;
      const course = ship.course * Math.PI / 180;
      latitude += distance * Math.cos(course);
      longitude += distance * Math.sin(course) / Math.cos(latitude * Math.PI / 180);
    }
    return [(longitude - WEST) / (EAST - WEST) * WIDTH, (NORTH - latitude) / (NORTH - SOUTH) * HEIGHT];
  }

  function draw() {
    let count = 0, moving = 0;
    // Ships are the same size on the screen whatever the size of the map
    const scale = MARK_SCALE * WIDTH / map.getBoundingClientRect().width;
    for (const [mmsi, ship] of ships) {
      if (!ship.mark) continue;
      if (Date.now() - ship.time > FORGET_AFTER) {
        ship.mark.remove();
        ships.delete(mmsi);
        if (ship === chosen) chosen = null;
        continue;
      }
      const [x, y] = place(ship);
      const inside = x >= 0 && x <= WIDTH && y >= 0 && y <= HEIGHT;
      const turn = isMoving(ship) ? ship.heading ?? ship.course : 0;
      const shape = ship.mark.lastChild;
      // Move a little way each time, so that a new message doesn't make the ship jump
      ship.x = ship.x === undefined ? x : ship.x + (x - ship.x) / 5;
      ship.y = ship.y === undefined ? y : ship.y + (y - ship.y) / 5;
      ship.mark.setAttribute("transform", `translate(${ship.x.toFixed(1)} ${ship.y.toFixed(1)})`);
      shape.setAttribute("transform", `rotate(${turn}) scale(${scale.toFixed(2)})`);
      shape.setAttribute("d", isMoving(ship) ? MOVING_SHAPE : STILL_SHAPE);
      ship.mark.classList.toggle("chosen", ship === chosen);
      if (inside) count += 1;
      if (inside && isMoving(ship)) moving += 1;
    }

    card.hidden = !chosen;
    if (chosen) describe(chosen);
    setText(caption, count ? `${count} ships, ${moving} moving`
      : failed ? "The ships couldn't be loaded." : "Looking for ships…");
  }

  function connect() {
    clearTimeout(retry);
    if (!decode || stream || !visible || document.hidden) return;
    stream = new EventSource(FEED);
    stream.onopen = () => { failed = false; };
    stream.onmessage = ({ data }) => {
      const event = JSON.parse(data);
      for (const sentence of event.nmea ?? []) {
        const news = decode(sentence);
        if (news) update(news, Date.parse(event.time));
      }
    };
    // The browser reconnects by itself, unless the server refused the connection
    stream.onerror = () => {
      if (stream?.readyState !== EventSource.CLOSED) return;
      stream = null;
      failed = true;
      retry = setTimeout(connect, RETRY_AFTER);
    };
  }

  function disconnect() {
    clearTimeout(retry);
    stream?.close();
    stream = null;
  }

  const check = () => visible && !document.hidden ? connect() : disconnect();
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; check(); }).observe(box);
  document.addEventListener("visibilitychange", check);
  load().then(result => { decode = result; check(); }, () => { failed = true; });
  setInterval(() => { if (visible && !document.hidden) draw(); }, 200);
})();
