// Shows each bot's latest post. They come from Bluesky, where anyone can read posts without an
// account. Twitter's own feed only shows old posts to people who aren't signed in.
//
// Each .feed element names the bot, its Bluesky account (a handle, or an ID that stays the same when
// the handle changes) and what it posts. A feed that starts out hidden appears with its first post.
const CHECK_EVERY = 60_000;

function follow(feed) {
  const { account, bot, kind } = feed.dataset;
  const FEED = "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed" +
    `?actor=${account}&filter=posts_no_replies&limit=20`;
  const PLAY_ICON = '<span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3v18l16-9z"/></svg></span>';

  const message = feed.querySelector(".message");
  let shown = null; // The address of the post on the page
  let stream = null;

  function element(tag, text, className) {
    const made = document.createElement(tag);
    if (text !== undefined) made.textContent = text;
    if (className) made.className = className;
    return made;
  }

  // Returns null for anything that isn't a post with a video
  function read({ post }) {
    if (!post.embed?.playlist) return null;
    return {
      text: post.record.text.replace(/#\S+/g, "").trim(),
      link: `https://bsky.app/profile/${account}/post/${post.uri.split("/").pop()}`,
      avatar: post.author.avatar,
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

  async function play(post, screen) {
    stop();
    const video = element("video");
    video.controls = video.playsInline = true;
    video.poster = post.picture;
    screen.replaceChildren(video);
    video.focus();

    // Some browsers can play these videos by themselves. The rest need a library.
    const useLibrary = async () => {
      await loadPlayer();
      if (!video.isConnected) return;
      if (!Hls.isSupported()) throw new Error("This browser can't play the video");
      stream = new Hls();
      stream.on(Hls.Events.ERROR, (_, error) => { if (error.fatal) openPost(post, screen); });
      stream.loadSource(post.video);
      stream.attachMedia(video);
      await start(video);
    };
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.addEventListener("error", () => useLibrary().catch(() => openPost(post, screen)), { once: true });
      video.src = post.video;
      await start(video);
    } else {
      await useLibrary().catch(() => openPost(post, screen));
    }
  }

  // If the browser refuses to start it, the visitor can use the controls
  const start = video => video.play().catch(() => {});

  function openPost(post, screen) {
    stop();
    const link = element("a", `Watch this ${kind} on Bluesky`);
    link.href = post.link;
    screen.replaceChildren(link);
  }

  function showPicture(post, screen) {
    const button = element("button");
    button.type = "button";
    button.setAttribute("aria-label", "Play the video");
    button.innerHTML = PLAY_ICON;
    const picture = element("img");
    picture.alt = "";
    picture.loading = "lazy";
    picture.src = post.picture;
    button.prepend(picture);
    button.addEventListener("click", () => play(post, screen));
    screen.replaceChildren(button);
  }

  // ---- Posts ----

  function build(post) {
    const article = element("article", undefined, "post");
    const avatar = element("img", undefined, "avatar");
    avatar.alt = "";
    if (post.avatar) avatar.src = post.avatar;
    const name = element("p", bot, "name");
    const time = element("a", ago(post.posted));
    time.href = post.link;
    name.append(time);
    const screen = element("div", undefined, "screen");
    showPicture(post, screen);
    const body = element("div");
    body.append(name, element("p", post.text, "text"), screen);
    article.append(avatar, body);
    return article;
  }

  async function update() {
    let post;
    try {
      const response = await fetch(FEED);
      if (!response.ok) throw new Error(`Bluesky answered ${response.status}`);
      post = (await response.json()).feed.map(read).find(Boolean);
      if (!post) throw new Error(`No ${kind}s found`);
    } catch {
      if (!shown) message.textContent = `The latest ${kind} couldn't be loaded. See it on Twitter or Bluesky.`;
      return;
    }
    if (post.link === shown) {
      feed.querySelector(".name a").textContent = ago(post.posted);
      return;
    }
    // Don't interrupt someone who's watching. The new post appears at a later check.
    const video = feed.querySelector("video");
    if (video && !video.paused && !video.ended) return;
    stop();
    shown = post.link;
    feed.replaceChildren(build(post));
    feed.hidden = false;
  }

  update();
  setInterval(() => { if (!document.hidden) update(); }, CHECK_EVERY);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) update(); });
}

document.querySelectorAll(".feed").forEach(follow);
