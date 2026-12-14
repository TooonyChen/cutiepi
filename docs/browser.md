# The browser

With `CUTIEPI_BROWSER=1` background sessions get a real browser. The front session cannot operate it: page snapshots are large and belong in a context that ends with the task. It reads single public pages as text (`web_fetch`), and searches with Brave Search when `BRAVE_SEARCH_API_KEY` is set (`web_search`). A plain request is tried first. When that gets too little (the site refuses it, or shows nothing without scripts, as `x.com` does), the page is opened in this browser, with your logins, in a tab that is closed again, and only its text goes to the assistant. While a task is using the browser, or you have taken it over, the assistant says so and does not wait.

The browser is [Camoufox](https://github.com/daijro/camoufox), a Firefox build that presents a consistent device identity and hides the signs of automation. On the machine this was built on, stock headless Chromium driven by Playwright got a 403 and an empty page from `x.com/elonmusk`, and Camoufox got the profile with its posts. That run went through a datacenter address, so it says nothing about sites that judge the network you come from.

What runs, all started and stopped by the daemon:

| Piece | Job |
|---|---|
| Xvfb | A virtual display. The browser runs headed on it, which is harder to tell from a person's browser than headless mode |
| Playwright MCP 0.0.78 | Launches Camoufox with one persistent profile and offers the tools: open, snapshot with element references, click, type, tabs, screenshot. Attached to background sessions through Pi's MCP support |
| [voxl](https://github.com/tembo/voxl) | Streams the display to a browser tab. You see what the assistant does and your mouse and keyboard work in it |

Install the three once (Linux):

```bash
bunx camoufox fetch
```

```bash
sudo apt-get install xvfb libx264-dev libyuv-dev libopus-dev clang pkg-config
```

```bash
cargo install voxl-server --no-default-features
```

The Camoufox download is 1.3 GB and takes 2.4 GB on disk. voxl also needs `esbuild` on the PATH to build, and `--no-default-features` leaves out desktop audio and with it PulseAudio. The `cargo install` line is the one voxl's README gives. Here voxl was built from a checkout of its repository with `cargo build --release --no-default-features`. Without voxl everything works except the live view.

`/browser` in the chat client or in Telegram answers with the link to the live view. The link signs you in. The view listens on `127.0.0.1` only, because whoever opens it operates a browser that is logged in as you: reach it through an SSH tunnel or a private network, and set `CUTIEPI_BROWSER_VIEW_ADDR` and `CUTIEPI_BROWSER_VIEW_HOST` for the latter.

Logging in: when a page needs you, the assistant tells you to open the live view. Send `/takeover` first: from then on the assistant's browser calls wait, so it does not click while you type. Log in, then send `/handback` and say that you are done. A takeover that is forgotten ends by itself after 15 minutes. The profile is kept in `browser/profile`, so the login is still there after a restart. The assistant never asks for a password in the chat.

One task uses the browser at a time. Every client of the tool server works in the same tab, so a second task's first browser call waits until the first task has ended, for up to two minutes (`CUTIEPI_BROWSER_WAIT_S`), and is then told the browser is busy.

Limits: Linux only for now, since the display is Xvfb. Playwright MCP is pinned to 0.0.78 because later versions are built on a Playwright release that Camoufox 0.5.9 does not support, so the two are upgraded together. A voxl binary is distributed under the GPL because it links x264.
