// Shows the goal bot's latest posts, which anyone can read from Bluesky without an account.
(() => {
  const HANDLE = "nhlgoals.bsky.social";
  const FEED = "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed" +
    `?actor=${HANDLE}&filter=posts_no_replies&limit=20`;
  const SHOWN = 4;
  const CHECK_EVERY = 60_000;
  const PLAY_ICON = '<span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3v18l16-9z"/></svg></span>';

  const find = id => document.getElementById(id);
  const screen = find("screen"), recent = find("recent"), message = find("message");
  let goals = [];
  let chosen = null; // The link of the goal on the screen
  let picked = false; // Whether the visitor chose it, so a new goal shouldn't replace it
  let stream = null;

  function element(tag, text, className) {
    const made = document.createElement(tag);
    if (text !== undefined) made.textContent = text;
    if (className) made.className = className;
    return made;
  }

  // Returns null for anything that isn't a goal with a video
  function readGoal({ post }) {
    const text = post.record.text;
    const score = text.match(/^(\S+): (\d+) \| (\S+): (\d+)$/m);
    const scored = text.match(/^Scored by (.+?) (?:with 0?(\d+:\d+) left in the (.+?)|in the shootout)\./m);
    if (!score || !scored || !post.embed?.playlist) return null;
    return {
      id: post.uri,
      title: text.split("\n")[0],
      teams: [[score[1], score[2]], [score[3], score[4]]],
      scorer: scored[1],
      clock: scored[2] ? `${scored[2]} left in the ${scored[3]}` : "Shootout",
      posted: new Date(post.record.createdAt),
      video: post.embed.playlist,
      picture: post.embed.thumbnail,
    };
  }

  function ago(date) {
    const minutes = Math.max(0, Math.round((Date.now() - date) / 60_000));
    if (minutes < 1) return "Just now";
    if (minutes < 60) return `${minutes} min ago`;
    if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
    const days = Math.round(minutes / 60 / 24);
    return days === 1 ? "Yesterday" : `${days} days ago`;
  }

  // ---- Video ----

  function loadPlayer() {
    if (window.Hls) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = element("script");
      script.src = "vendor/hls.light.min.js";
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
  }

  function stop() {
    stream?.destroy();
    stream = null;
  }

  async function play(goal) {
    stop();
    const video = element("video");
    video.controls = video.playsInline = true;
    video.poster = goal.picture;
    screen.replaceChildren(video);
    video.focus();

    // Some browsers can play these videos by themselves. The rest need a library.
    const useLibrary = async () => {
      await loadPlayer();
      if (!video.isConnected) return;
      if (!Hls.isSupported()) throw new Error("This browser can't play the video");
      stream = new Hls();
      stream.on(Hls.Events.ERROR, (_, error) => { if (error.fatal) openPost(goal); });
      stream.loadSource(goal.video);
      stream.attachMedia(video);
      await start(video);
    };
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.addEventListener("error", () => useLibrary().catch(() => openPost(goal)), { once: true });
      video.src = goal.video;
      await start(video);
    } else {
      await useLibrary().catch(() => openPost(goal));
    }
  }

  // If the browser refuses to start it, the visitor can use the controls
  const start = video => video.play().catch(() => {});

  function openPost(goal) {
    stop();
    const link = element("a", "Watch this goal on Bluesky");
    link.href = `https://bsky.app/profile/${HANDLE}/post/${goal.id.split("/").pop()}`;
    link.className = "fallback";
    screen.replaceChildren(link);
  }

  // ---- Page ----

  function show(goal) {
    chosen = goal.id;
    stop();
    const button = element("button");
    button.type = "button";
    button.setAttribute("aria-label", `Watch ${goal.scorer}'s goal`);
    button.innerHTML = PLAY_ICON;
    const picture = element("img");
    picture.alt = "";
    picture.src = goal.picture;
    button.prepend(picture);
    button.addEventListener("click", () => { picked = true; play(goal); });
    screen.replaceChildren(button);

    const details = find("details");
    details.querySelector("h3").textContent = goal.title;
    details.querySelector("dl").replaceChildren(...goal.teams.map(([team, count]) => {
      const row = element("div");
      row.append(element("dt", team), element("dd", count));
      return row;
    }));
    find("scorer").textContent = goal.scorer;
    find("when").textContent = goal.clock;
  }

  function list() {
    // Rebuilding the buttons would lose the keyboard's place
    const focused = [...recent.children].findIndex(item => item.contains(document.activeElement));
    recent.replaceChildren(...goals.map(goal => {
      const button = element("button");
      button.type = "button";
      button.setAttribute("aria-pressed", goal.id === chosen);
      button.append(element("span", ago(goal.posted), "time"),
                    element("span", goal.teams.map(team => team.join(" ")).join(", "), "score"),
                    element("span", goal.scorer));
      button.addEventListener("click", () => {
        picked = true;
        show(goal);
        list();
        play(goal);
      });
      const item = element("li");
      item.append(button);
      return item;
    }));
    recent.children[focused]?.firstChild.focus();
  }

  async function update() {
    try {
      const response = await fetch(FEED);
      if (!response.ok) throw new Error(`Bluesky answered ${response.status}`);
      const found = (await response.json()).feed.map(readGoal).filter(Boolean).slice(0, SHOWN);
      if (!found.length) throw new Error("No goals found");
      goals = found;
    } catch {
      if (!goals.length) message.textContent = "The latest goals couldn't be loaded. See them on Twitter or Bluesky.";
      return;
    }
    message.hidden = true;
    find("goal").hidden = false;
    if (!picked && goals[0].id !== chosen) show(goals[0]);
    list();
  }

  update();
  setInterval(() => { if (!document.hidden) update(); }, CHECK_EVERY);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) update(); });
})();
